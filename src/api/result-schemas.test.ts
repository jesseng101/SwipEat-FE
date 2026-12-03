import { describe, expect, it } from 'vitest';

import { roundResultSchema } from './result-schemas';

const currentRound = { roundId: 'round-1', roomStateVersion: 3 };
const winner = {
  ...currentRound,
  resultId: 'result-1',
  deckId: 'deck-1',
  phase: 'RESOLVED',
  trigger: 'HOST_FORCE_FINISH',
  method: 'DIRECT_SCORE',
  includedVoterCount: 3,
  acceptedVoterCount: 2,
  winnerPlaceId: 'place-1',
  winnerPlaceSnapshotRef: 'deck-1/place-1',
  tiedTopPlaceIds: [],
};

describe('Epic 4 result payload', () => {
  it('accepts a pre-result and a committed winner', () => {
    expect(roundResultSchema.parse({ ...currentRound, phase: 'VOTING' })).not.toHaveProperty(
      'resultId',
    );
    expect(roundResultSchema.parse(winner)).toEqual(winner);
  });

  it('rejects private fields and incomplete terminal results', () => {
    expect(roundResultSchema.safeParse({ ...winner, choices: [] }).success).toBe(false);
    expect(roundResultSchema.safeParse({ ...winner, drawIndex: 0 }).success).toBe(false);
    expect(roundResultSchema.safeParse({ ...currentRound, phase: 'RESOLVED' }).success).toBe(false);
  });

  it('requires a roulette winner to belong to the persisted tie', () => {
    const roulette = { ...winner, method: 'ROULETTE', tiedTopPlaceIds: ['place-1', 'place-2'] };
    expect(roundResultSchema.safeParse(roulette).success).toBe(true);
    expect(
      roundResultSchema.safeParse({ ...roulette, tiedTopPlaceIds: ['place-2', 'place-3'] }).success,
    ).toBe(false);
  });

  it('preserves no-positive without a winner or wheel', () => {
    const noPositive = {
      ...winner,
      phase: 'NO_POSITIVE',
      method: 'NONE',
      winnerPlaceId: null,
      winnerPlaceSnapshotRef: null,
    };
    expect(roundResultSchema.safeParse(noPositive).success).toBe(true);
    expect(roundResultSchema.safeParse({ ...noPositive, winnerPlaceId: 'place-1' }).success).toBe(
      false,
    );
  });
});
