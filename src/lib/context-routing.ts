import type { ContextStateDto } from '../api/types';

/** Explicit Edit/Review is the exception to the default submitted → status recovery route. */
export function contextRoute(
  roomCode: string,
  state: ContextStateDto,
  editing = false,
  viewingStatus = false,
): string {
  const base = `/room/${encodeURIComponent(roomCode)}`;
  if (!state.round) return base;
  // Explicit public-status navigation lets an unsubmitted Host use Proceed. Waiting
  // participants still recover to Lobby by default and never receive private data/decks.
  if (viewingStatus && (state.me.inRound || state.me.role === 'HOST') && !state.deck)
    return `${base}/status`;
  if (!state.me.inRound) return base;
  if (state.round.phase === 'DECK_READY') return `${base}/deck`;
  // An open edit view may show the read-only form while generation starts.
  if (editing && ['COLLECTING', 'NO_MATCH', 'GENERATING'].includes(state.round.phase))
    return `${base}/criteria`;
  if (state.round.phase === 'COLLECTING' && state.myCriteria?.status !== 'SUBMITTED')
    return `${base}/criteria`;
  return `${base}/status`;
}
