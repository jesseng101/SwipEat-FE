import { Link } from 'react-router-dom';
import { getErrorMessage } from '../lib/errors';

const titles: Record<string, string> = {
  ROOM_NOT_FOUND: 'Room not found',
  ROOM_CLOSED: 'Room closed',
  ROOM_EXPIRED: 'Room expired',
  ROOM_FULL: 'Room full',
  INVALID_ROOM_CODE: 'Invalid room code',
};

export function RoomErrorState({
  code,
  onRetry,
  fallbackTitle = 'Unable to join room',
  retrying = false,
}: {
  code: string;
  onRetry?: () => void;
  fallbackTitle?: string;
  retrying?: boolean;
}) {
  const title = Object.hasOwn(titles, code) ? titles[code] : fallbackTitle;
  return (
    <section
      className="flex min-h-[calc(100dvh-6.5rem)] flex-col justify-center gap-6 py-8"
      aria-labelledby="room-error-title"
    >
      <div className="space-y-3 rounded-2xl border border-line bg-brand-50 p-5">
        <h1 id="room-error-title" className="text-2xl font-extrabold tracking-tight">
          {title}
        </h1>
        <p role="alert" className="text-sm leading-relaxed text-ink">
          {getErrorMessage(code)}
        </p>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="min-h-12 rounded-xl border border-brand-800 px-4 py-3 font-bold text-brand-800 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {retrying ? 'Trying again…' : 'Try again'}
        </button>
      )}
      <Link
        to="/"
        className="flex min-h-12 items-center justify-center rounded-xl bg-brand-500 px-4 py-3 font-bold text-on-brand hover:bg-brand-400 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-800"
      >
        Back to Home
      </Link>
    </section>
  );
}
