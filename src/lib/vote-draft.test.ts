import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LocalVoteDraft } from '../api/types';
import {
  clearVoteDrafts,
  createVoteDraft,
  deleteVoteDraft,
  draftToVotingState,
  loadVoteDraft,
  saveVoteDraft,
  shouldDeleteDraftAfterFailure,
  sweepVoteDrafts,
  voteDraftKey,
  type VoteDraftEntry,
} from './vote-draft';

const P = '11111111-1111-4111-8111-111111111111';
const R = '22222222-2222-4222-8222-222222222222';
const D = '33333333-3333-4333-8333-333333333333';
const places = ['a', 'b', 'c', 'd'].map((placeId) => ({ placeId }));

const entry = (over: Partial<VoteDraftEntry> = {}): VoteDraftEntry => ({
  roundId: R,
  deckId: D,
  deckVersion: 1,
  me: { participantId: P },
  places,
  ...over,
});

const swipeDraft = (over: Partial<LocalVoteDraft> = {}): LocalVoteDraft =>
  createVoteDraft({
    participantId: P,
    roomCode: 'ABC123',
    roundId: R,
    deckId: D,
    deckVersion: 1,
    choices: { a: 'LIKE', b: 'PASS' },
    cursor: 2,
    lastAction: { placeId: 'b', undoable: true },
    phase: 'SWIPE',
    superLikePlaceId: null,
    ...over,
  });

const reviewDraft = (over: Partial<LocalVoteDraft> = {}): LocalVoteDraft =>
  swipeDraft({
    choices: { a: 'LIKE', b: 'PASS', c: 'LIKE', d: 'PASS' },
    cursor: 4,
    lastAction: null,
    phase: 'REVIEW',
    superLikePlaceId: 'c',
    ...over,
  });

const stored = () => localStorage.getItem(voteDraftKey(P, R));
const put = (value: unknown) =>
  localStorage.setItem(
    voteDraftKey(P, R),
    typeof value === 'string' ? value : JSON.stringify(value),
  );

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('storage key and shape', () => {
  it('scopes the key by participant and round', () => {
    expect(voteDraftKey(P, R)).toBe(`swipeat:vote-draft:${P}:${R}`);
  });

  it('createVoteDraft stamps schemaVersion 1 and updatedAt without mutating the input', () => {
    const choices = { a: 'LIKE' as const };
    const draft = createVoteDraft(
      {
        participantId: P,
        roomCode: 'ABC123',
        roundId: R,
        deckId: D,
        deckVersion: 1,
        choices,
        cursor: 1,
        lastAction: null,
        phase: 'SWIPE',
        superLikePlaceId: null,
      },
      new Date('2026-11-13T00:00:00.000Z'),
    );
    expect(draft.schemaVersion).toBe(1);
    expect(draft.updatedAt).toBe('2026-11-13T00:00:00.000Z');
    expect(draft.choices).toEqual(choices);
    expect(draft.choices).not.toBe(choices);
  });
});

