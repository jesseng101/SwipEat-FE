import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVotingStore } from '../stores/voting';
import { votingEntry } from '../test/voting-fixtures';
import { createVoteDraft, loadVoteDraft, saveVoteDraft, voteDraftKey } from './vote-draft';
import { watchVotingDraft } from './voting-draft-sync';

const entry = votingEntry();
const scope = { roomCode: 'FIVE00', participantId: entry.me.participantId };
let store = createVotingStore();
const stops: (() => void)[] = [];
beforeEach(() => {
  localStorage.clear();
  store = createVotingStore();
});
afterEach(() => {
  for (const stop of stops) stop();
  stops.length = 0;
  vi.restoreAllMocks();
});
function open(incoming = entry, readonly = false, current = () => true) {
  store.getState().activate(scope);
  if (readonly) store.getState().setReadOnly(true);
  stops.push(watchVotingDraft(store, scope, current));
  store.getState().recover(scope, incoming);
}
const key = () => voteDraftKey(scope.participantId, entry.roundId);
const saved = () => JSON.parse(localStorage.getItem(key())!);
function previousDraft() {
  return createVoteDraft({
    participantId: scope.participantId,
    roomCode: scope.roomCode,
    roundId: entry.roundId,
    deckId: entry.deckId,
    deckVersion: entry.deckVersion,
    choices: { 'place-1': 'LIKE' },
    cursor: 1,
    lastAction: { placeId: 'place-1', undoable: true },
    phase: 'SWIPE',
    superLikePlaceId: null,
  });
}
describe('T09 draft integration with the T10 module', () => {
  it('does not restore a draft with an inconsistent room scope', () => {
    saveVoteDraft({ ...previousDraft(), roomCode: 'OTHER0' });
    open();
    expect(store.getState().choices).toEqual({});
    expect(localStorage.getItem(key())).toBeNull();
  });
  it('does not keep a storage warning after authoritative acceptance', () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    open();
    store.getState().choose('place-1', 'LIKE');
    expect(store.getState().draftStorageUnavailable).toBe(true);
    store.getState().accept(scope);
    expect(store.getState().draftStorageUnavailable).toBe(false);
  });
  it.each([1, 12, 20])('persists every decision through Review for a %i-card deck', (size) => {
    const incoming = votingEntry(size);
    open(incoming);
    for (const place of incoming.places) {
      store.getState().choose(place.placeId, 'PASS');
      expect(saved().cursor).toBe(store.getState().cursor);
      expect(Object.keys(saved().choices)).toHaveLength(store.getState().cursor);
    }
    expect(saved().phase).toBe('REVIEW');
    expect(saved().lastAction).toBeNull();
    expect(loadVoteDraft(incoming).status).toBe('RESTORED');
  });
  it('keeps a draft on unmount and restores its one-step Undo on a fresh observer', () => {
    open();
    store.getState().choose('place-1', 'LIKE');
    store.getState().choose('place-2', 'PASS');
    stops.pop()!();
    store.getState().reset();
    open();
    expect(store.getState().cursor).toBe(2);
    store.getState().undo();
    expect(saved().cursor).toBe(1);
    expect(saved().choices).toEqual({ 'place-1': 'LIKE' });
    store.getState().undo();
    expect(saved().cursor).toBe(1);
  });
  it('restores Review and Super Like without an additional swipe Undo', () => {
    open();
    for (const p of entry.places) store.getState().choose(p.placeId, 'LIKE');
    store.getState().superLike('place-1');
    stops.pop()!();
    open();
    expect(store.getState()).toMatchObject({
      phase: 'REVIEW',
      cursor: 12,
      superLikePlaceId: 'place-1',
      lastAction: null,
    });
    store.getState().undo();
    expect(store.getState().cursor).toBe(12);
  });
  it('never restores or recreates an accepted draft', () => {
    saveVoteDraft(previousDraft());
    const accepted = structuredClone(entry);
    accepted.myStatus = 'SUBMITTED';
    accepted.roster[0]!.status = 'SUBMITTED';
    open(accepted);
    expect(localStorage.getItem(key())).toBeNull();
    expect(store.getState()).toMatchObject({ phase: 'SUBMITTED', choices: {}, lastAction: null });
  });
  it('removes drafts on termination even before entry is loaded', () => {
    saveVoteDraft(previousDraft());
    store.getState().activate(scope);
    stops.push(watchVotingDraft(store, scope, () => true));
    store.getState().terminate(scope, 'ROOM_CLOSED');
    expect(localStorage.getItem(key())).toBeNull();
  });
  it('preserves another room draft when the current room ends before entry recovery', () => {
    saveVoteDraft(previousDraft());
    const other = { ...previousDraft(), roundId: 'other-round', roomCode: 'OTHER0' };
    saveVoteDraft(other);
    store.getState().activate(scope);
    stops.push(watchVotingDraft(store, scope, () => true));
    store.getState().terminate(scope, 'ROOM_CLOSED');
    expect(localStorage.getItem(key())).toBeNull();
    expect(localStorage.getItem(voteDraftKey(scope.participantId, other.roundId))).not.toBeNull();
  });
  it('clears accepted drafts and ignores later pending recovery', () => {
    open();
    store.getState().choose('place-1', 'LIKE');
    store.getState().accept(scope);
    store.getState().recover(scope, entry);
    expect(localStorage.getItem(key())).toBeNull();
  });
  it('discards an incompatible deck draft and sweeps other participants and rounds', () => {
    saveVoteDraft(previousDraft());
    localStorage.setItem('swipeat:vote-draft:other:old-round', 'private');
    open({ ...entry, deckVersion: 2 });
    expect(store.getState().choices).toEqual({});
    expect(localStorage.getItem(key())).toBeNull();
    expect(localStorage.getItem('swipeat:vote-draft:other:old-round')).toBeNull();
    store.getState().choose('place-1', 'LIKE');
    expect(saved().deckVersion).toBe(2);
    const next = { ...entry, roundId: '44444444-4444-4444-8444-444444444444' };
    store.getState().recover(scope, next);
    expect(localStorage.getItem(key())).toBeNull();
    expect(store.getState().choices).toEqual({});
  });
  it('a read-only tab can restore but cannot overwrite the editor draft', () => {
    saveVoteDraft(previousDraft());
    const original = localStorage.getItem(key());
    open(entry, true);
    expect(store.getState()).toMatchObject({ phase: 'READ_ONLY', cursor: 1 });
    store.getState().choose('place-2', 'PASS');
    store.setState({ choices: { 'place-1': 'PASS' } });
    expect(localStorage.getItem(key())).toBe(original);
  });
  it('does not overwrite a hydrated draft while recovering or reconnecting', () => {
    saveVoteDraft(previousDraft());
    store.getState().activate(scope);
    store.getState().setConnection(scope, false, true);
    stops.push(watchVotingDraft(store, scope, () => true));
    store.getState().recover(scope, entry);
    expect(store.getState().cursor).toBe(1);
    store.getState().setConnection(scope, false, false);
    expect(saved().cursor).toBe(1);
    store.getState().setConnection(scope, true, false);
    store.getState().choose('place-2', 'PASS');
    expect(saved().cursor).toBe(1);
  });
  it('keeps completed choices on uncertain submit and transient refresh failure', () => {
    open();
    for (const p of entry.places) store.getState().choose(p.placeId, 'LIKE');
    store.getState().superLike('place-1');
    store.getState().confirm();
    store.getState().submitting();
    store.getState().fail(scope, 'NETWORK_ERROR');
    store.getState().submitFailed(scope, 'SUBMISSION_UNCONFIRMED');
    expect(saved()).toMatchObject({ cursor: 12, phase: 'REVIEW', superLikePlaceId: 'place-1' });
  });
  it('warns on quota errors and keeps voting in memory; a later save can recover', () => {
    const set = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key.startsWith('swipeat:vote-draft:')) throw new Error('quota');
      set(key, value);
    });
    open();
    store.getState().choose('place-1', 'LIKE');
    expect(store.getState()).toMatchObject({ cursor: 1, draftStorageUnavailable: true });
    spy.mockRestore();
    store.getState().choose('place-2', 'PASS');
    expect(store.getState().draftStorageUnavailable).toBe(false);
    expect(saved().cursor).toBe(2);
  });
  it('does not write after a session replacement or from obsolete observers', () => {
    let current = true;
    open(entry, false, () => current);
    store.getState().choose('place-1', 'LIKE');
    current = false;
    store.getState().setConnection(scope, true, false);
    expect(localStorage.getItem(key())).toBeNull();
    store.getState().activate({ ...scope });
    store.getState().recover(store.getState().scope!, entry);
    store.getState().choose('place-1', 'PASS');
    expect(localStorage.getItem(key())).toBeNull();
  });
  it('does not restore rejected snapshot choices on a later same-identity retry', () => {
    open();
    store.getState().choose('place-1', 'LIKE');
    const changed = structuredClone(entry);
    changed.places[0]!.name = 'Changed';
    store.getState().recover(scope, changed);
    expect(localStorage.getItem(key())).toBeNull();
    store.getState().recover(scope, changed);
    expect(store.getState().choices).toEqual({});
    expect(localStorage.getItem(key())).toBeNull();
  });
});
