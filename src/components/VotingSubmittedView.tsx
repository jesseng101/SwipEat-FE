import type { ParticipantVoteStatusDto } from '../api/types';
import { VoteStatusPanel } from './VoteStatusPanel';

export interface VotingSubmittedViewProps {
  roomCode: string;
  roster: ParticipantVoteStatusDto[];
  myParticipantId?: string;
  onBackToLobby?: () => void;
  className?: string;
}

/**
 * WF-03: Submitted / Waiting for Results (FR-27, D-10).
 * Locked screen: choices cannot be edited; Undo is unavailable (AC-04.3).
 * Hand-off point to EPIC 4 with embedded Group Vote Status panel (T15).
 */
export function VotingSubmittedView({
  roster,
  myParticipantId,
  onBackToLobby,
  className = '',
}: VotingSubmittedViewProps) {
  const submittedCount = roster.filter((p) => p.status === 'SUBMITTED').length;
  const totalCount = roster.length;
  const isEveryoneDone = totalCount > 0 && submittedCount === totalCount;

  return (
    <section
      data-testid="voting-submitted-view"
      aria-labelledby="voting-submitted-title"
      className={`mx-auto flex w-full max-w-lg flex-col gap-6 py-6 ${className}`}
    >
      {/* Success / Waiting Banner */}
      <div className="space-y-4 rounded-3xl border border-line bg-surface p-6 text-center shadow-md">
        <div
          aria-hidden="true"
          className="mx-auto flex size-16 items-center justify-center rounded-full bg-green-100 text-3xl text-ok-600"
        >
          ✓
        </div>

        <h1
          id="voting-submitted-title"
          data-testid="voting-submitted-title"
          className="text-2xl font-extrabold tracking-tight text-ink sm:text-3xl"
        >
          Submitted / Waiting for Results
        </h1>

        <p className="text-sm leading-relaxed text-muted">
          Your votes have been submitted. Individual choices remain private.
        </p>

        {/* Status / Epic 4 Hand-off Notice */}
        <div
          role="status"
          data-testid="voting-handoff-status"
          className="rounded-2xl border border-line bg-brand-50 p-4 text-sm font-medium text-brand-800"
        >
          {isEveryoneDone
            ? 'All participants have submitted! Waiting for group results…'
            : `Waiting for the rest of the group (${submittedCount} of ${totalCount} submitted)… Results will appear once everyone finishes.`}
        </div>

        {/* Locked Choices Indicator (AC-04.3) */}
        <div
          data-testid="voting-locked-indicator"
          className="flex items-center justify-center gap-2 rounded-xl border border-line bg-field/60 px-4 py-3 text-sm font-semibold text-muted"
        >
          <span aria-hidden="true">🔒</span>
          <span>Votes locked — choices cannot be edited</span>
        </div>

        {/* Return to Lobby action */}
        {onBackToLobby && (
          <div className="pt-2">
            <button
              type="button"
              onClick={onBackToLobby}
              data-testid="voting-submitted-back-lobby"
              className="min-h-12 w-full rounded-xl border border-line bg-surface px-4 py-3 text-sm font-bold text-ink shadow-xs hover:bg-field focus-visible:outline-2 focus-visible:outline-brand-800"
            >
              Return to Lobby
            </button>
          </div>
        )}
      </div>

      {/* Embedded Group Vote Status Panel (T15 / WF-06) */}
      <VoteStatusPanel
        roster={roster}
        myParticipantId={myParticipantId}
        variant="inline"
        title="Group progress"
      />
    </section>
  );
}
