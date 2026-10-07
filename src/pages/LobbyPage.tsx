import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../api/client';
import { getLobby, leaveRoom } from '../api/rooms';
import type { LobbyStateDto } from '../api/types';
import { LeaveRoomDialog, type LeaveMode } from '../components/LeaveRoomDialog';
import { RoomErrorState } from '../components/RoomErrorState';
import { getErrorMessage } from '../lib/errors';
import { clearSession, getSession, type StoredSession } from '../lib/session';
import { roomCodeSchema } from '../lib/validation';
import { useLobbyStore } from '../stores/lobby';

const invalidSessions = ['INVALID_SESSION', 'NOT_A_PARTICIPANT'];
const endedRooms = ['ROOM_CLOSED', 'ROOM_EXPIRED'];
const secondary =
  'min-h-12 rounded-xl border border-line px-4 py-3 font-semibold hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-60';
type View = { phase: 'loading' } | { phase: 'ready' } | { phase: 'error'; code: string };

function modeFor(state: LobbyStateDto, id: string): LeaveMode {
  const me = state.participants.find((person) => person.participantId === id);
  if (me?.role !== 'HOST') return 'guest';
  return state.participants.some(
    (person) => person.participantId !== id && person.connectionStatus === 'CONNECTED',
  )
    ? 'transfer'
    : 'close';
}

function checkedState(state: LobbyStateDto, code: string, session: StoredSession): LobbyStateDto {
  if (state.room.roomCode !== code) throw new ApiError('INVALID_RESPONSE', 'Unexpected room.', 200);
  if (state.room.status === 'CLOSED') throw new ApiError('ROOM_CLOSED', 'Room closed.', 410);
  if (state.room.status === 'EXPIRED') throw new ApiError('ROOM_EXPIRED', 'Room expired.', 410);
  if (!state.participants.some((person) => person.participantId === session.participantId))
    throw new ApiError('INVALID_SESSION', 'Participant no longer present.', 401);
  return state;
}

export function LobbyPage() {
  const { roomCode } = useParams<{ roomCode: string }>();
  const parsed = roomCodeSchema.safeParse(roomCode);
  if (!parsed.success) return <RoomErrorState code="INVALID_ROOM_CODE" />;
  return <Lobby key={parsed.data} roomCode={parsed.data} />;
}

