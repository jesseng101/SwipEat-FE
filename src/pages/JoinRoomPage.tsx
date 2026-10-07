import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../api/client';
import { getPreview, joinRoom } from '../api/rooms';
import type { RoomPreviewDto, SessionDto } from '../api/types';
import { RoomErrorState } from '../components/RoomErrorState';
import { getErrorMessage, getValidationMessage } from '../lib/errors';
import { hasValidRoomSession, withRoomSessionLock } from '../lib/room-session';
import { saveSession, SessionStorageError } from '../lib/session';
import { joinRoomBodySchema, nicknameSchema, roomCodeSchema } from '../lib/validation';

type View =
  | { phase: 'loading' }
  | { phase: 'ready'; preview: RoomPreviewDto }
  | { phase: 'error'; code: string };
const roomErrors = ['ROOM_NOT_FOUND', 'ROOM_FULL', 'ROOM_CLOSED', 'ROOM_EXPIRED'];

function errorCode(cause: unknown): string {
  return cause instanceof ApiError || cause instanceof SessionStorageError
    ? cause.code
    : 'INTERNAL_ERROR';
}

export function JoinRoomPage() {
  const { roomCode } = useParams<{ roomCode: string }>();
  const code = roomCodeSchema.safeParse(roomCode);
  if (!code.success) return <RoomErrorState code="INVALID_ROOM_CODE" />;
  // Changing rooms resets the form and cancels requests from the previous room.
  return <JoinRoomFlow key={code.data} roomCode={code.data} />;
}

