// Connects the multi-tab lease (E3-T11) to the voting store and the local draft (E3-T10).
import { useEffect, useRef, useState } from 'react';

import { useVotingStore } from '../stores/voting';
import { createVoteLease, type LeaseState, type VoteLease } from './vote-lease';
import { deleteVoteDraft, draftToVotingState, loadVoteDraft } from './vote-draft';

export interface VoteLeaseView {
  role: LeaseState['role'];
  locked: boolean;
  takeOver: () => void;
}

/** Choices, cursor and Super Like are saved state; the phase is derived by setReadOnly(false). */
function dataOnly<T extends { phase: unknown }>(state: T): Omit<T, 'phase'> {
  const { phase, ...data } = state;
  void phase;
  return data;
}

/**
 * Pick up the previous editor's latest choices after a takeover or an expired lease. A tab
 * must never continue from a stale in-memory copy: with no usable saved draft (none saved,
 * or one discarded as corrupt/inconsistent) it starts from a defined empty vote, matching
 * what is on disk. Only blocked storage keeps the in-memory state (nothing to compare to).
 */
function restoreLatestDraft() {
  const { entry, phase } = useVotingStore.getState();
  // An uncertain send owns an already confirmed ballot. A takeover may change
  // editing ownership, but must not replace that ballot while its result is unknown.
  if (
    !entry ||
    [
      'SUBMITTING',
      'UNCONFIRMED',
      'SUBMITTED',
      'TERMINATED',
      'ROUND_RECONCILING',
      'ROUND_ENDED',
    ].includes(phase)
  )
    return;
  const result = loadVoteDraft(entry);
  if (result.status === 'UNAVAILABLE') return;
  if (result.status === 'RESTORED') {
    useVotingStore.setState(dataOnly(draftToVotingState(result.draft)));
    return;
  }
  useVotingStore.setState({
    choices: {},
    cursor: 0,
    lastAction: null,
    superLikePlaceId: null,
  });
}

/**
 * One editor tab per participant and round. Other tabs are read-only until Take Over; a
 * SUBMITTED in any tab locks all tabs and clears the draft. The server remains the final
 * guard, so a stale tab that still submits gets ALREADY_SUBMITTED_CONFLICT.
 * Pass `enabled = false` until the page owns the current scope.
 */
export function useVoteLease(enabled = true): VoteLeaseView {
  const participantId = useVotingStore((s) => s.scope?.participantId);
  const roundId = useVotingStore((s) => s.entry?.roundId);
  const phase = useVotingStore((s) => s.phase);
  const terminated = ['TERMINATED', 'ROUND_RECONCILING', 'ROUND_ENDED'].includes(phase);
  const submitted = phase === 'SUBMITTED';
  const leaseRef = useRef<VoteLease | null>(null);
  const [view, setView] = useState<LeaseState>({
    role: 'EDITOR',
    locked: false,
    coordinated: true,
  });

  useEffect(() => {
    // `enabled` is false while the page still shows another scope, so no lease is started
    // for a participant or round this page does not own.
    if (!enabled || !participantId || !roundId || terminated) return;
    const lease = createVoteLease({
      participantId,
      roundId,
      onChange: (state, reason) => {
        setView(state);
        const store = useVotingStore.getState();
        if (state.locked) return;
        if (state.role === 'READ_ONLY') {
          store.setReadOnly(true);
          return;
        }
        // A tab that becomes the editor later (Take Over or an expired lease) continues
        // from the latest saved draft, never from a stale in-memory copy.
        if (reason !== 'ACQUIRED') restoreLatestDraft();
        store.setReadOnly(false);
      },
      onSubmitted: () => {
        deleteVoteDraft(participantId, roundId);
        const { scope } = useVotingStore.getState();
        if (scope) useVotingStore.getState().accept(scope);
      },
    });
    leaseRef.current = lease;
    lease.start();
    return () => {
      lease.stop();
      leaseRef.current = null;
    };
  }, [enabled, participantId, roundId, terminated]);

  // This tab's own submission: tell the other tabs and free the lease.
  useEffect(() => {
    if (submitted) leaseRef.current?.announceSubmitted();
  }, [submitted]);

  return {
    role: view.role,
    locked: view.locked,
    takeOver: () => void leaseRef.current?.takeOver(),
  };
}
