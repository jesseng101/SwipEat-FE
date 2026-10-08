import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { ApiError } from '../api/client';
import { createRoom } from '../api/rooms';
import type { ReferencePoint, SessionDto } from '../api/types';
import { ReferencePointPicker } from '../components/ReferencePointPicker';
import { getErrorMessage, getValidationMessage } from '../lib/errors';
import { saveSession, SessionStorageError } from '../lib/session';
import { createRoomBodySchema, nicknameSchema } from '../lib/validation';

export function CreateRoomPage() {
  const navigate = useNavigate();
  const [nickname, setNickname] = useState('');
  const [touched, setTouched] = useState(false);
  const [point, setPoint] = useState<ReferencePoint | null>(null);
  const [creating, setCreating] = useState(false);
  const [nicknameError, setNicknameError] = useState<string>();
  const [pointError, setPointError] = useState<string>();
  const [error, setError] = useState<string>();
  const [createdSession, setCreatedSession] = useState<SessionDto | null>(null);
  const request = useRef<AbortController | null>(null);
  const parsedNickname = nicknameSchema.safeParse(nickname);
  const parsedBody = createRoomBodySchema.safeParse({ nickname, referencePoint: point });
  const issue = !parsedNickname.success ? parsedNickname.error.issues[0] : undefined;
  const localNicknameError =
    touched && issue
      ? getValidationMessage({
          field: 'nickname',
          rule: issue.code === 'custom' ? String(issue.params?.rule ?? issue.code) : issue.code,
        })
      : undefined;
  const feedback = nicknameError ?? localNicknameError;

  useEffect(() => () => request.current?.abort(), []);

  function enterLobby(session: SessionDto) {
    try {
      saveSession(session.room.roomCode, {
        participantId: session.participant.participantId,
        participantToken: session.participantToken,
      });
      navigate(`/room/${encodeURIComponent(session.room.roomCode)}`);
    } catch (cause) {
      setError(getErrorMessage(cause instanceof SessionStorageError ? cause.code : undefined));
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    // A successful create must not be repeated when only session storage failed.
    if (createdSession) {
      enterLobby(createdSession);
      return;
    }
    if (!parsedBody.success) {
      setTouched(true);
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setCreating(true);
    setError(undefined);
    setNicknameError(undefined);
    setPointError(undefined);
    setNickname(parsedBody.data.nickname);
    try {
      const session = await createRoom(parsedBody.data, controller.signal);
      if (!controller.signal.aborted) {
        setCreatedSession(session);
        enterLobby(session);
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(getErrorMessage(cause instanceof ApiError ? cause.code : undefined));
        if (cause instanceof ApiError && cause.code === 'VALIDATION_ERROR') {
          for (const detail of cause.details ?? []) {
            if (detail.field === 'nickname')
              setNicknameError((previous) => previous ?? getValidationMessage(detail));
            if (detail.field === 'referencePoint' || detail.field.startsWith('referencePoint.'))
              setPointError((previous) => previous ?? getValidationMessage(detail));
          }
        }
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setCreating(false);
      }
    }
  }

  return (
    <section className="space-y-6" aria-labelledby="create-title">
      <Link
        to="/"
        className="inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-semibold text-accent-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"
      >
        <span aria-hidden="true">←</span>Back
      </Link>
      <h1 id="create-title" className="text-2xl font-extrabold tracking-tight">
        Create room
      </h1>
      <form onSubmit={handleSubmit} noValidate aria-busy={creating} className="space-y-6">
        <div className="space-y-3">
          <label htmlFor="nickname" className="block text-sm font-semibold">
            Display Nickname
          </label>
          <input
            id="nickname"
            name="nickname"
            type="text"
            value={nickname}
            disabled={creating || Boolean(createdSession)}
            autoComplete="off"
            placeholder="Your nickname"
            onChange={(event) => {
              setNickname(event.target.value);
              setTouched(true);
              setNicknameError(undefined);
              setError(undefined);
            }}
            onBlur={() => setTouched(true)}
            aria-invalid={Boolean(feedback)}
            aria-describedby={feedback ? 'nickname-error' : 'nickname-hint'}
            className="min-h-12 w-full min-w-0 rounded-xl border border-line bg-field px-4 py-3 text-base placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-60 aria-invalid:border-danger-600"
          />
          {feedback ? (
            <p id="nickname-error" role="alert" className="text-sm text-danger-600">
              {feedback}
            </p>
          ) : (
            <p id="nickname-hint" className="text-sm text-muted">
              2–20 characters. Letters, numbers and spaces.
            </p>
          )}
        </div>
        <ReferencePointPicker
          value={point}
          onChange={(selected) => {
            setPoint(selected);
            setPointError(undefined);
            setError(undefined);
          }}
          disabled={creating || Boolean(createdSession)}
          error={pointError}
        />
        {error && (
          <p role="alert" className="text-sm text-danger-600">
            {error}
          </p>
        )}
        {createdSession && (
          <p className="text-sm text-muted">
            Your room has been created. Keep this page open, allow site storage, then continue to
            your room.
          </p>
        )}
        <button
          type="submit"
          disabled={creating || (!createdSession && !parsedBody.success)}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-500 px-4 py-3 font-bold text-on-brand transition-colors hover:bg-brand-400 active:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:bg-brand-100 disabled:text-muted"
        >
          {creating ? 'Creating room…' : createdSession ? 'Continue to room' : 'Create room'}
        </button>
      </form>
    </section>
  );
}
