import { beforeEach, describe, expect, it } from 'vitest';

import {
  clearBallotDraft,
  getBallotDraft,
  getBallotDraftKey,
  saveBallotDraft,
  type BallotDraftScope,
} from './ballot-draft';

describe('ballot-draft (T10 / AC-05)', () => {
  const scope: BallotDraftScope = {
    roomCode: 'AB12CD',
    participantId: 'p-1',
    roundId: 'round-1',
  };

  beforeEach(() => {
    localStorage.clear();
  });

  it('saves and retrieves a valid ballot draft with LIKE and PASS actions', () => {
    const ok = saveBallotDraft(scope, {
      choices: {
        'place-1': { placeId: 'place-1', action: 'LIKE' },
        'place-2': { placeId: 'place-2', action: 'PASS' },
      },
      superLikePlaceId: 'place-1',
      cursorIndex: 2,
      isReviewing: true,
      lastUndoneChoice: { placeId: 'place-2', action: 'PASS' },
      tabOwnerId: 'tab-123',
    });

    expect(ok).toBe(true);

    const loaded = getBallotDraft(scope);
    expect(loaded).not.toBeNull();
    expect(loaded?.choices['place-1']).toEqual({ placeId: 'place-1', action: 'LIKE' });
    expect(loaded?.choices['place-2']).toEqual({ placeId: 'place-2', action: 'PASS' });
    expect(loaded?.superLikePlaceId).toBe('place-1');
    expect(loaded?.cursorIndex).toBe(2);
    expect(loaded?.isReviewing).toBe(true);
    expect(loaded?.lastUndoneChoice).toEqual({ placeId: 'place-2', action: 'PASS' });
    expect(loaded?.tabOwnerId).toBe('tab-123');
  });

  it('deletes drafts from previous rounds on rematch to prevent silent reuse (AC-05.2)', () => {
    // Save draft for round 1
    saveBallotDraft(scope, {
      choices: { 'place-1': { placeId: 'place-1', action: 'LIKE' } },
      cursorIndex: 1,
    });

    const round2Scope: BallotDraftScope = {
      roomCode: 'AB12CD',
      participantId: 'p-1',
      roundId: 'round-2', // Rematch with new round
    };

    // When loading round 2 draft, the round 1 draft must be purged
    const round2Draft = getBallotDraft(round2Scope);
    expect(round2Draft).toBeNull();

    // Round 1 draft should now be gone from localStorage
    expect(localStorage.getItem(getBallotDraftKey(scope))).toBeNull();
  });

  it('rejects and purges malformed or corrupted draft data without throwing', () => {
    const key = getBallotDraftKey(scope);
    localStorage.setItem(key, '{"invalid_json": true');

    expect(getBallotDraft(scope)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();

    // Invalid choice action (e.g. legacy SUPERLIKE instead of LIKE + superLikePlaceId)
    localStorage.setItem(
      key,
      JSON.stringify({
        version: 1,
        roomCode: 'AB12CD',
        participantId: 'p-1',
        roundId: 'round-1',
        choices: { 'place-1': { placeId: 'place-1', action: 'INVALID_ACTION' } },
        updatedAt: new Date().toISOString(),
      }),
    );

    expect(getBallotDraft(scope)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('returns false when save fails (e.g. invalid draft structure)', () => {
    const ok = saveBallotDraft(scope, {
      // @ts-expect-error Testing runtime invalid action
      choices: { 'place-1': { placeId: 'place-1', action: 'SUPERLIKE' } },
    });
    expect(ok).toBe(false);
  });

  it('clears drafts by scope or by room code string', () => {
    saveBallotDraft(scope, {
      choices: { 'place-1': { placeId: 'place-1', action: 'LIKE' } },
      cursorIndex: 1,
    });
    expect(getBallotDraft(scope)).not.toBeNull();

    clearBallotDraft(scope);
    expect(getBallotDraft(scope)).toBeNull();

    // Test clear by room code string
    saveBallotDraft(scope, {
      choices: { 'place-1': { placeId: 'place-1', action: 'LIKE' } },
      cursorIndex: 1,
    });
    clearBallotDraft('AB12CD');
    expect(getBallotDraft(scope)).toBeNull();
  });
});
