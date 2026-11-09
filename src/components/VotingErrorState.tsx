import { useEffect } from 'react';
import { Link } from 'react-router-dom';

import { clearBallotDraft } from '../lib/ballot-draft';
import { getErrorMessage } from '../lib/errors';

export type VotingErrorKind =
  'timed-out' | 'rejected' | 'conflict' | 'terminal' | 'upstream-deck' | 'late-joiner';

export interface VotingErrorStateProps {
  kind: VotingErrorKind;
  roomCode?: string;
  errorCode?: string;
  onRetry?: () => void;
  onBackToLobby?: () => void;
  retrying?: boolean;
  className?: string;
}

const titles: Record<VotingErrorKind, string> = {
  'timed-out': 'Voting Timed Out',
  rejected: 'Submission Failed',
  conflict: 'Voting Conflict',
  terminal: 'Voting Session Ended',
  'upstream-deck': 'Unable to Load Places',
  'late-joiner': 'Round in Progress',
};

/**
 * WF-04: Error, terminal, upstream-deck and late-joiner states.
 * Guarantees safe, non-sensitive messages (FR-34) and draft clearing on terminal events (T10/T14).
 */
export function VotingErrorState({
  kind,
  roomCode,
  errorCode,
  onRetry,
  onBackToLobby,
  retrying = false,
  className = '',
}: VotingErrorStateProps) {
  // On terminal error, immediately clear local ballot draft (T10 / T14)
  useEffect(() => {
    if (kind === 'terminal' && roomCode) {
      clearBallotDraft(roomCode);
    }
  }, [kind, roomCode]);

  const title = titles[kind] || 'Voting Error';

  const getMessage = (): string => {
    switch (kind) {
      case 'timed-out':
        return 'Voting time has expired. This voting round has ended.';
      case 'rejected':
        return errorCode
          ? getErrorMessage(errorCode)
          : 'Could not submit your vote. Please try again.';
      case 'conflict':
        return 'Your voting state was out of sync with the room. Please try again.';
      case 'terminal':
        if (errorCode) return getErrorMessage(errorCode);
        return 'This voting round is no longer active. All draft choices have been cleared.';
      case 'upstream-deck':
        return 'The group’s places could not be loaded. No votes were recorded.';
      case 'late-joiner':
        return 'A round is in progress. You will join the next one.';
      default:
        return 'Something went wrong. Please try again.';
    }
  };

  const isTerminalOrRoomClosed =
    kind === 'terminal' && (errorCode === 'ROOM_CLOSED' || errorCode === 'ROOM_EXPIRED');

  return (
    <section
      data-testid="voting-error-state"
      data-error-kind={kind}
      aria-labelledby="voting-error-title"
      className={`mx-auto flex w-full max-w-md flex-col justify-center gap-6 py-10 ${className}`}
    >
      <div className="space-y-3 rounded-3xl border border-line bg-surface p-6 text-center shadow-md">
        <span
          aria-hidden="true"
          className="mx-auto flex size-14 items-center justify-center rounded-full bg-amber-100 text-2xl text-amber-700"
        >
          {kind === 'rejected' || kind === 'conflict' ? '!' : 'ℹ'}
        </span>

        <h1 id="voting-error-title" className="text-2xl font-extrabold tracking-tight text-ink">
          {title}
        </h1>

        <p role="alert" className="text-sm leading-relaxed text-muted">
          {getMessage()}
        </p>
      </div>

      {/* Action Controls */}
      <div className="flex flex-col gap-3">
        {/* Retry button: Only available on rejected and conflict states (never on timed-out or terminal) */}
        {(kind === 'rejected' || kind === 'conflict') && onRetry && (
          <button
            type="button"
            onClick={onRetry}
            disabled={retrying}
            data-testid="voting-retry-button"
            className="min-h-12 w-full rounded-xl border border-brand-800 bg-surface px-4 py-3 font-bold text-brand-800 shadow-xs hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {retrying ? 'Retrying…' : 'Try again'}
          </button>
        )}

        {/* Back to Lobby action (for timed-out, upstream-deck, late-joiner, or non-closing errors) */}
        {!isTerminalOrRoomClosed && roomCode && (
          <button
            type="button"
            onClick={onBackToLobby}
            data-testid="voting-back-to-lobby-button"
            className="min-h-12 w-full rounded-xl bg-brand-500 px-4 py-3 font-bold text-on-brand shadow-xs hover:bg-brand-400 focus-visible:outline-2 focus-visible:outline-brand-800"
          >
            Return to Lobby
          </button>
        )}

        {/* Back to Home action */}
        <Link
          to="/"
          data-testid="voting-back-home-button"
          className={`flex min-h-12 w-full items-center justify-center rounded-xl border border-line px-4 py-3 font-bold text-ink shadow-xs hover:bg-field focus-visible:outline-2 focus-visible:outline-brand-800 ${
            isTerminalOrRoomClosed
              ? 'bg-brand-500 text-on-brand hover:bg-brand-400 border-transparent'
              : 'bg-surface'
          }`}
        >
          Back to Home
        </Link>
      </div>
    </section>
  );
}