function JoinRoomFlow({ roomCode }: { roomCode: string }) {
  const navigate = useNavigate();
  const [view, setView] = useState<View>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [nickname, setNickname] = useState('');
  const [touched, setTouched] = useState(false);
  const [nicknameError, setNicknameError] = useState<string>();
  const [error, setError] = useState<string>();
  const [joining, setJoining] = useState(false);
  const [joinedSession, setJoinedSession] = useState<SessionDto | null>(null);
  const request = useRef<AbortController | null>(null);
  const nicknameInput = useRef<HTMLInputElement>(null);
  const parsedNickname = nicknameSchema.safeParse(nickname);
  const issue = !parsedNickname.success ? parsedNickname.error.issues[0] : undefined;
  const feedback =
    nicknameError ??
    (touched && issue
      ? getValidationMessage({
          field: 'nickname',
          rule: issue.code === 'custom' ? String(issue.params?.rule ?? issue.code) : issue.code,
        })
      : undefined);

  useEffect(() => {
    const controller = new AbortController();
    void withRoomSessionLock(roomCode, controller.signal, async () => {
      // A valid existing participant can return even when the room is full.
      if (await hasValidRoomSession(roomCode, controller.signal)) {
        if (!controller.signal.aborted) navigate(`/room/${roomCode}`, { replace: true });
        return;
      }
      controller.signal.throwIfAborted();
      const preview = await getPreview(roomCode, controller.signal);
      if (!controller.signal.aborted) setView({ phase: 'ready', preview });
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setView({ phase: 'error', code: errorCode(cause) });
    });
    return () => controller.abort();
  }, [roomCode, navigate, attempt]);

  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    if (nicknameError && !joining) nicknameInput.current?.focus();
  }, [nicknameError, joining]);

  function storeAndEnter(session: SessionDto) {
    saveSession(roomCode, {
      participantId: session.participant.participantId,
      participantToken: session.participantToken,
    });
    navigate(`/room/${roomCode}`, { replace: true });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || view.phase !== 'ready') return;
    const body = joinRoomBodySchema.safeParse({ nickname });
    if (!joinedSession && !body.success) {
      setTouched(true);
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setJoining(true);
    setError(undefined);
    setNicknameError(undefined);
    try {
      await withRoomSessionLock(roomCode, controller.signal, async () => {
        // Another tab may have joined since this page's preview was loaded.
        if (await hasValidRoomSession(roomCode, controller.signal)) {
          if (!controller.signal.aborted) navigate(`/room/${roomCode}`, { replace: true });
          return;
        }
        controller.signal.throwIfAborted();
        if (joinedSession) {
          storeAndEnter(joinedSession);
          return;
        }
        if (!body.success) return;
        const session = await joinRoom(roomCode, body.data, controller.signal);
        if (!controller.signal.aborted) {
          setNickname(body.data.nickname);
          setJoinedSession(session);
          storeAndEnter(session);
        }
      });
    } catch (cause) {
      if (!controller.signal.aborted) {
        const code = errorCode(cause);
        if (roomErrors.includes(code)) setView({ phase: 'error', code });
        else if (code === 'NICKNAME_TAKEN') {
          setNicknameError(getErrorMessage(code));
        } else if (cause instanceof ApiError && code === 'VALIDATION_ERROR') {
          const detail = cause.details?.find((item) => item.field === 'nickname');
          if (detail) {
            setNicknameError(getValidationMessage(detail));
          } else setError(getErrorMessage(code));
        } else setError(getErrorMessage(code));
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setJoining(false);
      }
    }
  }

  if (view.phase === 'error')
    return (
      <RoomErrorState
        code={view.code}
        onRetry={
          ['ROOM_CLOSED', 'ROOM_EXPIRED', 'INVALID_ROOM_CODE'].includes(view.code)
            ? undefined
            : () => {
                setView({ phase: 'loading' });
                setAttempt((value) => value + 1);
              }
        }
      />
    );
  return (
    <section
      className="flex min-h-[calc(100dvh-6.5rem)] flex-col gap-6"
      aria-labelledby="join-title"
    >
      <Link
        to="/"
        className="inline-flex min-h-11 w-fit items-center gap-2 rounded-lg text-sm font-semibold text-accent-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"
      >
        <span aria-hidden="true">←</span>Back
      </Link>
      <h1 id="join-title" className="text-2xl font-extrabold tracking-tight">
        Join room
      </h1>
      <div className="space-y-3 rounded-xl border border-line bg-field p-4">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Room</h2>
        <p className="font-mono text-xl font-bold tracking-widest">{roomCode}</p>
        {view.phase === 'ready' && (
          <>
            <p className="text-sm break-words">{view.preview.referencePoint.label}</p>
            <p className="text-sm text-muted">
              {view.preview.participantCount}/{view.preview.maxParticipants} people
            </p>
          </>
        )}
      </div>
      {view.phase === 'loading' && (
        <p role="status" className="text-sm text-muted">
          Checking your room…
        </p>
      )}
      {view.phase === 'ready' && (
        <form
          onSubmit={handleSubmit}
          noValidate
          aria-busy={joining}
          className="flex flex-1 flex-col gap-3"
        >
          <label htmlFor="join-nickname" className="text-sm font-semibold">
            Display Nickname
          </label>
          <input
            id="join-nickname"
            name="nickname"
            ref={nicknameInput}
            type="text"
            value={nickname}
            placeholder="Your nickname"
            autoComplete="off"
            disabled={joining || Boolean(joinedSession)}
            onChange={(event) => {
              setNickname(event.target.value);
              setTouched(true);
              setNicknameError(undefined);
              setError(undefined);
            }}
            onBlur={() => setTouched(true)}
            aria-invalid={Boolean(feedback)}
            aria-describedby={feedback ? 'join-nickname-error' : 'join-nickname-hint'}
            className="min-h-12 w-full min-w-0 rounded-xl border border-line bg-field px-4 py-3 text-base placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-60 aria-invalid:border-danger-600"
          />
          {feedback ? (
            <p id="join-nickname-error" role="alert" className="text-sm text-danger-600">
              {feedback}
            </p>
          ) : (
            <p id="join-nickname-hint" className="text-sm text-muted">
              2–20 characters. Letters, numbers and spaces.
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger-600">
              {error}
            </p>
          )}
          {joinedSession && (
            <p className="text-sm text-muted">
              You have joined the room. Keep this page open, allow site storage, then continue to
              your room.
            </p>
          )}
          <button
            type="submit"
            disabled={joining || (!joinedSession && !parsedNickname.success)}
            className="mt-auto flex min-h-12 items-center justify-center rounded-xl bg-brand-500 px-4 py-3 font-bold text-on-brand transition-colors hover:bg-brand-400 active:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:bg-brand-100 disabled:text-muted"
          >
            {joining ? 'Joining room…' : joinedSession ? 'Continue to room' : 'Join room'}
          </button>
        </form>
      )}
    </section>
  );
}