describe('save and restore', () => {
  it('returns NONE when nothing is stored', () => {
    expect(loadVoteDraft(entry())).toEqual({ status: 'NONE' });
  });

  it('restores a SWIPE draft with a valid single-step Undo', () => {
    const draft = swipeDraft();
    expect(saveVoteDraft(draft)).toBe('SAVED');
    const result = loadVoteDraft(entry());
    expect(result).toEqual({ status: 'RESTORED', draft });
    if (result.status === 'RESTORED') {
      expect(draftToVotingState(result.draft)).toEqual({
        choices: { a: 'LIKE', b: 'PASS' },
        cursor: 2,
        lastAction: { placeId: 'b', undoable: true },
        superLikePlaceId: null,
        phase: 'SWIPE',
      });
    }
  });

  it('restores a REVIEW draft with its Super Like and no Undo', () => {
    saveVoteDraft(reviewDraft());
    const result = loadVoteDraft(entry());
    expect(result.status).toBe('RESTORED');
    if (result.status === 'RESTORED') {
      expect(result.draft.phase).toBe('REVIEW');
      expect(result.draft.superLikePlaceId).toBe('c');
      expect(result.draft.lastAction).toBeNull();
    }
  });

  it('restores an empty draft at the first card', () => {
    saveVoteDraft(swipeDraft({ choices: {}, cursor: 0, lastAction: null }));
    expect(loadVoteDraft(entry()).status).toBe('RESTORED');
  });

  it('never sends the draft anywhere', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    saveVoteDraft(swipeDraft());
    loadVoteDraft(entry());
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('Undo eligibility after restore (BR-21, BR-27)', () => {
  it('drops Undo when lastAction is not undoable', () => {
    saveVoteDraft(swipeDraft({ lastAction: { placeId: 'b', undoable: false } }));
    const result = loadVoteDraft(entry());
    expect(result.status === 'RESTORED' && result.draft.lastAction).toBeNull();
  });

  it('drops Undo when lastAction no longer points at the previous card', () => {
    saveVoteDraft(swipeDraft({ lastAction: { placeId: 'a', undoable: true } }));
    const result = loadVoteDraft(entry());
    expect(result.status).toBe('RESTORED');
    expect(result.status === 'RESTORED' && result.draft.lastAction).toBeNull();
  });

  it('drops Undo at the first card', () => {
    saveVoteDraft(
      swipeDraft({ choices: {}, cursor: 0, lastAction: { placeId: 'a', undoable: true } }),
    );
    const result = loadVoteDraft(entry());
    expect(result.status === 'RESTORED' && result.draft.lastAction).toBeNull();
  });
});

describe('stale drafts are deleted, never reused (BR-25, VE-08)', () => {
  const discardsWith = (reason: string) => {
    const result = loadVoteDraft(entry());
    expect(result).toEqual({ status: 'DISCARDED', reason });
    expect(stored()).toBeNull();
    expect(loadVoteDraft(entry())).toEqual({ status: 'NONE' });
  };

  it('schema version mismatch', () => {
    put({ ...swipeDraft(), schemaVersion: 2 });
    discardsWith('SCHEMA');
  });

  it('participant mismatch', () => {
    put({ ...swipeDraft(), participantId: '99999999-9999-4999-8999-999999999999' });
    discardsWith('PARTICIPANT');
  });

  it('round mismatch', () => {
    put({ ...swipeDraft(), roundId: '99999999-9999-4999-8999-999999999999' });
    discardsWith('ROUND');
  });

  it('deck mismatch', () => {
    saveVoteDraft(swipeDraft());
    expect(loadVoteDraft(entry({ deckId: '99999999-9999-4999-8999-999999999999' })).status).toBe(
      'DISCARDED',
    );
    expect(stored()).toBeNull();
  });

  it('deck version mismatch', () => {
    saveVoteDraft(swipeDraft());
    expect(loadVoteDraft(entry({ deckVersion: 2 }))).toEqual({
      status: 'DISCARDED',
      reason: 'VERSION',
    });
    expect(stored()).toBeNull();
  });

  it('malformed JSON and wrong shapes', () => {
    put('{not json');
    discardsWith('CORRUPT');
    put({ schemaVersion: 1, participantId: P });
    discardsWith('CORRUPT');
    put({ ...swipeDraft(), choices: { a: 'MAYBE' } });
    discardsWith('CORRUPT');
    put('null');
    discardsWith('CORRUPT');
  });

  it('inconsistent content: cursor past the deck, choices not matching the cursor', () => {
    put({ ...swipeDraft(), cursor: 9 });
    discardsWith('INCONSISTENT');
    put({ ...swipeDraft(), choices: { a: 'LIKE' }, cursor: 2 });
    discardsWith('INCONSISTENT');
    put({ ...swipeDraft(), choices: { x: 'LIKE', y: 'PASS' }, cursor: 2 });
    discardsWith('INCONSISTENT');
  });

  it('inconsistent phase and Super Like', () => {
    put(reviewDraft({ cursor: 3, choices: { a: 'LIKE', b: 'PASS', c: 'LIKE' } }));
    discardsWith('INCONSISTENT');
    put(reviewDraft({ superLikePlaceId: 'd' }));
    discardsWith('INCONSISTENT');
    put(reviewDraft({ superLikePlaceId: 'zzz' }));
    discardsWith('INCONSISTENT');
    put(swipeDraft({ superLikePlaceId: 'a' }));
    discardsWith('INCONSISTENT');
  });

  it('a changed card set is inconsistent, a reordered one only loses Undo', () => {
    saveVoteDraft(swipeDraft());
    const swapped = ['z', 'b', 'c', 'd'].map((placeId) => ({ placeId }));
    expect(loadVoteDraft(entry({ places: swapped }))).toEqual({
      status: 'DISCARDED',
      reason: 'INCONSISTENT',
    });

    saveVoteDraft(swipeDraft());
    const reordered = ['b', 'a', 'c', 'd'].map((placeId) => ({ placeId }));
    const result = loadVoteDraft(entry({ places: reordered }));
    expect(result.status).toBe('RESTORED');
    expect(result.status === 'RESTORED' && result.draft.lastAction).toBeNull();
  });
});

describe('delete and failure policy (BR-17, BR-24, FR-35)', () => {
  it('deleteVoteDraft removes only the matching draft', () => {
    saveVoteDraft(swipeDraft());
    localStorage.setItem('unrelated', 'x');
    expect(deleteVoteDraft(P, R)).toBe(true);
    expect(stored()).toBeNull();
    expect(localStorage.getItem('unrelated')).toBe('x');
  });

  it('deletes on 403 and 410 only', () => {
    expect(shouldDeleteDraftAfterFailure(403)).toBe(true);
    expect(shouldDeleteDraftAfterFailure(410)).toBe(true);
    for (const status of [undefined, 400, 401, 409, 422, 500, 502, 503, 504]) {
      expect(shouldDeleteDraftAfterFailure(status)).toBe(false);
    }
  });
});

describe('sweeping other drafts (shared-browser privacy)', () => {
  it('removes every other vote draft and keeps the current one and unrelated keys', () => {
    saveVoteDraft(swipeDraft());
    saveVoteDraft(swipeDraft({ roundId: '44444444-4444-4444-8444-444444444444' }));
    saveVoteDraft(swipeDraft({ participantId: '55555555-5555-4555-8555-555555555555' }));
    localStorage.setItem(`swipeat:session:ABC123`, 'keep');
    localStorage.setItem('other', 'keep');

    expect(sweepVoteDrafts({ participantId: P, roundId: R })).toBe(2);
    expect(stored()).not.toBeNull();
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    expect(keys.filter((k) => k?.startsWith('swipeat:vote-draft:'))).toEqual([voteDraftKey(P, R)]);
    expect(localStorage.getItem('swipeat:session:ABC123')).toBe('keep');
    expect(localStorage.getItem('other')).toBe('keep');
  });

  it('returns 0 when there is nothing to sweep', () => {
    expect(sweepVoteDrafts({ participantId: P, roundId: R })).toBe(0);
  });
});

describe('clearing drafts of one participant (terminal paths)', () => {
  it('removes every draft of that participant in any round and keeps the rest', () => {
    saveVoteDraft(swipeDraft());
    saveVoteDraft(swipeDraft({ roundId: '44444444-4444-4444-8444-444444444444' }));
    const other = swipeDraft({ participantId: '55555555-5555-4555-8555-555555555555' });
    saveVoteDraft(other);
    localStorage.setItem('other', 'keep');

    expect(clearVoteDrafts(P)).toBe(2);
    expect(stored()).toBeNull();
    expect(localStorage.getItem(voteDraftKey(other.participantId, other.roundId))).not.toBeNull();
    expect(localStorage.getItem('other')).toBe('keep');
  });

  it('returns 0 when there is nothing to clear', () => {
    expect(clearVoteDrafts(P)).toBe(0);
  });
});

describe('storage unavailable (VE-09, FR-15)', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
  });

  const blockStorage = () =>
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });

  it('every operation degrades without throwing when site data is blocked', () => {
    blockStorage();
    expect(saveVoteDraft(swipeDraft())).toBe('UNAVAILABLE');
    expect(loadVoteDraft(entry())).toEqual({ status: 'UNAVAILABLE' });
    expect(deleteVoteDraft(P, R)).toBe(false);
    expect(sweepVoteDrafts({ participantId: P, roundId: R })).toBe(0);
  });

  it('quota or write errors are reported, not thrown', () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(saveVoteDraft(swipeDraft())).toBe('UNAVAILABLE');
  });

  it('a read error is UNAVAILABLE and a remove error is reported', () => {
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(loadVoteDraft(entry())).toEqual({ status: 'UNAVAILABLE' });
    vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(deleteVoteDraft(P, R)).toBe(false);
  });

  it('a sweep that fails halfway does not throw', () => {
    saveVoteDraft(swipeDraft({ roundId: '44444444-4444-4444-8444-444444444444' }));
    vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(sweepVoteDrafts({ participantId: P, roundId: R })).toBe(0);
  });
});
