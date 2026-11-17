import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import { getContextState } from '../api/context';
import { getLobby } from '../api/rooms';
import { createMockFixtures } from '../mocks/fixtures';
import { createContextStore } from '../stores/context';
import { criteriaFixture, deckFixture, stateFixture } from '../test/context-fixtures';
import { FakeLobbySocket } from '../test/lobby-socket';
import { watchContext } from './context-realtime';
import { getSession, saveSession } from './session';
import { connectLobby, type LobbySocket } from './socket';

vi.mock('../api/context', () => ({ getContextState: vi.fn() }));
vi.mock('../api/rooms', () => ({ getLobby: vi.fn() }));
vi.mock('./socket', () => ({ connectLobby: vi.fn() }));
const code = 'AB12CD';
const session = {
  participantId: stateFixture().me.participantId,
  participantToken: 'mock-token-AB12CD-1',
};
let socket: FakeLobbySocket;
const stops: (() => void)[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  saveSession(code, session);
  socket = new FakeLobbySocket();
  vi.mocked(connectLobby).mockReturnValue(socket as unknown as LobbySocket);
  const fixture = createMockFixtures()[0]!;
  vi.mocked(getLobby).mockResolvedValue({
    room: fixture.dto,
    participants: fixture.participants.map((p) => p.dto),
    lastEvent: { type: 'SNAPSHOT' },
  });
  vi.mocked(getContextState).mockResolvedValue(stateFixture());
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.useRealTimers();
});
function start(useMock = false, injected = false) {
  const store = createContextStore();
  const onTerminal = vi.fn();
  const onSessionEnded = vi.fn();
  const connection = watchContext({
    roomCode: code,
    session,
    store,
    useMock,
    onTerminal,
    onSessionEnded,
    ...(injected ? { socket: socket as unknown as LobbySocket } : {}),
  });
  stops.push(connection.stop);
  return { store, connection, onTerminal, onSessionEnded };
}

