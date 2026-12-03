import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { useVotingStore } from '../stores/voting';
import { acceptedBallot, votingEntry } from '../test/voting-fixtures';
import { useVoteLease } from './use-vote-lease';
import { createVoteDraft, loadVoteDraft, saveVoteDraft, voteDraftKey } from './vote-draft';
import { voteLeaseKey } from './vote-lease';

const entry = votingEntry();
const participantId = entry.me.participantId;
const roundId = entry.roundId;
const scope = { roomCode: 'FIVE00', participantId };
const channelName = `swipeat:vote-lease-channel:${participantId}:${roundId}`;

function foreignLease() {
  localStorage.setItem(
    voteLeaseKey(participantId, roundId),
    JSON.stringify({ tabId: 'other-tab', expiresAt: Date.now() + 60_000 }),
  );
}

function savedDraft() {
  return createVoteDraft({
    participantId,
    roomCode: scope.roomCode,
    roundId,
    deckId: entry.deckId,
    deckVersion: entry.deckVersion,
    choices: { 'place-1': 'LIKE', 'place-2': 'PASS' },
    cursor: 2,
    lastAction: { placeId: 'place-2', undoable: true },
    phase: 'SWIPE',
    superLikePlaceId: null,
  });
}

beforeEach(() => {
  localStorage.clear();
  useVotingStore.getState().reset();
  useVotingStore.getState().activate(scope);
  useVotingStore.getState().recover(scope, votingEntry());
});

describe('useVoteLease', () => {
  it('Take Over cannot replace an unconfirmed ballot with another saved draft', () => {
    foreignLease();
    const { result } = renderHook(() => useVoteLease());
    const choices = Object.fromEntries(entry.places.map((p) => [p.placeId, 'PASS' as const]));
    act(() =>
      useVotingStore.setState({ phase: 'UNCONFIRMED', choices, cursor: entry.places.length }),
    );
    saveVoteDraft(savedDraft());
    act(() => result.current.takeOver());
    expect(result.current.role).toBe('EDITOR');
    expect(useVotingStore.getState()).toMatchObject({
      phase: 'UNCONFIRMED',
      choices,
      cursor: entry.places.length,
    });
  });
  it('a lone tab edits normally and owns the lease', () => {
    const { result } = renderHook(() => useVoteLease());
    expect(result.current.role).toBe('EDITOR');
    expect(useVotingStore.getState().phase).toBe('SWIPE');
    expect(localStorage.getItem(voteLeaseKey(participantId, roundId))).toContain('"tabId"');
  });

  it('a tab that finds a live editor is read-only and cannot edit', () => {
    foreignLease();
    const { result } = renderHook(() => useVoteLease());
    expect(result.current.role).toBe('READ_ONLY');
    expect(useVotingStore.getState().phase).toBe('READ_ONLY');
    act(() => useVotingStore.getState().choose('place-1', 'LIKE'));
    expect(useVotingStore.getState().choices).toEqual({});
  });

  it('Take Over makes this tab the editor and continues from the latest saved draft', () => {
    foreignLease();
    const { result } = renderHook(() => useVoteLease());
    saveVoteDraft(savedDraft());

    act(() => result.current.takeOver());

    expect(result.current.role).toBe('EDITOR');
    const state = useVotingStore.getState();
    expect(state.phase).toBe('SWIPE');
    expect(state.choices).toEqual({ 'place-1': 'LIKE', 'place-2': 'PASS' });
    expect(state.cursor).toBe(2);
    expect(state.lastAction).toEqual({ placeId: 'place-2', undoable: true });
    expect(localStorage.getItem(voteLeaseKey(participantId, roundId))).not.toContain('other-tab');
  });

  it('Take Over without a draft simply starts editing', () => {
    foreignLease();
    const { result } = renderHook(() => useVoteLease());
    act(() => result.current.takeOver());
    expect(useVotingStore.getState().phase).toBe('SWIPE');
    expect(useVotingStore.getState().choices).toEqual({});
  });

  it('a SUBMITTED announced by another tab locks this one and clears the draft', async () => {
    renderHook(() => useVoteLease());
    saveVoteDraft(savedDraft());
    const other = new BroadcastChannel(channelName);

    act(() => other.postMessage({ type: 'SUBMITTED', tabId: 'other-tab' }));

    await waitFor(() => expect(useVotingStore.getState().phase).toBe('SUBMITTED'));
    expect(localStorage.getItem(voteDraftKey(participantId, roundId))).toBeNull();
    other.close();
  });

  it('submitting here announces SUBMITTED to the other tabs and frees the lease', async () => {
    const other = new BroadcastChannel(channelName);
    const heard: unknown[] = [];
    other.onmessage = (event) => heard.push(event.data);
    renderHook(() => useVoteLease());

    act(() => {
      const store = useVotingStore.getState();
      for (const p of entry.places) store.choose(p.placeId, 'PASS');
      store.confirm();
      store.submitting();
      store.accept(scope, acceptedBallot(entry));
    });

    await waitFor(() =>
      expect(heard).toContainEqual(expect.objectContaining({ type: 'SUBMITTED' })),
    );
    expect(localStorage.getItem(voteLeaseKey(participantId, roundId))).toBeNull();
    other.close();
  });

  it('unmounting releases the lease', () => {
    const { unmount } = renderHook(() => useVoteLease());
    expect(localStorage.getItem(voteLeaseKey(participantId, roundId))).not.toBeNull();
    unmount();
    expect(localStorage.getItem(voteLeaseKey(participantId, roundId))).toBeNull();
  });

  it('a draft saved by a stale restore is only applied when it matches the deck', () => {
    foreignLease();
    const { result } = renderHook(() => useVoteLease());
    saveVoteDraft({ ...savedDraft(), deckVersion: 7 });
    act(() => result.current.takeOver());
    expect(useVotingStore.getState().choices).toEqual({});
    expect(loadVoteDraft(entry)).toEqual({ status: 'NONE' });
  });

  it('does not start a lease while the page does not own the scope yet', () => {
    const { result } = renderHook(() => useVoteLease(false));
    expect(localStorage.getItem(voteLeaseKey(participantId, roundId))).toBeNull();
    expect(result.current.locked).toBe(false);
  });

  it('a tab that takes over with no saved draft starts from an empty vote, not stale state', async () => {
    const { result } = renderHook(() => useVoteLease());
    act(() => useVotingStore.getState().choose('place-1', 'LIKE'));
    expect(useVotingStore.getState().cursor).toBe(1);
    // Another tab takes over, then this tab takes it back; no draft was ever saved.
    act(() => {
      // The record changes first, then the other tab's storage event reaches this tab.
      localStorage.setItem(
        voteLeaseKey(participantId, roundId),
        JSON.stringify({ tabId: 'other-tab', expiresAt: Date.now() + 60_000 }),
      );
      window.dispatchEvent(
        new StorageEvent('storage', { key: voteLeaseKey(participantId, roundId) }),
      );
    });
    await waitFor(() => expect(result.current.role).toBe('READ_ONLY'));
    act(() => result.current.takeOver());
    await waitFor(() => expect(result.current.role).toBe('EDITOR'));
    expect(useVotingStore.getState()).toMatchObject({ cursor: 0, choices: {}, phase: 'SWIPE' });
  });
});
