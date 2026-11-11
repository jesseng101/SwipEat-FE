import { afterEach, describe, expect, it, vi } from 'vitest';

import * as votingApi from '../api/voting';
import type { ParticipantVoteStatusDto } from '../api/types';
import type { LobbySocket } from './socket';
import { watchVoteStatus } from './voting-realtime';

describe('watchVoteStatus', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('updates roster on valid vote:status-changed event', () => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    const mockSocket = {
      connected: true,
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      }),
      off: vi.fn(),
    } as unknown as LobbySocket;

    const onRoster = vi.fn();
    const cleanup = watchVoteStatus({
      socket: mockSocket,
      roomCode: 'AB12CD',
      token: 'mock-token',
      onRoster,
    });

    const updatedRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: 'p-1',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    // Trigger vote:status-changed event
    listeners['vote:status-changed']?.forEach((cb) => cb({ roster: updatedRoster }));

    expect(onRoster).toHaveBeenCalledWith(updatedRoster);

    cleanup();
    expect(mockSocket.off).toHaveBeenCalledWith('vote:status-changed', expect.any(Function));
    expect(mockSocket.off).toHaveBeenCalledWith('disconnect', expect.any(Function));
    expect(mockSocket.off).toHaveBeenCalledWith('connect', expect.any(Function));
  });

  it('rejects invalid socket payload using zod schema', () => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    const mockSocket = {
      connected: true,
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      }),
      off: vi.fn(),
    } as unknown as LobbySocket;

    const onRoster = vi.fn();
    watchVoteStatus({
      socket: mockSocket,
      roomCode: 'AB12CD',
      token: 'mock-token',
      onRoster,
    });

    // Malformed roster (missing required status)
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({ roster: [{ participantId: 'p-1', displayName: 'Invalid' }] }),
    );

    expect(onRoster).not.toHaveBeenCalled();
  });

  it('skips duplicate fetch on initial connect by default', async () => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    const mockSocket = {
      connected: false,
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      }),
      off: vi.fn(),
    } as unknown as LobbySocket;

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue([]);

    const onRoster = vi.fn();
    watchVoteStatus({
      socket: mockSocket,
      roomCode: 'AB12CD',
      token: 'mock-token',
      onRoster,
    });

    // First connect (initial connection)
    await listeners['connect']?.[0]?.();
    expect(votingApi.getVotingStatus).not.toHaveBeenCalled();
  });

  it('reconciles roster on first connect when skipInitialConnect is false', async () => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    const mockSocket = {
      connected: false,
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      }),
      off: vi.fn(),
    } as unknown as LobbySocket;

    const serverRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: 'p-1',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(serverRoster);

    const onRoster = vi.fn();
    watchVoteStatus({
      socket: mockSocket,
      roomCode: 'AB12CD',
      token: 'mock-token',
      skipInitialConnect: false,
      onRoster,
    });

    // First connect (initial connection) with skipInitialConnect: false
    await listeners['connect']?.[0]?.();
    expect(votingApi.getVotingStatus).toHaveBeenCalledWith('AB12CD', 'mock-token');
    expect(onRoster).toHaveBeenCalledWith(serverRoster);
  });

  it('reconciles roster immediately if socket is already connected and skipInitialConnect is false', async () => {
    const mockSocket = {
      connected: true,
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as LobbySocket;

    const serverRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: 'p-1',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(serverRoster);

    const onRoster = vi.fn();
    watchVoteStatus({
      socket: mockSocket,
      roomCode: 'AB12CD',
      token: 'mock-token',
      skipInitialConnect: false,
      onRoster,
    });

    // Allow microtask to complete
    await Promise.resolve();
    expect(votingApi.getVotingStatus).toHaveBeenCalledWith('AB12CD', 'mock-token');
    expect(onRoster).toHaveBeenCalledWith(serverRoster);
  });

  it('reconciles roster from server on reconnect event (after disconnect)', async () => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    const mockSocket = {
      connected: false,
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      }),
      off: vi.fn(),
    } as unknown as LobbySocket;

    const serverRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: 'p-1',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
      {
        participantId: 'p-2',
        displayName: 'Guest',
        isHost: false,
        status: 'PENDING',
      },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(serverRoster);

    const onRoster = vi.fn();
    watchVoteStatus({
      socket: mockSocket,
      roomCode: 'AB12CD',
      token: 'mock-token',
      onRoster,
    });

    // Simulate disconnect followed by reconnect
    listeners['disconnect']?.[0]?.();
    await listeners['connect']?.[0]?.();

    expect(votingApi.getVotingStatus).toHaveBeenCalledWith('AB12CD', 'mock-token');
    expect(onRoster).toHaveBeenCalledWith(serverRoster);
  });

  it('guards against stale overwrite if socket event arrives while in-flight', async () => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    const mockSocket = {
      connected: false,
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      }),
      off: vi.fn(),
    } as unknown as LobbySocket;

    let resolveFetch!: (value: ParticipantVoteStatusDto[]) => void;
    const slowFetchPromise = new Promise<ParticipantVoteStatusDto[]>((resolve) => {
      resolveFetch = resolve;
    });

    vi.spyOn(votingApi, 'getVotingStatus').mockImplementation(() => slowFetchPromise);

    const onRoster = vi.fn();
    watchVoteStatus({
      socket: mockSocket,
      roomCode: 'AB12CD',
      token: 'mock-token',
      onRoster,
    });

    // Trigger reconnect
    listeners['disconnect']?.[0]?.();
    const connectPromise = listeners['connect']?.[0]?.();

    // While fetch is pending, a newer socket event arrives
    const socketRoster: ParticipantVoteStatusDto[] = [
      { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'SUBMITTED' },
    ];
    listeners['vote:status-changed']?.[0]?.({ roster: socketRoster });
    expect(onRoster).toHaveBeenCalledWith(socketRoster);

    // Now resolve the older REST fetch
    const staleRoster: ParticipantVoteStatusDto[] = [
      { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'PENDING' },
    ];
    resolveFetch(staleRoster);
    await connectPromise;

    // The stale response should NOT overwrite the newer socket roster
    expect(onRoster).not.toHaveBeenCalledWith(staleRoster);
  });
});