describe('context realtime/recovery owner', () => {
  it.each(['CRITERIA_SAVED', 'CRITERIA_SUBMITTED'] as const)(
    'coalesces other participants’ %s events without losing unsaved criteria',
    async (type) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      const { store } = start();
      await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
      const state = stateFixture();
      const otherId = '00000000-0000-4000-8000-000000000002';
      state.status!.participants.push({
        ...state.status!.participants[0]!,
        participantId: otherId,
        nickname: 'Other',
        role: 'GUEST',
      });
      state.status!.totalCount = 2;
      state.status!.pendingCount = 2;
      store.getState().editDraft({ ...criteriaFixture(), radiusKm: 10 });
      const calls = vi.mocked(getContextState).mock.calls.length;
      vi.mocked(getContextState).mockResolvedValue(state);
      for (let i = 0; i < 5; i++)
        socket.server('context:status-changed', {
          status: state.status,
          lastEvent: { type, participantId: otherId },
        });
      expect(store.getState().recovering).toBe(false);
      expect(getContextState).toHaveBeenCalledTimes(calls);
      await vi.advanceTimersByTimeAsync(250);
      expect(getContextState).toHaveBeenCalledTimes(calls + 1);
      expect(store.getState().localDraft?.radiusKm).toBe(10);
      expect(store.getState().state?.status?.totalCount).toBe(2);
    },
  );

  it.each([
    'own criteria',
    'unknown author',
    'membership removed',
    'phase changed',
    'host changed',
  ])(
    'keeps blocking recovery for %s instead of treating it as another participant’s edit',
    async (scenario) => {
      const { store } = start();
      await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
      const state = stateFixture();
      let type = 'CRITERIA_SUBMITTED';
      let participantId: string | undefined = '00000000-0000-4000-8000-000000000002';
      if (scenario === 'own criteria') participantId = session.participantId;
      if (scenario === 'unknown author') participantId = undefined;
      if (scenario === 'membership removed') state.status!.participants = [];
      if (scenario === 'phase changed')
        state.status!.round = { ...state.round!, phase: 'GENERATING' };
      if (scenario === 'host changed') type = 'HOST_CHANGED';
      vi.mocked(getContextState).mockImplementationOnce(() => new Promise(() => {}));
      socket.server('context:status-changed', {
        status: state.status,
        lastEvent: { type, participantId },
      });
      expect(store.getState().recovering).toBe(true);
    },
  );

  it('retries a transient background failure silently, keeping the current draft editable', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
    const lobby = await getLobby(code, session.participantToken);
    const calls = vi.mocked(getContextState).mock.calls.length;
    store.getState().editDraft({ ...criteriaFixture(), radiusKm: 10 });
    vi.mocked(getContextState).mockRejectedValueOnce(new ApiError('NETWORK_ERROR', 'private', 0));
    socket.server('lobby:state', lobby);
    await vi.advanceTimersByTimeAsync(250);
    expect(store.getState().error).toBeNull();
    expect(store.getState().recovering).toBe(false);
    expect(store.getState().localDraft?.radiusKm).toBe(10);
    await vi.advanceTimersByTimeAsync(999);
    expect(getContextState).toHaveBeenCalledTimes(calls + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(getContextState).toHaveBeenCalledTimes(calls + 2);
    expect(store.getState().error).toBeNull();
    expect(store.getState().localDraft?.radiusKm).toBe(10);
  });

  it('surfaces repeated background failures after bounded retries and stops retrying', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
    const lobby = await getLobby(code, session.participantToken);
    const calls = vi.mocked(getContextState).mock.calls.length;
    vi.mocked(getContextState).mockRejectedValue(new ApiError('NETWORK_ERROR', 'private', 0));
    socket.server('lobby:state', lobby);
    await vi.advanceTimersByTimeAsync(250 + 1000 + 2000);
    expect(getContextState).toHaveBeenCalledTimes(calls + 3);
    expect(store.getState().error).toBe('NETWORK_ERROR');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(getContextState).toHaveBeenCalledTimes(calls + 3);
  });

  it('handles a terminal background error immediately without hiding it behind retries', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { store, onTerminal } = start();
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
    const lobby = await getLobby(code, session.participantToken);
    const calls = vi.mocked(getContextState).mock.calls.length;
    vi.mocked(getContextState).mockRejectedValue(new ApiError('ROOM_EXPIRED', 'private', 410));
    socket.server('lobby:state', lobby);
    await vi.advanceTimersByTimeAsync(5000);
    expect(onTerminal).toHaveBeenCalledExactlyOnceWith('ROOM_EXPIRED');
    expect(store.getState().state).toBeNull();
    expect(getContextState).toHaveBeenCalledTimes(calls + 1);
  });

  it('coalesces presence bursts without locking edits or repeatedly aborting an active read', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
    const lobby = await getLobby(code, session.participantToken);
    const before = vi.mocked(getContextState).mock.calls.length;
    let resolve!: (state: ReturnType<typeof stateFixture>) => void;
    let signal: AbortSignal | undefined;
    vi.mocked(getContextState).mockImplementationOnce((_code, _token, incoming) => {
      signal = incoming;
      return new Promise((done) => {
        resolve = done;
      });
    });
    for (let i = 0; i < 5; i++) socket.server('lobby:state', lobby);
    expect(getContextState).toHaveBeenCalledTimes(before);
    expect(store.getState().recovering).toBe(false);
    await vi.advanceTimersByTimeAsync(250);
    expect(getContextState).toHaveBeenCalledTimes(before + 1);
    for (let i = 0; i < 5; i++) socket.server('lobby:state', lobby);
    await vi.advanceTimersByTimeAsync(1000);
    expect(getContextState).toHaveBeenCalledTimes(before + 1);
    expect(signal?.aborted).toBe(false);
    expect(store.getState().recovering).toBe(false);
    store.getState().editDraft({ ...criteriaFixture(), radiusKm: 10 });
    resolve(stateFixture());
    await vi.advanceTimersByTimeAsync(250);
    expect(getContextState).toHaveBeenCalledTimes(before + 2);
    expect(store.getState().localDraft?.radiusKm).toBe(10);
  });

  it('does not let presence updates interrupt a blocking reconnect recovery', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
    const lobby = await getLobby(code, session.participantToken);
    let resolve!: (state: ReturnType<typeof stateFixture>) => void;
    let signal: AbortSignal | undefined;
    vi.mocked(getContextState).mockImplementationOnce((_code, _token, incoming) => {
      signal = incoming;
      return new Promise((done) => {
        resolve = done;
      });
    });
    socket.server('disconnect');
    socket.server('connect');
    const calls = vi.mocked(getContextState).mock.calls.length;
    socket.server('lobby:state', lobby);
    await vi.advanceTimersByTimeAsync(500);
    expect(getContextState).toHaveBeenCalledTimes(calls);
    expect(signal?.aborted).toBe(false);
    expect(store.getState().recovering).toBe(true);
    resolve(stateFixture());
    await vi.advanceTimersByTimeAsync(250);
    expect(store.getState().recovering).toBe(false);
    expect(getContextState).toHaveBeenCalledTimes(calls + 1);
  });

  it('generation preempts a pending background read and ignores its stale editable state', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
    const lobby = await getLobby(code, session.participantToken);
    let resolve!: (state: ReturnType<typeof stateFixture>) => void;
    vi.mocked(getContextState).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    socket.server('lobby:state', lobby);
    await vi.advanceTimersByTimeAsync(250);
    const generating = stateFixture();
    generating.round!.phase = 'GENERATING';
    generating.status!.round = generating.round!;
    vi.mocked(getContextState).mockResolvedValue(generating);
    socket.server('deck:generating', { roundNo: 1 });
    expect(store.getState().recovering).toBe(true);
    expect(store.getState().state?.round?.phase).toBe('GENERATING');
    resolve(stateFixture());
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().state?.round?.phase).toBe('GENERATING');
    expect(store.getState().localDraft).toBeNull();
  });

  it('cleans queued presence reads on stop and ignores events from another room', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { store, connection } = start();
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
    const lobby = await getLobby(code, session.participantToken);
    const calls = vi.mocked(getContextState).mock.calls.length;
    socket.server('lobby:state', { ...lobby, room: { ...lobby.room, roomCode: 'OTHER1' } });
    await vi.advanceTimersByTimeAsync(500);
    expect(getContextState).toHaveBeenCalledTimes(calls);
    socket.server('lobby:state', lobby);
    connection.stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(getContextState).toHaveBeenCalledTimes(calls);
    expect(store.getState().state).toBeNull();
  });

  it.each(['COLLECTING', 'GENERATING', 'NO_MATCH', 'DECK_READY'] as const)(
    'expires locally during %s and clears private state without awaiting the expiry job',
    async (phase) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      const state = stateFixture();
      state.round!.phase = phase;
      state.status!.round = state.round!;
      if (phase === 'DECK_READY') state.deck = deckFixture();
      vi.mocked(getContextState).mockResolvedValue(state);
      const lobby = await getLobby(code, session.participantToken);
      vi.mocked(getLobby).mockResolvedValue({
        ...lobby,
        room: { ...lobby.room, expiresAt: new Date(Date.now() + 1000).toISOString() },
      });
      const { store, onTerminal } = start();
      await vi.waitFor(() => expect(store.getState().state).not.toBeNull());
      await vi.advanceTimersByTimeAsync(1001);
      expect(onTerminal).toHaveBeenCalledExactlyOnceWith('ROOM_EXPIRED');
      expect(store.getState().state).toBeNull();
      expect(store.getState().localDraft).toBeNull();
    },
  );
  it.each(['ROOM_CLOSED', 'ROOM_EXPIRED'] as const)(
    'never restores a late recovery result after %s',
    async (errorCode) => {
      const { store, connection } = start();
      await connection.refresh();
      let resolve!: (state: ReturnType<typeof stateFixture>) => void;
      vi.mocked(getContextState).mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolve = r;
          }),
      );
      const pending = connection.refresh();
      socket.server(errorCode === 'ROOM_CLOSED' ? 'room:closed' : 'room:expired', {
        roomCode: code,
      });
      resolve(stateFixture({ deck: deckFixture() }));
      await pending;
      expect(store.getState().error).toBe(errorCode);
      expect(store.getState().state).toBeNull();
    },
  );
  it('restores a finalized deck on reconnect without creating or resubmitting criteria', async () => {
    const { store, connection } = start();
    await connection.refresh();
    const ready = stateFixture();
    ready.round!.phase = 'DECK_READY';
    ready.status!.round = ready.round!;
    ready.deck = deckFixture();
    ready.myCriteria = criteriaFixture({ status: 'SUBMITTED', version: 8 });
    vi.mocked(getContextState).mockResolvedValue(ready);
    socket.server('disconnect');
    socket.server('connect');
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
    expect(store.getState().state?.deck).toEqual(ready.deck);
    expect(store.getState().state?.myCriteria?.version).toBe(8);
    expect(store.getState().localDraft).toBeNull();
    expect(socket.emit).not.toHaveBeenCalled();
  });
  it('locks the current form immediately on generating while recovery is pending', async () => {
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
    store.getState().editDraft({ ...criteriaFixture(), radiusKm: 5 });
    let resolve!: (state: ReturnType<typeof stateFixture>) => void;
    vi.mocked(getContextState).mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    socket.server('deck:generating', { roundNo: 1 });
    expect(store.getState().state?.round?.phase).toBe('GENERATING');
    expect(store.getState().state?.status?.canGenerate).toBe(false);
    expect(store.getState().localDraft).toBeNull();
    expect(store.getState().recovering).toBe(true);
    const generating = stateFixture();
    generating.round!.phase = 'GENERATING';
    generating.status!.round = generating.round!;
    resolve(generating);
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
  });
  it('retains HTTP generation failure feedback through recovery and clears it on the next attempt', async () => {
    const { store, connection } = start();
    await connection.refresh();
    connection.reportError('GENERATION_FAILED');
    await connection.refresh();
    expect(store.getState().error).toBe('GENERATION_FAILED');
    const generating = stateFixture();
    generating.round!.phase = 'GENERATING';
    generating.status!.round = generating.round!;
    vi.mocked(getContextState).mockResolvedValue(generating);
    socket.server('deck:generating', { roundNo: 1 });
    expect(store.getState().error).toBeNull();
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
    expect(store.getState().error).toBeNull();
  });
  it('keeps recovery pending until the latest state is available after reconnect', async () => {
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
    let resolve!: (value: ReturnType<typeof stateFixture>) => void;
    vi.mocked(getContextState).mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    socket.server('disconnect');
    socket.server('connect');
    expect(store.getState().reconnecting).toBe(false);
    expect(store.getState().recovering).toBe(true);
    resolve(stateFixture());
    await vi.waitFor(() => expect(store.getState().recovering).toBe(false));
  });
  it('clears private data immediately on current-round cancellation even if recovery fails', async () => {
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().state).not.toBeNull());
    store.getState().editDraft(criteriaFixture());
    vi.mocked(getContextState).mockRejectedValue(new Error('Network unavailable'));
    socket.server('context:cancelled', { roundNo: 1 });
    expect(store.getState().state?.round).toBeNull();
    expect(store.getState().localDraft).toBeNull();
    expect(store.getState().state?.myCriteria).toBeNull();
    await vi.waitFor(() => expect(store.getState().error).toBe('INTERNAL_ERROR'));
  });
  it('registers listeners before connecting and recovers on reconnect', async () => {
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().state).not.toBeNull());
    expect(socket.listeners.get('context:started')?.size).toBe(1);
    socket.server('disconnect');
    expect(store.getState().reconnecting).toBe(true);
    socket.server('connect');
    await vi.waitFor(() => expect(getContextState).toHaveBeenCalledTimes(2));
    expect(store.getState().reconnecting).toBe(false);
  });
  it('ignores an old REST result arriving after a new round event', async () => {
    let resolve!: (state: ReturnType<typeof stateFixture>) => void;
    vi.mocked(getContextState).mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const { store } = start();
    const next = stateFixture();
    next.round!.roundNo = 2;
    next.status!.round = next.round!;
    vi.mocked(getContextState).mockResolvedValue(next);
    socket.server('context:started', { status: next.status });
    await vi.waitFor(() => expect(store.getState().state?.round?.roundNo).toBe(2));
    resolve(stateFixture());
    await Promise.resolve();
    expect(store.getState().state?.round?.roundNo).toBe(2);
    const calls = vi.mocked(getContextState).mock.calls.length;
    socket.server('context:cancelled', { roundNo: 1 });
    expect(getContextState).toHaveBeenCalledTimes(calls);
  });
  it('recovers own criteria rather than assigning an unscoped event to the active round', async () => {
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().state).not.toBeNull());
    store.getState().editDraft({ ...criteriaFixture(), radiusKm: 5 });
    vi.mocked(getContextState).mockResolvedValue(
      stateFixture({ myCriteria: criteriaFixture({ version: 2, radiusKm: 10 }) }),
    );
    socket.server('criteria:updated', { criteria: criteriaFixture({ version: 99, radiusKm: 15 }) });
    await vi.waitFor(() => expect(store.getState().state?.myCriteria?.version).toBe(2));
    expect(store.getState().localDraft?.radiusKm).toBe(5);
    expect(store.getState().conflict?.version).toBe(2);
  });
  it('preserves generation failure feedback after recovering COLLECTING', async () => {
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().state).not.toBeNull());
    socket.server('deck:failed', {
      roundNo: 1,
      error: { code: 'GENERATION_FAILED', message: 'SQL secret' },
    });
    await vi.waitFor(() => expect(getContextState).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(store.getState().error).toBe('GENERATION_FAILED'));
    expect(JSON.stringify(store.getState())).not.toContain('SQL secret');
  });
  it('keeps CATALOG_UNAVAILABLE (empty place catalog) after recovering COLLECTING', async () => {
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().state).not.toBeNull());
    socket.server('deck:failed', {
      roundNo: 1,
      error: { code: 'CATALOG_UNAVAILABLE', message: 'no data' },
    });
    await vi.waitFor(() => expect(getContextState).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(store.getState().error).toBe('CATALOG_UNAVAILABLE'));
  });
  it('does not carry generation failure feedback into a new round', async () => {
    const { store, connection } = start();
    await connection.refresh();
    socket.server('deck:failed', {
      roundNo: 1,
      error: { code: 'GENERATION_FAILED', message: 'Could not generate.' },
    });
    await connection.refresh();
    expect(store.getState().error).toBe('GENERATION_FAILED');

    const next = stateFixture();
    next.round!.roundNo = 2;
    next.status!.round = next.round!;
    vi.mocked(getContextState).mockResolvedValue(next);
    socket.server('context:started', { status: next.status });
    await connection.refresh();
    expect(store.getState().state?.round?.roundNo).toBe(2);
    expect(store.getState().error).toBeNull();
  });
  it.each([{ roundNo: 1 }, { roundNo: 'invalid' }])(
    'keeps current failure feedback after an unrelated generating event %j',
    async (payload) => {
      const next = stateFixture();
      next.round!.roundNo = 2;
      next.status!.round = next.round!;
      vi.mocked(getContextState).mockResolvedValue(next);
      const { store, connection } = start();
      await connection.refresh();
      socket.server('deck:failed', {
        roundNo: 2,
        error: { code: 'GENERATION_FAILED', message: 'Could not generate.' },
      });
      await connection.refresh();
      expect(store.getState().error).toBe('GENERATION_FAILED');

      socket.server('deck:generating', payload);
      await connection.refresh();
      expect(store.getState().error).toBe('GENERATION_FAILED');
    },
  );
  it('ignores other-room terminal events and clears private state on a matching closure', async () => {
    const { store, onTerminal } = start();
    await vi.waitFor(() => expect(store.getState().state).not.toBeNull());
    socket.server('room:closed', { roomCode: 'OTHER1' });
    expect(onTerminal).not.toHaveBeenCalled();
    socket.server('room:closed', { roomCode: code });
    expect(onTerminal).toHaveBeenCalledWith('ROOM_CLOSED');
    expect(store.getState().state).toBeNull();
    socket.server('room:expired', { roomCode: code });
    expect(onTerminal).toHaveBeenCalledTimes(1);
  });
  it('handles Leave even if another tab cleared storage before the socket event', () => {
    const { store, onSessionEnded } = start();
    localStorage.clear();
    socket.server('session:ended', { reason: 'LEFT' });
    expect(onSessionEnded).toHaveBeenCalledOnce();
    expect(store.getState().state).toBeNull();
  });
  it('preserves replacement credentials when an old connection ends', () => {
    const { onTerminal } = start();
    const replacement = { ...session, participantToken: 'replacement-token' };
    saveSession(code, replacement);
    socket.server('session:ended', { reason: 'LEFT' });
    expect(onTerminal).toHaveBeenCalledWith('INVALID_SESSION');
    expect(getSession(code)).toEqual(replacement);
  });
  it('validates events and removes listeners without disconnecting an injected socket', async () => {
    const { store, connection } = start(false, true);
    await vi.waitFor(() => expect(store.getState().state).not.toBeNull());
    socket.server('deck:ready', { deck: 'invalid' });
    expect(store.getState().error).toBe('INVALID_RESPONSE');
    connection.stop();
    expect(socket.disconnect).not.toHaveBeenCalled();
    expect([...socket.listeners.values()].every((set) => set.size === 0)).toBe(true);
  });
  it('uses mock invalidations without opening a real socket', async () => {
    const { store } = start(true);
    await vi.waitFor(() => expect(store.getState().state).not.toBeNull());
    expect(connectLobby).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('swipeat:mock:context-changed'));
    await vi.waitFor(() => expect(getContextState).toHaveBeenCalledTimes(2));
  });
  it('aborts the sibling request when recovery fails', async () => {
    let signal: AbortSignal | undefined;
    vi.mocked(getLobby).mockImplementation((_code, _token, incoming) => {
      signal = incoming;
      return new Promise(() => {});
    });
    vi.mocked(getContextState).mockRejectedValue(new Error('Technical detail'));
    const { store } = start();
    await vi.waitFor(() => expect(store.getState().error).toBe('INTERNAL_ERROR'));
    expect(signal?.aborted).toBe(true);
  });

  it('shows local expiry and preserves an earlier closed-room reason', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const lobby = await getLobby(code, session.participantToken);
    vi.mocked(getLobby).mockResolvedValue({
      ...lobby,
      room: { ...lobby.room, expiresAt: new Date(Date.now() + 1000).toISOString() },
    });
    const { store, onTerminal } = start();
    await vi.waitFor(() => expect(store.getState().state).not.toBeNull());
    socket.server('room:closed', { roomCode: code });
    await vi.advanceTimersByTimeAsync(1500);
    expect(onTerminal).toHaveBeenCalledExactlyOnceWith('ROOM_CLOSED');
    expect(store.getState().error).toBe('ROOM_CLOSED');
  });

  it('expires locally without waiting for the server job', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const lobby = await getLobby(code, session.participantToken);
    vi.mocked(getLobby).mockResolvedValue({
      ...lobby,
      room: { ...lobby.room, expiresAt: new Date(Date.now() + 1000).toISOString() },
    });
    const { onTerminal } = start();
    await vi.advanceTimersByTimeAsync(1500);
    expect(onTerminal).toHaveBeenCalledWith('ROOM_EXPIRED');
  });

  it('turns a timed-out recovery into a safe retryable error', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.mocked(getContextState).mockImplementation(
      (_code, _token, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        }),
    );
    const { store, onTerminal } = start();
    await vi.advanceTimersByTimeAsync(10_001);
    expect(store.getState().error).toBe('NETWORK_ERROR');
    expect(onTerminal).not.toHaveBeenCalled();
  });
});
