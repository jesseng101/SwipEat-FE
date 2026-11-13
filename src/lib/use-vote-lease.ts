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

/** Pick up the previous editor's latest choices after a takeover or an expired lease. */
function restoreLatestDraft() {
  const { entry, phase } = useVotingStore.getState();
  if (!entry || ['SUBMITTING', 'SUBMITTED', 'TERMINATED'].includes(phase)) return;
  const result = loadVoteDraft(entry);
  if (result.status !== 'RESTORED') return;
  // The phase is derived from the cursor by setReadOnly(false), so only data is restored.
  const { phase: _phase, ...data } = draftToVotingState(result.draft);
  void _phase;
  useVotingStore.setState(data);
}

/**
 * One editor tab per participant and round. Other tabs are read-only until Take Over; a
 * SUBMITTED in any tab locks all tabs and clears the draft. The server remains the final
 * guard, so a stale tab that still submits gets ALREADY_SUBMITTED_CONFLICT.
 */
export function useVoteLease(): VoteLeaseView {
  const participantId = useVotingStore((s) => s.scope?.participantId);
  const roundId = useVotingStore((s) => s.entry?.roundId);
  const phase = useVotingStore((s) => s.phase);
  const terminated = phase === 'TERMINATED';
  const submitted = phase === 'SUBMITTED';
  const leaseRef = useRef<VoteLease | null>(null);
  const [view, setView] = useState<LeaseState>({
    role: 'EDITOR',
    locked: false,
    coordinated: true,
  });

  useEffect(() => {
    if (!participantId || !roundId || terminated) return;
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
  }, [participantId, roundId, terminated]);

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
