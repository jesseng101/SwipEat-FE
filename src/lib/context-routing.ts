import type { ContextStateDto } from '../api/types';

/** Explicit Edit/Review is the exception to the default submitted → status recovery route. */
export function contextRoute(roomCode: string, state: ContextStateDto, editing = false): string {
  const base = `/room/${encodeURIComponent(roomCode)}`;
  if (!state.round || !state.me.inRound) return base;
  if (state.round.phase === 'DECK_READY') return `${base}/deck`;
  // An open edit view may show the read-only form while generation starts.
  if (editing && ['COLLECTING', 'NO_MATCH', 'GENERATING'].includes(state.round.phase))
    return `${base}/criteria`;
  if (state.round.phase === 'COLLECTING' && state.myCriteria?.status !== 'SUBMITTED')
    return `${base}/criteria`;
  return `${base}/status`;
}
