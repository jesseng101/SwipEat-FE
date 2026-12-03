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
  it.each(['missing', 'extra', 'unsupported', 'invalid Super Like'] as const)(
    'T12 refuses confirmation with %s instead of inventing a Pass',
    (kind) => {
      for (const p of votingEntry().places) store.getState().choose(p.placeId, 'PASS');
      const choices = { ...store.getState().choices };
      if (kind === 'missing') delete choices['place-1'];
      if (kind === 'extra') choices['unknown-place'] = 'LIKE';
      if (kind === 'unsupported') Reflect.set(choices, 'place-1', 'UNSUPPORTED');
      store.setState({
        choices,
        ...(kind === 'invalid Super Like' ? { superLikePlaceId: 'place-1' } : {}),
      });
      store.getState().confirm();
      expect(store.getState().phase).toBe('REVIEW');
    },
  );
  it('T12 review mutations honor the read-only flag even during a stale render', () => {
    for (const p of votingEntry().places) store.getState().choose(p.placeId, 'LIKE');
    store.setState({ readOnly: true });
    store.getState().toggle('place-1');
    store.getState().superLike('place-1');
    store.getState().confirm();
    expect(store.getState().choices['place-1']).toBe('LIKE');
    expect(store.getState().superLikePlaceId).toBeNull();
    expect(store.getState().phase).toBe('REVIEW');
  });
  it('T12 refuses Super Like for a place outside the locked deck', () => {
    for (const p of votingEntry().places) store.getState().choose(p.placeId, 'LIKE');
    store.setState({ choices: { ...store.getState().choices, unknown: 'LIKE' } });
    store.getState().superLike('unknown');
    expect(store.getState().superLikePlaceId).toBeNull();
  });
  function beginSubmit() {
    for (const p of votingEntry().places) store.getState().choose(p.placeId, 'LIKE');
    store.getState().superLike('place-1');
    store.getState().confirm();
    store.getState().submitting();
  }
  it('keeps the read-only flag set during SUBMITTING, so a rejected POST does not unlock the tab', () => {
    beginSubmit();
    store.getState().setReadOnly(true);
    expect(store.getState()).toMatchObject({ phase: 'SUBMITTING', readOnly: true });
    store.getState().submitFailed(scope, 'INVALID_BALLOT');
    expect(store.getState()).toMatchObject({ phase: 'READ_ONLY', readOnly: true });
  });
  it('an ownership change back to editor during SUBMITTING also keeps the new flag', () => {
    beginSubmit();
    store.getState().setReadOnly(true);
    store.getState().setReadOnly(false);
    store.getState().submitFailed(scope, 'INVALID_BALLOT');
    expect(store.getState().phase).toBe('REVIEW');
  });
  it.each(['SUBMISSION_UNCONFIRMED', 'NETWORK_ERROR', 'INTERNAL_ERROR', 'INVALID_BALLOT'])(
    'keeps choices and locks ambiguous submit %s until status recovery',
    (code) => {
      beginSubmit();
      const choices = store.getState().choices;
      store.getState().submitFailed(scope, code);
      expect(store.getState()).toMatchObject({
        phase: code === 'INVALID_BALLOT' ? 'REVIEW' : 'UNCONFIRMED',
        choices,
        superLikePlaceId: 'place-1',
        error: code,
        acceptedBallot: null,
      });
      store.getState().confirm();
      expect(store.getState().phase).toBe(code === 'INVALID_BALLOT' ? 'CONFIRM' : 'UNCONFIRMED');
    },
  );
  it('blocks invalid accepted responses instead of staying Submitting', () => {
    beginSubmit();
    const ballot = acceptedBallot();
    ballot.choices.pop();
    store.getState().accept(scope, ballot);
    expect(store.getState().phase).toBe('UNCONFIRMED');
    expect(store.getState().error).toBe('INVALID_RESPONSE');
    expect(Object.keys(store.getState().choices)).toHaveLength(12);
    expect(store.getState().acceptedBallot).toBeNull();
  });
  it.each(['DECK_INVALID', 'ROUND_NOT_READY', 'DECK_MISMATCH'])(
    'blocks edits for a definitive %s, even with an entry already loaded',
    (code) => {
      store.getState().choose('place-1', 'LIKE');
      store.getState().fail(scope, code);
      expect(store.getState().phase).toBe('ERROR');
      store.getState().choose('place-2', 'PASS');
      store.getState().undo();
      store.getState().confirm();
      expect(store.getState().choices).toEqual({ 'place-1': 'LIKE' });
      expect(store.getState().cursor).toBe(1);
      store.getState().recover(scope, votingEntry(), votingStatus());
      expect(store.getState().phase).toBe('SWIPE');
    },
  );
  it.each(['DECK_INVALID', 'ROUND_NOT_READY', 'DECK_MISMATCH'])(
    'blocks a failed submit with %s without discarding its choices',
    (code) => {
      beginSubmit();
      store.getState().submitFailed(scope, code);
      expect(store.getState().phase).toBe('ERROR');
      expect(Object.keys(store.getState().choices)).toHaveLength(12);
    },
  );
  it('does not classify a conflict code as acceptance; T13 must supply the own accepted ballot', () => {
    beginSubmit();
    store.getState().submitFailed(scope, 'ALREADY_SUBMITTED_CONFLICT');
    expect(store.getState().phase).toBe('UNCONFIRMED');
    expect(store.getState().acceptedBallot).toBeNull();
    store.getState().accept(scope, acceptedBallot());
    expect(store.getState().phase).toBe('SUBMITTED');
    expect(store.getState().choices).toEqual({});
  });
  it('ignores stale submit failures after acceptance, termination or scope replacement', () => {
    beginSubmit();
    store.getState().accept(scope, acceptedBallot());
    store.getState().submitFailed(scope, 'SUBMISSION_UNCONFIRMED');
    expect(store.getState().phase).toBe('SUBMITTED');
    store.getState().terminate(scope, 'ROOM_CLOSED');
    store.getState().submitFailed(scope, 'NETWORK_ERROR');
    expect(store.getState().phase).toBe('TERMINATED');
    const replacement = { ...scope };
    store.getState().activate(replacement);
    store.getState().recover(replacement, votingEntry());
    beginSubmit();
    store.getState().submitFailed(scope, 'NETWORK_ERROR');
    expect(store.getState().phase).toBe('SUBMITTING');
  });
  it('clears private choices on a terminal submit failure', () => {
    beginSubmit();
    store.getState().submitFailed(scope, 'ROOM_EXPIRED');
    expect(store.getState().phase).toBe('TERMINATED');
    expect(store.getState().entry).toBeNull();
    expect(store.getState().choices).toEqual({});
  });
  it('keeps a custom 5xx background failure non-blocking but blocks a 4xx', () => {
    store.getState().fail(scope, 'HTTP_ERROR', 503);
    expect(store.getState().phase).toBe('SWIPE');
    store.getState().fail(scope, 'HTTP_ERROR', 400);
    expect(store.getState().phase).toBe('ERROR');
  });
  it.each(['SWIPE', 'CONFIRM', 'SUBMITTING'] as const)(
    'keeps %s and local choices on a background read failure',
    (phase) => {
      store.getState().choose('place-1', 'LIKE');
      if (phase !== 'SWIPE') {
        for (const p of votingEntry().places.slice(1)) store.getState().choose(p.placeId, 'PASS');
        store.getState().confirm();
        if (phase === 'SUBMITTING') store.getState().submitting();
      }
      const choices = store.getState().choices;
      store.getState().fail(scope, 'NETWORK_ERROR');
      expect(store.getState()).toMatchObject({ phase, error: 'NETWORK_ERROR', choices });
      store.getState().recover(scope, votingEntry(), votingStatus());
      expect(store.getState()).toMatchObject({ phase, error: null, choices });
    },
  );
  it('uses blocking Error only before an entry is available', () => {
    store.getState().activate(scope);
    store.getState().fail(scope, 'NETWORK_ERROR');
    expect(store.getState().phase).toBe('ERROR');
  });
  it('does not resurrect a departed member from stale status or untimestamped entry', () => {
    const entry = votingEntry();
    entry.roster.push({
      ...entry.roster[0]!,
      participantId: '00000000-0000-4000-8000-000000000102',
      displayName: 'Departed',
    });
    store.getState().recover(scope, entry, votingStatus(entry));
    const newer = { ...votingStatus(), updatedAt: '2026-11-11T00:01:00.000Z' };
    store.getState().status(scope, newer);
    store.getState().recover(scope, entry, votingStatus(entry));
    expect(store.getState().roster).toEqual(newer.roster);
    expect(store.getState().updatedAt).toBe(newer.updatedAt);
    store.getState().recover(scope, entry);
    expect(store.getState().roster).toEqual(newer.roster);
    expect(store.getState().entry?.roster).toEqual(newer.roster);
  });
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
  it.each(['SUBMITTING', 'UNCONFIRMED'] as const)(
    'keeps %s on recover even when the tab is read-only (an uncertain POST is not editable)',
    (phase) => {
      beginSubmit();
      if (phase === 'UNCONFIRMED') store.getState().submitFailed(scope, 'SUBMISSION_UNCONFIRMED');
      expect(store.getState().phase).toBe(phase);
      store.getState().setReadOnly(true);
      store.getState().recover(scope, votingEntry());
      expect(store.getState().phase).toBe(phase);
      expect(store.getState().readOnly).toBe(true);
      expect(Object.keys(store.getState().choices)).toHaveLength(12);
      if (phase === 'UNCONFIRMED') expect(store.getState().error).toBe('SUBMISSION_UNCONFIRMED');
    },
  );
  it('recovers on retry after a DECK_INVALID snapshot instead of failing forever', () => {
    const changed = votingEntry();
    changed.places[0]!.name = 'Changed venue';
    store.getState().recover(scope, changed);
    expect(store.getState().phase).toBe('ERROR');
    store.getState().recover(scope, changed);
    expect(store.getState().phase).toBe('SWIPE');
    expect(store.getState().error).toBeNull();
    expect(store.getState().entry?.places[0]?.name).toBe('Changed venue');
  });
  it('keeps a blocking ERROR when edit ownership changes', () => {
    store.getState().fail(scope, 'DECK_INVALID');
    store.getState().setReadOnly(false);
    expect(store.getState().phase).toBe('ERROR');
    store.getState().choose('place-1', 'LIKE');
    expect(store.getState().choices).toEqual({});
    store.getState().setReadOnly(true);
    expect(store.getState().phase).toBe('ERROR');
    store.getState().recover(scope, votingEntry());
    expect(store.getState().phase).toBe('READ_ONLY');
  });
  it.each([408, 429])('treats HTTP %i as a transient background error', (status) => {
    store.getState().fail(scope, 'HTTP_ERROR', status);
    expect(store.getState().phase).toBe('SWIPE');
    expect(store.getState().error).toBe('HTTP_ERROR');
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
  it('keeps own roster Submitted when entry confirms acceptance before the status read', () => {
    const entry = votingEntry();
    entry.myStatus = 'SUBMITTED';
    entry.roster[0]!.status = 'SUBMITTED';
    store.getState().recover(scope, entry, votingStatus());
    expect(store.getState().phase).toBe('SUBMITTED');
    expect(store.getState().entry?.myStatus).toBe('SUBMITTED');
    expect(store.getState().roster[0]!.status).toBe('SUBMITTED');
    store.getState().status(scope, votingStatus());
    expect(store.getState().roster[0]!.status).toBe('SUBMITTED');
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
