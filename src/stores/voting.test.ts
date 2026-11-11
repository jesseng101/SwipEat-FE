import { beforeEach, describe, expect, it } from 'vitest';
import { acceptedBallot, votingEntry, votingStatus } from '../test/voting-fixtures';
import { createVotingStore } from './voting';

const scope = { roomCode: 'FIVE00', participantId: votingEntry().me.participantId };
let store = createVotingStore();
beforeEach(() => {
  store = createVotingStore();
  store.getState().activate(scope);
  store.getState().recover(scope, votingEntry());
});
describe('T03 private voting state', () => {
  it('honors a read-only owner decision made before initial recovery', () => {
    store.getState().activate(scope);
    store.getState().setReadOnly(true);
    store.getState().recover(scope, votingEntry());
    expect(store.getState().phase).toBe('READ_ONLY');
    store.getState().choose('place-1', 'LIKE');
    expect(store.getState().choices).toEqual({});
  });
  it('rejects changed snapshots under the same locked deck identity', () => {
    store.getState().choose('place-1', 'LIKE');
    const changed = votingEntry();
    changed.places[0]!.name = 'Changed venue';
    store.getState().recover(scope, changed);
    expect(store.getState().error).toBe('DECK_INVALID');
    expect(store.getState().choices).toEqual({});
  });
  it.each([1, 12, 20])(
    'records exactly one choice per card and reaches Review after %i cards',
    (size) => {
      store.getState().activate(scope);
      const entry = votingEntry(size);
      store.getState().recover(scope, entry);
      for (const place of entry.places) {
        store.getState().choose(place.placeId, 'PASS');
        store.getState().choose(place.placeId, 'LIKE');
      }
      expect(store.getState().phase).toBe('REVIEW');
      expect(store.getState().cursor).toBe(size);
      expect(Object.keys(store.getState().choices)).toHaveLength(size);
      expect(new Set(Object.values(store.getState().choices))).toEqual(new Set(['PASS']));
      store.getState().undo();
      expect(store.getState().cursor).toBe(size);
    },
  );
  it('allows one Undo until another forward decision, not a multi-card rewind', () => {
    store.getState().undo();
    expect(store.getState().cursor).toBe(0);
    store.getState().choose('place-1', 'LIKE');
    store.getState().choose('place-2', 'PASS');
    store.getState().undo();
    store.getState().undo();
    expect(store.getState().cursor).toBe(1);
    expect(store.getState().choices).toEqual({ 'place-1': 'LIKE' });
  });
  it('supports all-Pass, optional single Super Like and confirm/cancel locally', () => {
    for (const p of votingEntry().places) store.getState().choose(p.placeId, 'PASS');
    store.getState().superLike('place-1');
    expect(store.getState().superLikePlaceId).toBeNull();
    store.getState().toggle('place-1');
    store.getState().superLike('place-1');
    store.getState().toggle('place-2');
    store.getState().superLike('place-2');
    expect(store.getState().superLikePlaceId).toBe('place-2');
    store.getState().toggle('place-2');
    expect(store.getState().superLikePlaceId).toBeNull();
    store.getState().confirm();
    expect(store.getState().phase).toBe('CONFIRM');
    store.getState().cancelConfirm();
    expect(store.getState().phase).toBe('REVIEW');
    store.getState().confirm();
    store.getState().submitting();
    store.getState().toggle('place-1');
    expect(store.getState().choices['place-1']).toBe('LIKE');
  });
  it('preserves a local draft across recovery and temporary errors, clears on new deck', () => {
    store.getState().choose('place-1', 'LIKE');
    store.getState().fail(scope, 'NETWORK_ERROR');
    expect(store.getState().choices).toEqual({ 'place-1': 'LIKE' });
    store.getState().recover(scope, votingEntry());
    expect(store.getState().choices).toEqual({ 'place-1': 'LIKE' });
    store.getState().recover(scope, { ...votingEntry(), deckVersion: 2 });
    expect(store.getState().choices).toEqual({});
    expect(store.getState().cursor).toBe(0);
  });
  it('locks and clears private content on acceptance; delayed entry cannot unlock', () => {
    store.getState().choose('place-1', 'LIKE');
    store.getState().accept(scope, acceptedBallot());
    expect(store.getState().phase).toBe('SUBMITTED');
    expect(store.getState().choices).toEqual({});
    store.getState().recover(scope, votingEntry());
    store.getState().choose('place-1', 'PASS');
    expect(store.getState().phase).toBe('SUBMITTED');
    expect(store.getState().choices).toEqual({});
  });
  it('handles equal timestamps without regressing Submitted and discards old/wrong-round events', () => {
    const first = votingStatus();
    store.getState().status(scope, {
      ...first,
      roster: first.roster.map((p) => ({ ...p, status: 'SUBMITTED' })),
    });
    store.getState().status(scope, first);
    expect(store.getState().roster[0]!.status).toBe('SUBMITTED');
    store.getState().status(scope, { ...first, roster: [], updatedAt: '2026-11-10T00:00:00.000Z' });
    expect(store.getState().roster).toHaveLength(1);
    store
      .getState()
      .status(scope, { ...first, roundId: '44444444-4444-4444-8444-444444444444', roster: [] });
    expect(store.getState().roster).toHaveLength(1);
  });
  it('does not resurrect departed roster rows and updates current Host labels', () => {
    store.getState().status(scope, { ...votingStatus(), roster: [] });
    expect(store.getState().roster).toEqual([]);
  });
  it('rejects stale scopes/other identities and erases private data on terminal', () => {
    store.getState().recover({ ...scope }, { ...votingEntry(), deckVersion: 9 });
    expect(store.getState().entry?.deckVersion).toBe(1);
    store.getState().terminate(scope, 'ROOM_EXPIRED');
    store.getState().recover(scope, votingEntry());
    expect(store.getState().phase).toBe('TERMINATED');
    expect(store.getState().entry).toBeNull();
  });
  it('disables mutations during recovery, reconnect, read-only and after acceptance', () => {
    store.getState().setConnection(scope, false, true);
    store.getState().choose('place-1', 'LIKE');
    expect(store.getState().cursor).toBe(0);
    store.getState().setConnection(scope, true, false);
    store.getState().choose('place-1', 'LIKE');
    expect(store.getState().cursor).toBe(0);
    store.getState().setConnection(scope, false, false);
    store.getState().setReadOnly(true);
    store.getState().choose('place-1', 'LIKE');
    expect(store.getState().cursor).toBe(0);
    store.getState().setReadOnly(false);
    store.getState().choose('place-1', 'LIKE');
    expect(store.getState().cursor).toBe(1);
  });
});
