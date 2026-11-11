import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as rooms from '../api/rooms';
import { ApiError } from '../api/client';
import type { LobbyStateDto } from '../api/types';
import { mockRoomStore } from '../mocks/room-store';
import { FakeLobbySocket } from '../test/lobby-socket';
import { clearSession, saveSession } from './session';
import { watchLobby } from './lobby-realtime';
import * as socketModule from './socket';
import type { LobbySocket } from './socket';

vi.mock('./socket', () => ({ connectLobby: vi.fn() }));
const session = {
  participantId: '00000000-0000-4000-8000-000000000101',
  participantToken: 'mock-token-FIVE00-1',
};
let socket: FakeLobbySocket;
let state: LobbyStateDto;
let stop: (() => void) | undefined;
const onState = vi.fn();
const onError = vi.fn();
const onSessionEnded = vi.fn();
const onReconnecting = vi.fn();
const onNotice = vi.fn();
const onContextStarted = vi.fn();
const onContextCancelled = vi.fn();
const onSync = vi.fn();
beforeEach(async () => {
  localStorage.clear();
  mockRoomStore.reset();
  vi.clearAllMocks();
  saveSession('FIVE00', session);
  state = await rooms.getLobby('FIVE00', session.participantToken);
  socket = new FakeLobbySocket();
  vi.mocked(socketModule.connectLobby).mockReturnValue(socket as unknown as LobbySocket);
});
afterEach(() => {
  stop?.();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
function start() {
  stop = watchLobby({
    roomCode: 'FIVE00',
    session,
    onState,
    onError,
    onSessionEnded,
    onReconnecting,
    onNotice,
    onContextStarted,
    onContextCancelled,
    onSync,
  });
  return stop;
}
function update(type: LobbyStateDto['lastEvent']['type'] = 'PARTICIPANT_JOINED'): LobbyStateDto {
  return {
    ...state,
    lastEvent: { type, participantId: state.participants[1]!.participantId, nickname: 'An' },
  };
}

describe('Lobby realtime lifecycle', () => {
  it('registers listeners, resyncs on connect and removes listeners/disconnects on cleanup', () => {
    const cleanup = start();
    expect(socket.listeners.get('lobby:state')?.size).toBe(1);
    expect(socket.connect).toHaveBeenCalledTimes(1);
    socket.server('connect');
    expect(socket.emit).toHaveBeenCalledWith('lobby:sync', {}, expect.any(Function));
    expect(onReconnecting).toHaveBeenLastCalledWith(false);
    socket.ack(state);
    expect(onState).toHaveBeenLastCalledWith(state);
    expect(onNotice).not.toHaveBeenCalled();
    cleanup();
    socket.server('lobby:state', update());
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
    expect([...socket.listeners.values()].every((set) => set.size === 0)).toBe(true);
  });
  it('replaces full snapshots, deduplicates toasts, and ignores a late initial snapshot', () => {
    start();
    socket.server('connect');
    const latest = update();
    socket.server('lobby:state', latest);
    socket.server('lobby:state', latest);
    socket.server('lobby:state', state);
    socket.ack(state);
    expect(onState).toHaveBeenCalledTimes(2);
    expect(onState).toHaveBeenLastCalledWith(latest);
    expect(onNotice).toHaveBeenCalledTimes(1);
    expect(onNotice).toHaveBeenLastCalledWith({ message: 'An joined.' });
  });
  it.each([
    ['PARTICIPANT_LEFT', 'An left.'],
    ['PARTICIPANT_DISCONNECTED', 'An is reconnecting.'],
    ['PARTICIPANT_RECONNECTED', 'An reconnected.'],
    ['PARTICIPANT_TIMED_OUT', 'An left after losing connection.'],
  ] as const)('maps %s to a readable toast', (type, message) => {
    start();
    socket.server('lobby:state', update(type));
    expect(onNotice).toHaveBeenLastCalledWith({ message });
  });
  it('gets the new Host nickname from the new participant list', () => {
    start();
    const next = update('HOST_CHANGED');
    next.lastEvent.newHostParticipantId = next.participants[2]!.participantId;
    socket.server('lobby:state', next);
    expect(onNotice).toHaveBeenLastCalledWith({ message: 'Bảo is now the host.' });
  });
  it('ignores events from a different room and rejects malformed snapshots safely', () => {
    start();
    socket.server('lobby:state', { ...state, room: { ...state.room, roomCode: 'AB12CD' } });
    socket.server('room:closed', { roomCode: 'AB12CD' });
    socket.server('lobby:state', { sql: 'private' });
    expect(onState).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(onNotice).toHaveBeenLastCalledWith({ code: 'INVALID_RESPONSE' });
  });
  it.each(['INVALID_SESSION', 'ROOM_CLOSED', 'ROOM_EXPIRED'])(
    'stops on connect_error %s',
    (code) => {
      start();
      socket.server('connect_error', { data: { error: { code, message: 'SQL private' } } });
      expect(onError).toHaveBeenLastCalledWith(code);
      expect(socket.disconnect).toHaveBeenCalledTimes(1);
      expect(onNotice).not.toHaveBeenCalled();
    },
  );
  it('keeps Socket.IO automatic retries for transport errors without exposing their text', () => {
    start();
    socket.server('connect_error', new Error('private transport details'));
    expect(onError).not.toHaveBeenCalled();
    expect(onNotice).not.toHaveBeenCalled();
    expect(onReconnecting).toHaveBeenLastCalledWith(true);
  });
  it('retries a nonterminal middleware rejection and cancels that retry on cleanup', () => {
    vi.useFakeTimers();
    socket.active = false;
    start();
    socket.server('connect_error', {
      data: { error: { code: 'INTERNAL_ERROR', message: 'private' } },
    });
    vi.advanceTimersByTime(2_000);
    expect(socket.connect).toHaveBeenCalledTimes(2);
    socket.server('connect_error', {
      data: { error: { code: 'INTERNAL_ERROR', message: 'private' } },
    });
    stop!();
    vi.advanceTimersByTime(2_000);
    expect(socket.connect).toHaveBeenCalledTimes(2);
  });
  it('resyncs after reconnect and ignores an acknowledgement from the previous connection', () => {
    start();
    socket.server('connect');
    socket.server('disconnect');
    socket.server('connect');
    socket.ack(update(), 0);
    expect(onState).not.toHaveBeenCalled();
    socket.ack(state, 1);
    expect(onState).toHaveBeenLastCalledWith(state);
    expect(onReconnecting.mock.calls.map((call) => call[0])).toEqual([false, true, false]);
  });
  it('falls back to REST for an error ack, preserving state until a valid response arrives', async () => {
    const get = vi.spyOn(rooms, 'getLobby').mockResolvedValue(state);
    start();
    socket.server('connect');
    socket.ack({ error: { code: 'INTERNAL_ERROR', message: 'SQL private' } });
    expect(onState).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(onState).toHaveBeenCalledWith(state));
    expect(get).toHaveBeenCalledTimes(1);
    // The fallback recovered, so the failed sync is not shown to the user.
    expect(onNotice).not.toHaveBeenCalled();
  });
  it('shows one notice with the sync failure when the Lobby REST endpoint is missing', async () => {
    vi.spyOn(rooms, 'getLobby').mockRejectedValue(new ApiError('NOT_FOUND', 'private', 404));
    start();
    socket.server('connect');
    socket.ack(undefined, 0, new Error('timeout'));
    await vi.waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    expect(onNotice).toHaveBeenLastCalledWith({ code: 'NETWORK_ERROR' });
    expect(onError).not.toHaveBeenCalled();
  });
  it('ends immediately for a terminal error ack without calling REST', () => {
    const get = vi.spyOn(rooms, 'getLobby');
    start();
    socket.server('connect');
    socket.ack({ error: { code: 'ROOM_CLOSED', message: 'private' } });
    expect(onError).toHaveBeenCalledWith('ROOM_CLOSED');
    expect(get).not.toHaveBeenCalled();
  });
  it('does not show the reconnecting banner before the first connection', () => {
    start();
    expect(onReconnecting).not.toHaveBeenCalled();
  });
  it('ignores a late REST fallback when a newer broadcast already arrived', async () => {
    let resolve!: (state: LobbyStateDto) => void;
    vi.spyOn(rooms, 'getLobby').mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    start();
    socket.server('connect');
    socket.ack(undefined, 0, new Error('timeout'));
    const latest = update();
    socket.server('lobby:state', latest);
    resolve(state);
    await Promise.resolve();
    await Promise.resolve();
    expect(onState).toHaveBeenCalledTimes(1);
    expect(onState).toHaveBeenLastCalledWith(latest);
  });
  it('handles an invalid session from REST fallback instead of replacing the store with an error', async () => {
    vi.spyOn(rooms, 'getLobby').mockRejectedValue(new ApiError('INVALID_SESSION', 'private', 401));
    start();
    socket.server('connect');
    socket.ack({ error: { code: 'INTERNAL_ERROR', message: 'private' } });
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('INVALID_SESSION'));
    expect(onState).not.toHaveBeenCalled();
  });
  it.each(['room:closed', 'room:expired'] as const)(
    'stops on %s and ignores subsequent snapshots',
    (event) => {
      start();
      socket.server(event, { roomCode: 'FIVE00' });
      socket.server('lobby:state', state);
      expect(onError).toHaveBeenCalledWith(
        event === 'room:closed' ? 'ROOM_CLOSED' : 'ROOM_EXPIRED',
      );
      expect(onState).not.toHaveBeenCalled();
    },
  );
  it('ends all work for session:ended and ignores invalid event shapes', () => {
    start();
    socket.server('session:ended', { reason: 'OTHER' });
    expect(onSessionEnded).not.toHaveBeenCalled();
    socket.server('session:ended', { reason: 'LEFT' });
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    socket.server('lobby:state', state);
    expect(onState).not.toHaveBeenCalled();
  });
  it('does not update a page using an old session after another tab replaced storage', () => {
    start();
    saveSession('FIVE00', { ...session, participantToken: 'replacement-token' });
    socket.server('lobby:state', state);
    expect(onError).toHaveBeenCalledWith('INVALID_SESSION');
    expect(onState).not.toHaveBeenCalled();
  });
  it('still goes Home for LEFT when another tab already cleared the session', () => {
    start();
    clearSession('FIVE00');
    socket.server('session:ended', { reason: 'LEFT' });
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });
  it.each(['disconnect', 'lobby:state'])(
    'goes Home when %s arrives before the storage event for another tab leaving',
    (event) => {
      start();
      clearSession('FIVE00');
      socket.server(event, state);
      socket.server('session:ended', { reason: 'LEFT' });
      expect(onSessionEnded).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
      expect(onState).not.toHaveBeenCalled();
    },
  );
  it('resyncs when a hidden tab becomes visible, without overlapping requests', () => {
    start();
    socket.server('connect');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(socket.emit).toHaveBeenCalledTimes(1);
    socket.ack(state);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(socket.emit).toHaveBeenCalledTimes(2);
  });
  it('forwards valid context:started payload to onContextStarted callback', () => {
    start();
    const status = {
      round: { roundNo: 1, phase: 'COLLECTING' as const, startedAt: '2026-10-22T00:00:00Z' },
      participants: [
        {
          participantId: session.participantId,
          nickname: 'Host',
          role: 'HOST' as const,
          criteriaStatus: 'NOT_STARTED' as const,
          connectionStatus: 'CONNECTED' as const,
        },
      ],
      totalCount: 1,
      submittedCount: 0,
      pendingCount: 1,
      canGenerate: false,
      requiresConfirmation: false,
      blockingReason: 'TOO_FEW_PARTICIPANTS' as const,
    };
    socket.server('context:started', { status });
    expect(onContextStarted).toHaveBeenCalledWith({ status });
  });
  it('forwards valid context:cancelled payload to onContextCancelled callback', () => {
    start();
    socket.server('context:cancelled', { roundNo: 1 });
    expect(onContextCancelled).toHaveBeenCalledWith({ roundNo: 1 });
  });
  it('calls onSync callback when socket sync is triggered', () => {
    start();
    socket.server('connect');
    expect(onSync).toHaveBeenCalled();
  });
});
