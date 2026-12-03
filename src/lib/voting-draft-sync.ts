import type { VotingScope, VotingStore } from '../stores/voting';
import {
  clearVoteDrafts,
  createVoteDraft,
  deleteVoteDraft,
  draftToVotingState,
  loadVoteDraft,
  saveVoteDraft,
  sweepVoteDrafts,
} from './vote-draft';

/** T09 adapter around T10 storage. One per route observer, no network or second socket. */
export function watchVotingDraft(store: VotingStore, scope: VotingScope, isCurrent: () => boolean) {
  let identity: string | null = null;
  let saved: string | null = null;
  let processing = false;
  let lastRound: string | undefined;
  const sync = () => {
    if (processing) return;
    processing = true;
    try {
      let state = store.getState();
      if (state.scope !== scope) return;
      if (state.entry) lastRound = state.entry.roundId;
      if (state.phase === 'ROUND_RECONCILING') return;
      if (state.phase === 'ROUND_ENDED') {
        if (state.entry) deleteVoteDraft(scope.participantId, state.entry.roundId);
        return;
      }
      if (state.phase === 'TERMINATED' || state.phase === 'SUBMITTED' || !isCurrent()) {
        if (lastRound) deleteVoteDraft(scope.participantId, lastRound);
        else clearVoteDrafts(scope.participantId, scope.roomCode);
        if (state.draftStorageUnavailable) store.setState({ draftStorageUnavailable: false });
        saved = null;
        return;
      }
      if (!state.entry) {
        // The store rejected an immutable snapshot. Do not restore that poisoned
        // deck's old choices after a later successful retry with the same ids.
        if (state.error === 'DECK_INVALID') {
          clearVoteDrafts(scope.participantId);
          saved = null;
          identity = null;
        }
        return;
      }
      const { entry } = state;
      const key = JSON.stringify([entry.roundId, entry.deckId, entry.deckVersion]);
      let initialized = false;
      if (key !== identity) {
        initialized = true;
        identity = key;
        saved = null;
        sweepVoteDrafts({ participantId: scope.participantId, roundId: entry.roundId });
        const result = loadVoteDraft(entry);
        if (result.status === 'UNAVAILABLE') store.setState({ draftStorageUnavailable: true });
        if (
          result.status === 'RESTORED' &&
          result.draft.roomCode.trim().toUpperCase() !== scope.roomCode
        ) {
          deleteVoteDraft(scope.participantId, entry.roundId);
        } else if (
          result.status === 'RESTORED' &&
          ['SWIPE', 'READ_ONLY'].includes(state.phase) &&
          state.cursor === 0 &&
          Object.keys(state.choices).length === 0
        ) {
          store.setState({
            ...draftToVotingState(result.draft),
            phase: state.readOnly ? 'READ_ONLY' : result.draft.phase,
          });
        }
        state = store.getState();
      }
      if (state.scope !== scope || !state.entry) return;
      const input = {
        participantId: scope.participantId,
        roomCode: scope.roomCode,
        roundId: entry.roundId,
        deckId: entry.deckId,
        deckVersion: entry.deckVersion,
        choices: state.choices,
        cursor: state.cursor,
        lastAction: state.lastAction,
        phase: state.cursor === entry.places.length ? ('REVIEW' as const) : ('SWIPE' as const),
        superLikePlaceId: state.superLikePlaceId,
      };
      const serialized = JSON.stringify(input);
      // Hydration is a read, not a local edit: never rewrite another tab's draft
      // just because this page opened or finished its initial recovery.
      if (initialized) {
        saved = serialized;
        return;
      }
      // Ownership/recovery changes never write stale in-memory data over a draft
      // belonging to the active editor. T11 restores latest data before unlocking.
      if (
        state.readOnly ||
        state.recovering ||
        state.reconnecting ||
        !['SWIPE', 'REVIEW', 'CONFIRM', 'SUBMITTING'].includes(state.phase)
      )
        return;
      if (serialized === saved) return;
      const result = saveVoteDraft(createVoteDraft(input));
      if (result === 'SAVED') saved = serialized;
      if (state.draftStorageUnavailable !== (result === 'UNAVAILABLE'))
        store.setState({ draftStorageUnavailable: result === 'UNAVAILABLE' });
    } finally {
      processing = false;
    }
  };
  const unsubscribe = store.subscribe(sync);
  sync();
  // Leaving the page is not leaving the round: unfinished drafts survive unmount.
  return unsubscribe;
}
