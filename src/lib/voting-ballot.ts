import type { BallotDecision, VotingEntryDto } from '../api/types';

/** Review/Submit share one exact-coverage rule. Missing choices never mean Pass. */
export function isCompleteBallot(
  entry: Pick<VotingEntryDto, 'places'>,
  choices: Record<string, BallotDecision>,
  superLikePlaceId: string | null,
) {
  const ids = entry.places.map((p) => p.placeId);
  return (
    ids.length >= 1 &&
    ids.length <= 20 &&
    new Set(ids).size === ids.length &&
    Object.keys(choices).length === ids.length &&
    ids.every(
      (id) => Object.hasOwn(choices, id) && (choices[id] === 'LIKE' || choices[id] === 'PASS'),
    ) &&
    (superLikePlaceId === null ||
      (ids.includes(superLikePlaceId) && choices[superLikePlaceId] === 'LIKE'))
  );
}