function Lobby({ roomCode }: { roomCode: string }) {
  const navigate = useNavigate();
  const state = useLobbyStore((store) => store.state);
  const [session, setSession] = useState<StoredSession | null>(null);
  const [view, setView] = useState<View>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState<LeaveMode | null>(null);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [leaveError, setLeaveError] = useState<string>();
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<{ message: string; value?: string }>();
  const leaveRequest = useRef<AbortController | null>(null);
  const copyRequest = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const stored = getSession(roomCode);
    useLobbyStore.getState().reset();
    if (!stored) navigate(`/join/${roomCode}`, { replace: true });
    else
      void getLobby(roomCode, stored.participantToken, controller.signal)
        .then((payload) => {
          if (controller.signal.aborted) return;
          if (getSession(roomCode)?.participantToken !== stored.participantToken) {
            navigate(`/join/${roomCode}`, { replace: true });
            return;
          }
          const snapshot = checkedState(payload, roomCode, stored);
          setSession(stored);
          useLobbyStore.getState().setState(snapshot);
          setView({ phase: 'ready' });
        })
        .catch((cause: unknown) => {
          if (controller.signal.aborted) return;
          const code = cause instanceof ApiError ? cause.code : 'INTERNAL_ERROR';
          if (invalidSessions.includes(code)) {
            // A stale lookup must not clear a different session saved by another tab.
            if (getSession(roomCode)?.participantToken === stored.participantToken)
              clearSession(roomCode);
            navigate(`/join/${roomCode}`, { replace: true });
          } else setView({ phase: 'error', code });
        });
    return () => {
      controller.abort();
      useLobbyStore.getState().reset();
    };
  }, [roomCode, attempt, navigate]);

  useEffect(
    () => () => {
      leaveRequest.current?.abort();
      copyRequest.current++;
    },
    [],
  );

  function terminalError(code: string, credential: StoredSession): boolean {
    if (invalidSessions.includes(code)) {
      if (getSession(roomCode)?.participantToken === credential.participantToken)
        clearSession(roomCode);
      useLobbyStore.getState().reset();
      navigate(`/join/${roomCode}`, { replace: true });
      return true;
    }
    if (endedRooms.includes(code)) {
      setDialog(null);
      useLobbyStore.getState().reset();
      setView({ phase: 'error', code });
      return true;
    }
    return false;
  }

  async function refreshMembers(controller: AbortController, credential: StoredSession) {
    const payload = await getLobby(roomCode, credential.participantToken, controller.signal);
    if (controller.signal.aborted) return;
    const snapshot = checkedState(payload, roomCode, credential);
    useLobbyStore.getState().setState(snapshot);
    setDialog(modeFor(snapshot, credential.participantId));
    setSelected('');
    setRefreshRequired(false);
  }

  async function confirmLeave(refreshOnly = false) {
    if (!session || !dialog || leaveRequest.current) return;
    if (getSession(roomCode)?.participantToken !== session.participantToken) {
      navigate(`/join/${roomCode}`, { replace: true });
      return;
    }
    const snapshot = useLobbyStore.getState().state;
    if (!snapshot || snapshot.room.roomCode !== roomCode) return;
    const currentMode = modeFor(snapshot, session.participantId);
    if (!refreshOnly && currentMode !== dialog) {
      setDialog(currentMode);
      setSelected('');
      setLeaveError('Room membership changed. Please review your leave choice.');
      return;
    }
    if (
      !refreshOnly &&
      (refreshRequired ||
        (dialog === 'transfer' &&
          !snapshot.participants.some(
            (person) =>
              person.participantId === selected &&
              person.participantId !== session.participantId &&
              person.connectionStatus === 'CONNECTED',
          )))
    )
      return;
    const controller = new AbortController();
    leaveRequest.current = controller;
    setBusy(true);
    setLeaveError(undefined);
    try {
      if (refreshOnly) await refreshMembers(controller, session);
      else {
        try {
          await leaveRoom(
            roomCode,
            session.participantToken,
            dialog === 'transfer' ? selected : undefined,
            controller.signal,
          );
        } catch (cause) {
          if (!(cause instanceof ApiError && cause.code === 'INVALID_SESSION')) throw cause;
        }
        if (!controller.signal.aborted) {
          if (getSession(roomCode)?.participantToken === session.participantToken)
            clearSession(roomCode);
          useLobbyStore.getState().reset();
          navigate('/', { replace: true });
        }
      }
    } catch (cause) {
      if (controller.signal.aborted) return;
      const code = cause instanceof ApiError ? cause.code : 'INTERNAL_ERROR';
      if (terminalError(code, session)) return;
      setLeaveError(getErrorMessage(code));
      if (['NEW_HOST_REQUIRED', 'INVALID_NEW_HOST'].includes(code)) {
        setRefreshRequired(true);
        try {
          await refreshMembers(controller, session);
        } catch (refreshCause) {
          if (!controller.signal.aborted) {
            const refreshCode =
              refreshCause instanceof ApiError ? refreshCause.code : 'INTERNAL_ERROR';
            if (!terminalError(refreshCode, session)) setLeaveError(getErrorMessage(refreshCode));
          }
        }
      }
    } finally {
      if (leaveRequest.current === controller) {
        leaveRequest.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  async function copy(value: string, kind: 'code' | 'link') {
    if (copying) return;
    const request = ++copyRequest.current;
    setCopying(true);
    setCopyFeedback(undefined);
    try {
      if (typeof navigator.clipboard?.writeText !== 'function')
        throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(value);
      if (request === copyRequest.current)
        setCopyFeedback({ message: kind === 'code' ? 'Room code copied.' : 'Invite link copied.' });
    } catch {
      if (request === copyRequest.current)
        setCopyFeedback({
          message: 'Could not copy automatically. Select the value below and copy it.',
          value,
        });
    } finally {
      if (request === copyRequest.current) setCopying(false);
    }
  }

  if (view.phase === 'error')
    return (
      <RoomErrorState
        code={view.code}
        fallbackTitle="Unable to load lobby"
        onRetry={
          endedRooms.includes(view.code)
            ? undefined
            : () => {
                setView({ phase: 'loading' });
                setAttempt((value) => value + 1);
              }
        }
      />
    );
  const ready = view.phase === 'ready' && state?.room.roomCode === roomCode && session;
  const me = ready
    ? state.participants.find((person) => person.participantId === session.participantId)
    : undefined;
  const candidates = ready
    ? state.participants.filter(
        (person) =>
          person.participantId !== session.participantId && person.connectionStatus === 'CONNECTED',
      )
    : [];
  return (
    <section
      className="flex min-h-[calc(100dvh-6.5rem)] flex-col gap-6"
      aria-labelledby="lobby-title"
    >
      <h1 id="lobby-title" className="sr-only">
        Lobby
      </h1>
      {!ready ? (
        <p role="status" className="text-sm text-muted">
          Loading lobby…
        </p>
      ) : (
        <>
          <p className="text-2xl font-extrabold tracking-tight">
            Room <span className="font-mono text-3xl tracking-wider">{state.room.roomCode}</span>
          </p>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              className={secondary}
              disabled={copying}
              onClick={() => void copy(state.room.roomCode, 'code')}
            >
              Copy code
            </button>
            <button
              type="button"
              className={secondary}
              disabled={copying}
              onClick={() => void copy(state.room.shareUrl, 'link')}
            >
              Copy invite link
            </button>
          </div>
          {copyFeedback && (
            <div className="space-y-2 rounded-xl border border-line bg-brand-50 p-3 text-sm">
              <p role="status">{copyFeedback.message}</p>
              {copyFeedback.value && (
                <label className="block space-y-2">
                  Value to copy
                  <input
                    readOnly
                    value={copyFeedback.value}
                    onFocus={(event) => event.target.select()}
                    className="min-h-12 w-full min-w-0 rounded-lg border border-line bg-field p-2 focus-visible:outline-2 focus-visible:outline-brand-800"
                  />
                </label>
              )}
            </div>
          )}
          <div className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
              Reference point
            </h2>
            <p className="rounded-xl border border-line bg-field px-4 py-3 text-sm break-words">
              {state.room.referencePoint.label}
            </p>
          </div>
          <div className="space-y-3">
            <h2 className="text-lg font-bold">
              Participants ({state.room.participantCount}/{state.room.maxParticipants})
            </h2>
            <ul aria-label="Participants" className="divide-y divide-line">
              {state.participants.map((person) => (
                <li
                  key={person.participantId}
                  className={`flex min-h-14 flex-wrap items-center gap-2 py-3 ${person.connectionStatus === 'GRACE_PERIOD' ? 'text-muted' : ''}`}
                >
                  <span className="min-w-0 break-words">{person.nickname}</span>
                  {person.participantId === session.participantId && (
                    <span className="text-sm font-semibold text-accent-700">(you)</span>
                  )}
                  {person.role === 'HOST' && (
                    <span className="rounded bg-brand-100 px-2 py-1 text-xs font-bold text-brand-800">
                      Host
                    </span>
                  )}
                  {person.connectionStatus === 'GRACE_PERIOD' && (
                    <span className="text-sm">Reconnecting…</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <p className="text-sm text-muted italic">Waiting for participants…</p>
          <button
            type="button"
            className={`${secondary} mt-auto w-full`}
            disabled={!me}
            onClick={() => {
              setDialog(modeFor(state, session.participantId));
              setSelected('');
              setLeaveError(undefined);
              setRefreshRequired(false);
            }}
          >
            Leave room
          </button>
          {dialog && (
            <LeaveRoomDialog
              mode={dialog}
              candidates={candidates}
              selected={selected}
              onSelect={setSelected}
              busy={busy}
              error={leaveError}
              refreshRequired={refreshRequired}
              onRefresh={() => void confirmLeave(true)}
              onConfirm={() => void confirmLeave()}
              onCancel={() => {
                if (!busy) setDialog(null);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
