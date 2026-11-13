import { beforeEach, describe, expect, it } from 'vitest';

import {
  clearBallotDraft,
  getBallotDraft,
  getBallotDraftKey,
  saveBallotDraft,
  type BallotDraftScope,
} from './ballot-draft';

describe('ballot-draft (T10 / AC-05 / BR-25 / Contract §6)', () => {
  const scope: BallotDraftScope = {
    roomCode: 'AB12CD',
    roundId: 'round-1',
    participantId: 'p-1',
    deckId: 'deck-1',
    deckVersion: 1,
  };

  beforeEach(() => {
    localStorage.clear();
  });

  it('generates key scoped by schema version, roomCode, roundId, participantId, deckId, and deckVersion', () => {
    const key = getBallotDraftKey(scope);
    expect(key).toBe('swipeat:ballot-draft:v1:AB12CD:round-1:p-1:deck-1:1');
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
    expect(loaded?.roundId).toBe('round-1');
    expect(loaded?.deckId).toBe('deck-1');
    expect(loaded?.deckVersion).toBe(1);
    expect(loaded?.choices['place-1']).toEqual({ placeId: 'place-1', action: 'LIKE' });
    expect(loaded?.choices['place-2']).toEqual({ placeId: 'place-2', action: 'PASS' });
    expect(loaded?.superLikePlaceId).toBe('place-1');
    expect(loaded?.cursorIndex).toBe(2);
    expect(loaded?.isReviewing).toBe(true);
    expect(loaded?.lastUndoneChoice).toEqual({ placeId: 'place-2', action: 'PASS' });
    expect(loaded?.tabOwnerId).toBe('tab-123');
  });

  it('deletes drafts from previous deck versions or rounds on rematch to prevent silent reuse (AC-05.2, BR-25)', () => {
    // Save draft for deck 1 version 1 in round 1
    saveBallotDraft(scope, {
      choices: { 'place-1': { placeId: 'place-1', action: 'LIKE' } },
      cursorIndex: 1,
    });

    const deckV2Scope: BallotDraftScope = {
      roomCode: 'AB12CD',
      roundId: 'round-1',
      participantId: 'p-1',
      deckId: 'deck-1',
      deckVersion: 2, // New deck version
    };

    // When loading v2 draft, the v1 draft must be purged
    const v2Draft = getBallotDraft(deckV2Scope);
    expect(v2Draft).toBeNull();

    // v1 draft should now be gone from localStorage
    expect(localStorage.getItem(getBallotDraftKey(scope))).toBeNull();
  });

  it('deletes drafts from previous rounds for same participant in same room', () => {
    // Save draft in round 1
    saveBallotDraft(scope, {
      choices: { 'place-1': { placeId: 'place-1', action: 'LIKE' } },
      cursorIndex: 1,
    });

    const round2Scope: BallotDraftScope = {
      roomCode: 'AB12CD',
      roundId: 'round-2', // New round
      participantId: 'p-1',
      deckId: 'deck-1',
      deckVersion: 1,
    };

    // Loading round-2 draft should clean up round-1 draft
    const round2Draft = getBallotDraft(round2Scope);
    expect(round2Draft).toBeNull();
    expect(localStorage.getItem(getBallotDraftKey(scope))).toBeNull();
  });

  it('safely cleans up multiple stale drafts without skipping due to index mutation', () => {
    // Populate several older deck drafts for this participant
    for (let v = 1; v <= 5; v++) {
      saveBallotDraft(
        {
          roomCode: 'AB12CD',
          roundId: 'round-1',
          participantId: 'p-1',
          deckId: 'deck-1',
          deckVersion: v,
        },
        {
          choices: { 'place-1': { placeId: 'place-1', action: 'LIKE' } },
        },
      );
    }

    const currentScope: BallotDraftScope = {
      roomCode: 'AB12CD',
      roundId: 'round-1',
      participantId: 'p-1',
      deckId: 'deck-1',
      deckVersion: 6,
    };

    // Loading new version should clean up all 5 older versions without skipping
    getBallotDraft(currentScope);

    for (let v = 1; v <= 5; v++) {
      const oldKey = getBallotDraftKey({
        roomCode: 'AB12CD',
        roundId: 'round-1',
        participantId: 'p-1',
        deckId: 'deck-1',
        deckVersion: v,
      });
      expect(localStorage.getItem(oldKey)).toBeNull();
    }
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
        roundId: 'round-1',
        participantId: 'p-1',
        deckId: 'deck-1',
        deckVersion: 1,
        choices: { 'place-1': { placeId: 'place-1', action: 'INVALID_ACTION' } },
        updatedAt: new Date().toISOString(),
      }),
    );

    expect(getBallotDraft(scope)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('rejects and purges scope-mismatched draft data from target key', () => {
    const key = getBallotDraftKey(scope);
    // Draft payload has deckVersion 2 stored under deckVersion 1 key
    localStorage.setItem(
      key,
      JSON.stringify({
        version: 1,
        roomCode: 'AB12CD',
        roundId: 'round-1',
        participantId: 'p-1',
        deckId: 'deck-1',
        deckVersion: 2,
        choices: { 'place-1': { placeId: 'place-1', action: 'LIKE' } },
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

    // Test clear by room code string clears all participants' drafts for that room
    saveBallotDraft(scope, {
      choices: { 'place-1': { placeId: 'place-1', action: 'LIKE' } },
      cursorIndex: 1,
    });
    saveBallotDraft(
      {
        roomCode: 'AB12CD',
        roundId: 'round-1',
        participantId: 'p-2',
        deckId: 'deck-1',
        deckVersion: 1,
      },
      {
        choices: { 'place-2': { placeId: 'place-2', action: 'PASS' } },
        cursorIndex: 1,
      },
    );

    clearBallotDraft('AB12CD');
    expect(getBallotDraft(scope)).toBeNull();
    expect(
      getBallotDraft({
        roomCode: 'AB12CD',
        roundId: 'round-1',
        participantId: 'p-2',
        deckId: 'deck-1',
        deckVersion: 1,
      }),
    ).toBeNull();
  });

  it('clear-by-room removes only ballot-draft keys in that room, never touching non-draft or other rooms (regression)', () => {
    // 1. Save ballot drafts for room AB12CD (multiple participants)
    saveBallotDraft(scope, {
      choices: { 'place-1': { placeId: 'place-1', action: 'LIKE' } },
    });
    saveBallotDraft(
      {
        roomCode: 'AB12CD',
        roundId: 'round-1',
        participantId: 'p-2',
        deckId: 'deck-1',
        deckVersion: 1,
      },
      {
        choices: { 'place-2': { placeId: 'place-2', action: 'PASS' } },
      },
    );

    // 2. Save ballot draft for a different room OTHER
    saveBallotDraft(
      {
        roomCode: 'OTHER',
        roundId: 'round-1',
        participantId: 'p-1',
        deckId: 'deck-1',
        deckVersion: 1,
      },
      {
        choices: { 'place-3': { placeId: 'place-3', action: 'LIKE' } },
      },
    );

    // 3. Save non-draft keys in localStorage containing the room code segment
    localStorage.setItem('swipeat:session:AB12CD', JSON.stringify({ token: 'abc' }));
    localStorage.setItem('swipeat:criteria:AB12CD', JSON.stringify({ radiusKm: 5 }));
    localStorage.setItem('custom-app:room:AB12CD:data', 'important-data');
    localStorage.setItem('unrelated:AB12CD:state', 'should-not-be-deleted');

    // 4. Clear by room string with whitespace and lower-case to test normalization
    clearBallotDraft(' ab12cd ');

    // Verification:
    // AB12CD ballot drafts must be cleared
    expect(getBallotDraft(scope)).toBeNull();
    expect(
      getBallotDraft({
        roomCode: 'AB12CD',
        roundId: 'round-1',
        participantId: 'p-2',
        deckId: 'deck-1',
        deckVersion: 1,
      }),
    ).toBeNull();

    // OTHER room ballot draft must remain intact
    expect(
      getBallotDraft({
        roomCode: 'OTHER',
        roundId: 'round-1',
        participantId: 'p-1',
        deckId: 'deck-1',
        deckVersion: 1,
      }),
    ).not.toBeNull();

    // Non-draft keys in localStorage must NEVER be removed
    expect(localStorage.getItem('swipeat:session:AB12CD')).toBe(JSON.stringify({ token: 'abc' }));
    expect(localStorage.getItem('swipeat:criteria:AB12CD')).toBe(JSON.stringify({ radiusKm: 5 }));
    expect(localStorage.getItem('custom-app:room:AB12CD:data')).toBe('important-data');
    expect(localStorage.getItem('unrelated:AB12CD:state')).toBe('should-not-be-deleted');
  });

  it('prevents regex metacharacters from deleting arbitrary rooms or non-matching keys (regression)', () => {
    // 1. Populate drafts for two distinct rooms
    saveBallotDraft(scope, { choices: { 'place-1': { placeId: 'place-1', action: 'LIKE' } } });
    saveBallotDraft(
      {
        roomCode: 'OTHER',
        roundId: 'round-1',
        participantId: 'p-1',
        deckId: 'deck-1',
        deckVersion: 1,
      },
      { choices: { 'place-2': { placeId: 'place-2', action: 'PASS' } } },
    );

    // 2. Try clearing with wildcard and regex metacharacters
    clearBallotDraft('.*');
    clearBallotDraft('AB.*');
    clearBallotDraft('[A-Z]+');
    clearBallotDraft('(AB12CD|OTHER)');
    clearBallotDraft('^swipeat:');
    clearBallotDraft('AB12CD+');

    // Both rooms must remain untouched
    expect(getBallotDraft(scope)).not.toBeNull();
    expect(
      getBallotDraft({
        roomCode: 'OTHER',
        roundId: 'round-1',
        participantId: 'p-1',
        deckId: 'deck-1',
        deckVersion: 1,
      }),
    ).not.toBeNull();
  });

  it('safely ignores empty or malformed room strings without deleting any keys (regression)', () => {
    saveBallotDraft(scope, { choices: { 'place-1': { placeId: 'place-1', action: 'LIKE' } } });
    localStorage.setItem('swipeat:session:AB12CD', 'active-session');

    clearBallotDraft('');
    clearBallotDraft('   ');
    clearBallotDraft(' \t\n ');

    expect(getBallotDraft(scope)).not.toBeNull();
    expect(localStorage.getItem('swipeat:session:AB12CD')).toBe('active-session');
  });
});
