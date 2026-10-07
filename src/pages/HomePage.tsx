import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { ApiError } from '../api/client';
import { getPreview } from '../api/rooms';
import { getErrorMessage } from '../lib/errors';
import { roomCodeSchema } from '../lib/validation';

export function HomePage() {
  const navigate = useNavigate();
  const [roomCode, setRoomCode] = useState('');
  const [touched, setTouched] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const parsedCode = roomCodeSchema.safeParse(roomCode);
  const feedback =
    error ?? (touched && !parsedCode.success ? getErrorMessage('INVALID_ROOM_CODE') : null);

  useEffect(() => () => request.current?.abort(), []);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    setRoomCode(event.target.value.toUpperCase());
    setError(null);
    setTouched(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The ref prevents duplicate requests even before React renders the loading state.
    if (request.current) return;
    if (!parsedCode.success) {
      setTouched(true);
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setRoomCode(parsedCode.data);
    setError(null);
    setChecking(true);
    try {
      await getPreview(parsedCode.data, controller.signal);
      if (!controller.signal.aborted) navigate(`/join/${parsedCode.data}`);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(getErrorMessage(cause instanceof ApiError ? cause.code : undefined));
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setChecking(false);
      }
    }
  }

  return (
    <section className="flex flex-col gap-6" aria-labelledby="home-title">
      <div className="space-y-2">
        <h1 id="home-title" className="text-3xl font-extrabold tracking-tight">
          SwipEat
        </h1>
        <p className="text-muted">Decide together, faster.</p>
      </div>
      <Link
        to="/create"
        className="flex min-h-12 items-center justify-center rounded-xl bg-brand-500 px-4 py-3 text-center font-bold text-on-brand transition-colors hover:bg-brand-400 active:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-800"
      >
        Create room
      </Link>

      <div className="flex items-center gap-3 text-sm text-muted" aria-hidden="true">
        <span className="h-px flex-1 bg-line" />
        <span>OR</span>
        <span className="h-px flex-1 bg-line" />
      </div>

      <form onSubmit={handleSubmit} noValidate aria-busy={checking} className="flex flex-col gap-3">
        <label htmlFor="room-code" className="text-sm font-semibold">
          Room Code
        </label>
        <input
          id="room-code"
          name="roomCode"
          type="text"
          value={roomCode}
          onChange={handleChange}
          onBlur={() => {
            setRoomCode((value) => value.trim());
            setTouched(true);
          }}
          disabled={checking}
          autoComplete="off"
          autoCapitalize="characters"
          enterKeyHint="go"
          spellCheck={false}
          placeholder="Enter 6-character code"
          aria-invalid={Boolean(feedback)}
          aria-describedby={feedback ? 'room-code-error' : 'room-code-hint'}
          className="min-h-12 w-full min-w-0 rounded-xl border border-line bg-field px-4 py-3 text-base text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-60 aria-invalid:border-danger-600"
        />
        {feedback ? (
          <p id="room-code-error" role="alert" className="text-sm text-danger-600">
            {feedback}
          </p>
        ) : (
          <p id="room-code-hint" className="text-sm text-muted">
            6 letters or numbers (A–Z, 0–9).
          </p>
        )}
        <button
          type="submit"
          disabled={!parsedCode.success || checking}
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-500 px-4 py-3 font-bold text-on-brand transition-colors hover:bg-brand-400 active:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:bg-brand-100 disabled:text-muted"
        >
          {checking && (
            <span
              aria-hidden="true"
              className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
            />
          )}
          {checking ? 'Checking room…' : 'Join room'}
        </button>
      </form>
    </section>
  );
}
