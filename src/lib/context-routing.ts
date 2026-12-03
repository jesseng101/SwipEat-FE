import type { ContextStateDto } from '../api/types';
import { env } from '../config/env';
import { isGenerationFailure } from './errors';
import type { ContextScope, ContextStore } from '../stores/context';

export function isBlockingContextError(code: string | null): boolean {
  return code !== null && !isGenerationFailure(code) && code !== 'NO_MATCHING_PLACES';
}

/** Recheck live recovery/ownership before accepting local edits or sending a write. */
export function canEditCriteria(
  current: ReturnType<ContextStore['getState']>,
  scope: ContextScope,
  roundNo: number,
): boolean {
  return (
    current.scope === scope &&
    current.state?.round?.roundNo === roundNo &&
    current.state.me.inRound &&
    ['COLLECTING', 'NO_MATCH'].includes(current.state.round.phase) &&
    !current.recovering &&
    !current.reconnecting &&
    !isBlockingContextError(current.error)
  );
}

/** Explicit Edit/Review is the exception to the default submitted → status recovery route. */
export function contextRoute(
  roomCode: string,
  state: ContextStateDto,
  editing = false,
  viewingStatus = false,
): string {
  const base = `/room/${encodeURIComponent(roomCode)}`;
  if (!state.round) return base;
  if (['RESOLVED', 'NO_POSITIVE', 'FINALIZING', 'TIE_ROULETTE'].includes(state.round.phase))
    return `${base}/result`;
  if (state.round.phase === 'VOTING' && state.me.inRound)
    return `${base}/${env.enableEpic3Voting ? 'vote' : 'deck'}`;
  // Explicit public-status navigation lets an unsubmitted Host use Proceed. Waiting
  // participants still recover to Lobby by default and never receive private data/decks.
  if (viewingStatus && (state.me.inRound || state.me.role === 'HOST') && !state.deck)
    return `${base}/status`;
  if (!state.me.inRound) return base;
  if (state.round.phase === 'DECK_READY')
    return `${base}/${env.enableEpic3Voting ? 'vote' : 'deck'}`;
  // An open edit view may show the read-only form while generation starts.
  if (editing && ['COLLECTING', 'NO_MATCH', 'GENERATING'].includes(state.round.phase))
    return `${base}/criteria`;
  if (state.round.phase === 'COLLECTING' && state.myCriteria?.status !== 'SUBMITTED')
    return `${base}/criteria`;
  return `${base}/status`;
}
