import { useId } from 'react';
import { Link } from 'react-router-dom';

import { getErrorMessage } from '../lib/errors';

export type VotingErrorKind =
  | 'timed-out'
  | 'rejected'
  | 'conflict'
  | 'terminal'
  | 'upstream-deck'
  | 'late-joiner'
  | 'eligibility-lost';

export interface VotingErrorStateProps {
  kind: VotingErrorKind;
  roomCode?: string;
  errorCode?: string;
  onRetry?: () => void;
  onCheckStatus?: () => void;
  onBackToLobby?: () => void;
  retrying?: boolean;
  checkingStatus?: boolean;
  className?: string;
}

const titles: Record<VotingErrorKind, string> = {
  'timed-out': 'Submission Timed Out',
  rejected: 'Submission Failed',
  conflict: 'Vote Already Recorded',
  terminal: 'Voting Session Ended',
  'upstream-deck': 'Unable to Load Places',
  'late-joiner': 'Round in Progress',
  'eligibility-lost': 'Voting Eligibility Ended',
};

/**
 * WF-04: Error, terminal, upstream-deck and late-joiner states.
 * Guarantees safe, non-sensitive messages (FR-34), retry/check-status controls (FR-26, VE-26),
 * and locked view for conflicts (FR-25, VE-17).
 */
export function VotingErrorState({
  kind,
  roomCode,
  errorCode,
  onRetry,
  onCheckStatus,
  onBackToLobby,
  retrying = false,
  checkingStatus = false,
  className = '',
}: VotingErrorStateProps) {
  const headingId = useId();
  const title = titles[kind] || 'Voting Error';

  const getMessage = (): string => {
    switch (kind) {
      case 'timed-out':
        return 'Submission timed out without server confirmation. Your choices are saved. Please check status or retry.';
      case 'rejected':
        return errorCode
          ? getErrorMessage(errorCode)
          : 'Could not submit your vote. Please try again.';
      case 'conflict':
        return 'Your vote has already been submitted and recorded for this round. Choices are locked and cannot be overwritten.';
      case 'terminal':
        if (errorCode) return getErrorMessage(errorCode);
        return 'This voting round is no longer active. All draft choices have been cleared.';
      case 'upstream-deck':
        return 'The group’s places could not be loaded. No votes were recorded.';
      case 'late-joiner':
        return 'A round is in progress. You will join the next one.';
      case 'eligibility-lost':
        if (errorCode) return getErrorMessage(errorCode);
        return 'You are no longer eligible to participate in this voting round.';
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
      aria-labelledby={headingId}
      className={`mx-auto flex w-full max-w-md flex-col justify-center gap-6 py-10 ${className}`}
    >
      <div className="space-y-3 rounded-3xl border border-line bg-surface p-6 text-center shadow-md">
        <span
          aria-hidden="true"
          className="mx-auto flex size-14 items-center justify-center rounded-full bg-amber-100 text-2xl text-amber-700"
        >
          {kind === 'rejected' ? '!' : 'ℹ'}
        </span>

        <h1 id={headingId} className="text-2xl font-extrabold tracking-tight text-ink">
          {title}
        </h1>

        <p role="alert" className="text-sm leading-relaxed text-muted">
          {getMessage()}
        </p>
      </div>

      {/* Action Controls */}
      <div className="flex flex-col gap-3">
        {/* Check submission status (for timed-out or conflict: FR-26, VE-26, VE-17) */}
        {(kind === 'timed-out' || kind === 'conflict') && onCheckStatus && (
          <button
            type="button"
            onClick={onCheckStatus}
            disabled={checkingStatus}
            data-testid="voting-check-status-button"
            className="min-h-12 w-full rounded-xl bg-brand-500 px-4 py-3 font-bold text-on-brand shadow-xs hover:bg-brand-400 focus-visible:outline-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {checkingStatus ? 'Checking status…' : 'Check submission status'}
          </button>
        )}

        {/* Retry button: Available on timed-out (FR-26) and rejected (never on conflict or terminal) */}
        {(kind === 'rejected' || kind === 'timed-out') && onRetry && (
          <button
            type="button"
            onClick={onRetry}
            disabled={retrying}
            data-testid="voting-retry-button"
            className={`min-h-12 w-full rounded-xl border border-brand-800 px-4 py-3 font-bold shadow-xs focus-visible:outline-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:opacity-50 ${
              kind === 'rejected'
                ? 'bg-brand-500 text-on-brand hover:bg-brand-400 border-transparent'
                : 'bg-surface text-brand-800 hover:bg-brand-50'
            }`}
          >
            {retrying ? 'Retrying…' : kind === 'timed-out' ? 'Retry submission' : 'Try again'}
          </button>
        )}

        {/* Back to Lobby action (for timed-out, upstream-deck, late-joiner, eligibility-lost, conflict, or non-closing errors) */}
        {!isTerminalOrRoomClosed && roomCode && onBackToLobby && (
          <button
            type="button"
            onClick={onBackToLobby}
            data-testid="voting-back-to-lobby-button"
            className={`min-h-12 w-full rounded-xl border border-line px-4 py-3 font-bold text-ink shadow-xs hover:bg-field focus-visible:outline-2 focus-visible:outline-brand-800 ${
              kind === 'upstream-deck' || kind === 'late-joiner' || kind === 'eligibility-lost'
                ? 'bg-brand-500 text-on-brand hover:bg-brand-400 border-transparent'
                : 'bg-surface'
            }`}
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
