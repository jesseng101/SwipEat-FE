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
 * WF-03: Submitted / Waiting for Results
 * Locked screen: choices cannot be edited; Undo is disabled (AC-04.3).
 * Hand-off point to EPIC 4 with embedded Group Vote Status panel (T15).
 */
export function VotingSubmittedView({
  roster,
  myParticipantId,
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
          Votes Submitted!
        </h1>

        <p className="text-sm leading-relaxed text-muted">
          Your preferences have been securely recorded. Your individual votes remain private to you.
        </p>

        {/* Status / Epic 4 Hand-off Notice */}
        <div
          role="status"
          data-testid="voting-handoff-status"
          className="rounded-2xl border border-line bg-brand-50 p-4 text-sm font-medium text-brand-800"
        >
          {isEveryoneDone
            ? 'Everyone has voted! Preparing group results…'
            : `Waiting for the rest of the group (${submittedCount} of ${totalCount} submitted)… Results will appear once everyone finishes.`}
        </div>

        {/* Locked Undo/Edit Control (AC-04.3) */}
        <div className="pt-2">
          <button
            type="button"
            disabled
            data-testid="undo-vote-button"
            aria-disabled="true"
            className="w-full min-h-12 cursor-not-allowed rounded-xl border border-line bg-field px-4 py-3 text-sm font-semibold text-muted opacity-60"
          >
            Undo vote (Locked)
          </button>
          <p className="mt-1.5 text-xs text-muted">
            Submitted votes are final and cannot be edited or undone.
          </p>
        </div>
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
