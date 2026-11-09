import { afterEach, describe, expect, it } from 'vitest';

import {
  clearBallotDraft,
  getBallotDraft,
  saveBallotDraft,
  type BallotDraft,
} from './ballot-draft';

describe('ballot-draft storage', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('saves, retrieves, and clears ballot draft', () => {
    const draft: BallotDraft = {
      roomCode: 'AB12CD',
      choices: {
        'place-1': { placeId: 'place-1', action: 'LIKE' },
        'place-2': { placeId: 'place-2', action: 'SUPERLIKE' },
      },
      updatedAt: '2026-11-09T14:00:00.000Z',
    };

    expect(getBallotDraft('AB12CD')).toBeNull();

    saveBallotDraft('AB12CD', draft);
    expect(getBallotDraft('AB12CD')).toEqual(draft);

    clearBallotDraft('AB12CD');
    expect(getBallotDraft('AB12CD')).toBeNull();
  });
});
