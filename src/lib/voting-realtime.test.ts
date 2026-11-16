import { waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env';
import { server } from '../mocks/server';
import { mockRoomStore } from '../mocks/room-store';
import { createVotingStore } from '../stores/voting';
import { acceptedBallot, votingEntry, votingStatus } from '../test/voting-fixtures';
import { FakeLobbySocket } from '../test/lobby-socket';
import type { LobbySocket } from './socket';
import { clearSession, saveSession } from './session';
import { voteDraftKey } from './vote-draft';
import { watchVoting } from './voting-realtime';

const session = {
  participantId: votingEntry().me.participantId,
  participantToken: 'mock-token-FIVE00-1',
};
const api = `${env.apiUrl}/api/v1/rooms/FIVE00/voting`;
const observers: ReturnType<typeof watchVoting>[] = [];
let socket: FakeLobbySocket;
beforeEach(() => {
  localStorage.clear();
  mockRoomStore.reset();
  saveSession('FIVE00', session);
  socket = new FakeLobbySocket();
  socket.connected = true;
  server.use(
    http.get(api, () => HttpResponse.json(votingEntry())),
    http.get(`${api}/status`, () => HttpResponse.json(votingStatus())),
  );
});
afterEach(() => {
  for (const observer of observers) observer.stop();
  observers.length = 0;
});
async function open() {
  const store = createVotingStore();
  const observer = watchVoting({
    roomCode: 'FIVE00',
    session,
    store,
    useMock: false,
    socket: socket as unknown as LobbySocket,
  });
  observers.push(observer);
  await waitFor(() => expect(store.getState().phase).toBe('SWIPE'));
  await waitFor(() => expect(store.getState().recovering).toBe(false));
  return { store, observer };
}
describe('T03 voting realtime lifecycle', () => {
  it('does not let an obsolete observer cleanup erase a replacement session draft', async () => {
    const { store, observer } = await open();
    const replacement = { ...observer.scope };
    store.getState().activate(replacement);
    store.getState().recover(replacement, votingEntry());
    saveSession('FIVE00', { ...session, participantToken: 'replacement-token' });
    const key = voteDraftKey(session.participantId, votingEntry().roundId);
    localStorage.setItem(key, 'replacement-private-draft');
    observer.stop();
    expect(localStorage.getItem(key)).toBe('replacement-private-draft');
    expect(store.getState().scope).toBe(replacement);
  });
  it('clears the draft when an explicit Leave clears the session before unmount', async () => {
    const { store, observer } = await open();
    store.getState().choose('place-1', 'LIKE');
    const key = voteDraftKey(session.participantId, votingEntry().roundId);
    expect(localStorage.getItem(key)).not.toBeNull();
    clearSession('FIVE00');
    observer.stop();
    expect(localStorage.getItem(key)).toBeNull();
  });
  it.each([403, 410])('clears persisted choices on an HTTP %i voting rejection', async (status) => {
    const { store, observer } = await open();
    store.getState().choose('place-1', 'LIKE');
    const key = voteDraftKey(session.participantId, votingEntry().roundId);
    server.use(
      http.get(api, () =>
        HttpResponse.json({ error: { code: 'HTTP_ERROR', message: 'private' } }, { status }),
      ),
    );
    await observer.refresh();
    expect(localStorage.getItem(key)).toBeNull();
    expect(store.getState().phase).toBe('ERROR');
  });
  it.each(['DECK_INVALID', 'ROUND_NOT_READY', 'DECK_MISMATCH'])(
    'blocks an active deck after a definitive background %s response',
    async (code) => {
      const { store, observer } = await open();
      store.getState().choose('place-1', 'LIKE');
      server.use(
        http.get(api, () =>
          HttpResponse.json({ error: { code, message: 'private SQL' } }, { status: 409 }),
        ),
      );
      await observer.refresh();
      expect(store.getState().phase).toBe('ERROR');
      expect(store.getState().error).toBe(code);
      store.getState().choose('place-2', 'PASS');
      expect(store.getState().choices).toEqual({ 'place-1': 'LIKE' });
    },
  );
  it('passes a custom 503 to the non-blocking background failure path', async () => {
    const { store, observer } = await open();
    server.use(
      http.get(api, () =>
        HttpResponse.json(
          { error: { code: 'HTTP_ERROR', message: 'private SQL' } },
          { status: 503 },
        ),
      ),
    );
    await observer.refresh();
    expect(store.getState().phase).toBe('SWIPE');
    expect(store.getState().error).toBe('HTTP_ERROR');
  });
  it('preserves a submitting vote on a failed refresh and recovers later acceptance', async () => {
    const { store, observer } = await open();
    for (const p of store.getState().entry!.places) store.getState().choose(p.placeId, 'PASS');
    store.getState().confirm();
    store.getState().submitting();
    server.use(http.get(api, () => HttpResponse.error(), { once: true }));
    await observer.refresh();
    expect(store.getState().phase).toBe('SUBMITTING');
    expect(Object.keys(store.getState().choices)).toHaveLength(12);
    expect(store.getState().error).toBe('NETWORK_ERROR');
    const entry = votingEntry();
    entry.myStatus = 'SUBMITTED';
    entry.roster[0]!.status = 'SUBMITTED';
    server.use(
      http.get(api, () => HttpResponse.json(entry)),
      http.get(`${api}/status`, () => HttpResponse.json(votingStatus(entry))),
    );
    await observer.refresh();
    expect(store.getState().phase).toBe('SUBMITTED');
    expect(store.getState().choices).toEqual({});
  });
  it('keeps a newer socket removal when stale reconnect reads finish later', async () => {
    const { store, observer } = await open();
    const stale = votingEntry();
    stale.roster.push({
      ...stale.roster[0]!,
      participantId: '00000000-0000-4000-8000-000000000102',
      displayName: 'Departed',
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(api, async () => {
        await gate;
        return HttpResponse.json(stale);
      }),
      http.get(`${api}/status`, () => HttpResponse.json(votingStatus(stale))),
    );
    const pending = observer.refresh();
    socket.server('vote:status-changed', {
      ...votingStatus(),
      updatedAt: '2026-11-11T00:01:00.000Z',
    });
    release();
    await pending;
    expect(store.getState().roster.map((p) => p.displayName)).toEqual(['Thy']);
    expect(store.getState().updatedAt).toBe('2026-11-11T00:01:00.000Z');
  });
  it('skips a fresh visibility refresh but refreshes after the idle threshold', async () => {
    await open();
    const reads = vi.fn();
    server.use(
      http.get(api, () => {
        reads();
        return HttpResponse.json(votingEntry());
      }),
    );
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(reads).not.toHaveBeenCalled();
      clock.mockReturnValue(now + 31_000);
      document.dispatchEvent(new Event('visibilitychange'));
      await waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
    } finally {
      clock.mockRestore();
      visibility.mockRestore();
    }
  });
  it('ignores malformed or unrelated room-terminal events without crashing', async () => {
    const { store } = await open();
    socket.server('room:closed', null);
    socket.server('room:expired', {});
    socket.server('room:closed', { roomCode: 'OTHER0' });
    expect(store.getState().phase).toBe('SWIPE');
  });
  it('locks all edits when own accepted status arrives and ignores delayed pending', async () => {
    const { store } = await open();
    store.getState().choose('place-1', 'LIKE');
    const snapshot = votingStatus();
    socket.server('vote:status-changed', {
      ...snapshot,
      roster: snapshot.roster.map((p) => ({ ...p, status: 'SUBMITTED' })),
    });
    expect(store.getState().phase).toBe('SUBMITTED');
    expect(store.getState().choices).toEqual({});
    socket.server('vote:status-changed', snapshot);
    expect(store.getState().phase).toBe('SUBMITTED');
  });
  it('rejects malformed/stale-round socket events without exposing raw content', async () => {
    const { store } = await open();
    socket.server('vote:status-changed', {
      ...votingStatus(),
      roundId: '44444444-4444-4444-8444-444444444444',
      roster: [],
    });
    expect(store.getState().roster).toHaveLength(1);
    socket.server('vote:status-changed', { secret: 'SQL' });
    expect(store.getState().error).toBe('INVALID_RESPONSE');
  });
  it.each(['ROOM_CLOSED', 'ROOM_EXPIRED'] as const)(
    'immediately clears private data on %s and never revives after connect',
    async (code) => {
      const { store } = await open();
      store.getState().choose('place-1', 'LIKE');
      socket.server(code === 'ROOM_CLOSED' ? 'room:closed' : 'room:expired', {
        roomCode: 'FIVE00',
      });
      expect(store.getState().phase).toBe('TERMINATED');
      expect(store.getState().entry).toBeNull();
      socket.server('connect');
      await Promise.resolve();
      expect(store.getState().phase).toBe('TERMINATED');
    },
  );
  it('ignores another round termination and honors current-round termination', async () => {
    const { store } = await open();
    socket.server('voting:terminated', {
      roundId: '44444444-4444-4444-8444-444444444444',
      reason: 'ELIGIBILITY_LOST',
    });
    expect(store.getState().phase).toBe('SWIPE');
    socket.server('voting:terminated', {
      roundId: votingEntry().roundId,
      reason: 'ELIGIBILITY_LOST',
    });
    expect(store.getState().termination).toBe('ELIGIBILITY_LOST');
  });
  it('reports every current-round termination and keeps a Submitted voter on ROUND_ADVANCED', async () => {
    const onTerminated = vi.fn();
    const store = createVotingStore();
    observers.push(
      watchVoting({
        roomCode: 'FIVE00',
        session,
        store,
        useMock: false,
        socket: socket as unknown as LobbySocket,
        onTerminated,
      }),
    );
    await waitFor(() => expect(store.getState().phase).toBe('SWIPE'));
    await waitFor(() => expect(store.getState().recovering).toBe(false));

    // Not submitted: the round advancing ends the vote.
    socket.server('voting:terminated', {
      roundId: votingEntry().roundId,
      reason: 'ROUND_ADVANCED',
    });
    expect(store.getState().phase).toBe('TERMINATED');
    expect(onTerminated).toHaveBeenCalledWith('ROUND_ADVANCED');

    // Submitted: an accepted ballot stays accepted (BR-18), so the Submitted view is kept.
    const submitted = createVotingStore();
    observers.push(
      watchVoting({
        roomCode: 'FIVE00',
        session,
        store: submitted,
        useMock: false,
        socket: socket as unknown as LobbySocket,
        onTerminated,
      }),
    );
    await waitFor(() => expect(submitted.getState().phase).toBe('SWIPE'));
    await waitFor(() => expect(submitted.getState().recovering).toBe(false));
    submitted.getState().accept(submitted.getState().scope!);
    onTerminated.mockClear();
    socket.server('voting:terminated', {
      roundId: votingEntry().roundId,
      reason: 'ROUND_ADVANCED',
    });
    expect(submitted.getState().phase).toBe('SUBMITTED');
    expect(onTerminated).toHaveBeenCalledWith('ROUND_ADVANCED');
  });
  it('treats any 401 as a terminated session', async () => {
    const { store, observer } = await open();
    server.use(
      http.get(api, () =>
        HttpResponse.json({ error: { code: 'UNAUTHORIZED', message: 'x' } }, { status: 401 }),
      ),
    );
    await observer.refresh();
    expect(store.getState().phase).toBe('TERMINATED');
    expect(store.getState().termination).toBe('INVALID_SESSION');
  });
  it('recovers authoritative acceptance on reconnect without submitting any ballot', async () => {
    const { store } = await open();
    store.getState().choose('place-1', 'LIKE');
    socket.server('disconnect');
    expect(store.getState().reconnecting).toBe(true);
    const entry = votingEntry();
    entry.myStatus = 'SUBMITTED';
    entry.roster[0]!.status = 'SUBMITTED';
    server.use(
      http.get(api, () => HttpResponse.json(entry)),
      http.get(`${api}/status`, () => HttpResponse.json(votingStatus(entry))),
    );
    socket.server('connect');
    await waitFor(() => expect(store.getState().phase).toBe('SUBMITTED'));
    expect(store.getState().choices).toEqual({});
  });
  it('ignores old reads after stop and cleans only its own listeners', async () => {
    const { store, observer } = await open();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(api, async () => {
        await gate;
        return HttpResponse.json(votingEntry());
      }),
    );
    const pending = observer.refresh();
    observer.stop();
    release();
    await pending;
    expect(store.getState().scope).toBeNull();
    expect(socket.disconnect).not.toHaveBeenCalled();
    expect([...socket.listeners.values()].every((s) => s.size === 0)).toBe(true);
  });
  it('clears scoped data on a session change in another tab', async () => {
    const { store } = await open();
    saveSession('FIVE00', { ...session, participantToken: 'different-token' });
    window.dispatchEvent(new StorageEvent('storage', { key: 'swipeat:session:FIVE00' }));
    expect(store.getState().phase).toBe('TERMINATED');
    expect(store.getState().entry).toBeNull();
  });
  it('does not downgrade own accepted ballot during status refresh', async () => {
    const { store, observer } = await open();
    store.getState().accept(observer.scope, acceptedBallot());
    await observer.refresh();
    expect(store.getState().phase).toBe('SUBMITTED');
  });
});
