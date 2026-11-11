import { afterEach, describe, expect, it, vi } from 'vitest';

import * as votingApi from '../api/voting';
import type { ParticipantVoteStatusDto, VotingStatusDto } from '../api/types';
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

    // Trigger vote:status-changed event matching v0.2.x schema
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: 'round-1',
        roster: updatedRoster,
        updatedAt: '2026-11-10T14:30:00.000Z',
      }),
    );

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

    // Malformed roster (missing required status and roundId)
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

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue({
      roundId: 'round-1',
      roster: [],
      updatedAt: '2026-11-10T14:30:00.000Z',
    });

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

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue({
      roundId: 'round-1',
      roster: serverRoster,
      updatedAt: '2026-11-10T14:30:00.000Z',
    });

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

    let resolveFetch!: (value: VotingStatusDto) => void;
    const slowFetchPromise = new Promise<VotingStatusDto>((resolve) => {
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
    listeners['vote:status-changed']?.[0]?.({
      roundId: 'round-1',
      roster: socketRoster,
      updatedAt: '2026-11-10T14:30:00.000Z',
    });
    expect(onRoster).toHaveBeenCalledWith(socketRoster);

    // Now resolve the older REST fetch
    const staleRoster: ParticipantVoteStatusDto[] = [
      { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'PENDING' },
    ];
    resolveFetch({
      roundId: 'round-1',
      roster: staleRoster,
      updatedAt: '2026-11-10T14:20:00.000Z',
    });
    await connectPromise;

    // The stale response should NOT overwrite the newer socket roster
    expect(onRoster).not.toHaveBeenCalledWith(staleRoster);
  });

  it('discards out-of-order socket events with older updatedAt', () => {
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

    const newerRoster: ParticipantVoteStatusDto[] = [
      { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'SUBMITTED' },
    ];
    const olderRoster: ParticipantVoteStatusDto[] = [
      { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'PENDING' },
    ];

    // Newer event arrives first
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: 'round-1',
        roster: newerRoster,
        updatedAt: '2026-11-10T14:30:00.000Z',
      }),
    );
    expect(onRoster).toHaveBeenCalledWith(newerRoster);

    // Stale/out-of-order event arrives later
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: 'round-1',
        roster: olderRoster,
        updatedAt: '2026-11-10T14:20:00.000Z',
      }),
    );
    // Should NOT have called onRoster with the older roster
    expect(onRoster).not.toHaveBeenCalledWith(olderRoster);
  });

  it('discards stale REST reconciliation response when updatedAt is older than received socket event', async () => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    const mockSocket = {
      connected: false,
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      }),
      off: vi.fn(),
    } as unknown as LobbySocket;

    const socketRoster: ParticipantVoteStatusDto[] = [
      { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'SUBMITTED' },
    ];
    const staleRestRoster: ParticipantVoteStatusDto[] = [
      { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'PENDING' },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue({
      roundId: 'round-1',
      roster: staleRestRoster,
      updatedAt: '2026-11-10T14:15:00.000Z',
    });

    const onRoster = vi.fn();
    watchVoteStatus({
      socket: mockSocket,
      roomCode: 'AB12CD',
      token: 'mock-token',
      onRoster,
    });

    // Socket event with newer timestamp arrives
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: 'round-1',
        roster: socketRoster,
        updatedAt: '2026-11-10T14:30:00.000Z',
      }),
    );
    expect(onRoster).toHaveBeenCalledWith(socketRoster);

    // Reconnect fires and resolves with older updatedAt REST data
    listeners['disconnect']?.[0]?.();
    await listeners['connect']?.[0]?.();

    expect(onRoster).not.toHaveBeenCalledWith(staleRestRoster);
  });

  it('applies newer REST reconciliation response when updatedAt is newer than socket event', async () => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    const mockSocket = {
      connected: false,
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      }),
      off: vi.fn(),
    } as unknown as LobbySocket;

    const socketRoster: ParticipantVoteStatusDto[] = [
      { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'PENDING' },
    ];
    const newerRestRoster: ParticipantVoteStatusDto[] = [
      { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'SUBMITTED' },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue({
      roundId: 'round-1',
      roster: newerRestRoster,
      updatedAt: '2026-11-10T14:35:00.000Z',
    });

    const onRoster = vi.fn();
    watchVoteStatus({
      socket: mockSocket,
      roomCode: 'AB12CD',
      token: 'mock-token',
      onRoster,
    });

    // Initial socket event
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: 'round-1',
        roster: socketRoster,
        updatedAt: '2026-11-10T14:30:00.000Z',
      }),
    );
    expect(onRoster).toHaveBeenCalledWith(socketRoster);

    // Reconnect fetches newer status
    listeners['disconnect']?.[0]?.();
    await listeners['connect']?.[0]?.();

    expect(onRoster).toHaveBeenCalledWith(newerRestRoster);
  });

  it('discards socket payload for a mismatched roundId', () => {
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
      roundId: 'round-active-1',
      onRoster,
    });

    // Socket event from a different/former round arrives
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: 'round-former-99',
        roster: [
          { participantId: 'p-1', displayName: 'User', isHost: false, status: 'SUBMITTED' },
        ],
        updatedAt: '2026-11-10T14:30:00.000Z',
      }),
    );

    expect(onRoster).not.toHaveBeenCalled();
  });

  it('discards REST reconciliation response for a mismatched roundId', async () => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    const mockSocket = {
      connected: false,
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      }),
      off: vi.fn(),
    } as unknown as LobbySocket;

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue({
      roundId: 'round-mismatch-99',
      roster: [
        { participantId: 'p-1', displayName: 'User', isHost: false, status: 'SUBMITTED' },
      ],
      updatedAt: '2026-11-10T14:35:00.000Z',
    });

    const onRoster = vi.fn();
    watchVoteStatus({
      socket: mockSocket,
      roomCode: 'AB12CD',
      token: 'mock-token',
      roundId: 'round-active-1',
      onRoster,
    });

    listeners['disconnect']?.[0]?.();
    await listeners['connect']?.[0]?.();

    expect(onRoster).not.toHaveBeenCalled();
  });

  it('preserves SUBMITTED status monotonically when equal-timestamp socket payload carries delayed PENDING', () => {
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

    const timestamp = '2026-11-10T14:30:00.000Z';

    // First event: participant 1 submitted, participant 2 pending
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: 'round-1',
        roster: [
          { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'SUBMITTED' },
          { participantId: 'p-2', displayName: 'Guest', isHost: false, status: 'PENDING' },
        ],
        updatedAt: timestamp,
      }),
    );
    expect(onRoster).toHaveBeenLastCalledWith([
      { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'SUBMITTED' },
      { participantId: 'p-2', displayName: 'Guest', isHost: false, status: 'PENDING' },
    ]);

    // Second event with equal timestamp tick, but carrying delayed PENDING for p-1
    // (e.g. from reverse commit or equal timestamp broadcast)
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: 'round-1',
        roster: [
          { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'PENDING' },
          { participantId: 'p-2', displayName: 'Guest', isHost: false, status: 'SUBMITTED' },
        ],
        updatedAt: timestamp,
      }),
    );

    // Monotonic absorbing SUBMITTED: p-1 MUST remain SUBMITTED, and p-2 becomes SUBMITTED
    expect(onRoster).toHaveBeenLastCalledWith([
      { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'SUBMITTED' },
      { participantId: 'p-2', displayName: 'Guest', isHost: false, status: 'SUBMITTED' },
    ]);
  });

  it('preserves SUBMITTED status monotonically when equal-timestamp REST response carries delayed PENDING', async () => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    const mockSocket = {
      connected: false,
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      }),
      off: vi.fn(),
    } as unknown as LobbySocket;

    const timestamp = '2026-11-10T14:30:00.000Z';

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue({
      roundId: 'round-1',
      roster: [
        { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'PENDING' },
        { participantId: 'p-2', displayName: 'Guest', isHost: false, status: 'PENDING' },
      ],
      updatedAt: timestamp,
    });

    const onRoster = vi.fn();
    watchVoteStatus({
      socket: mockSocket,
      roomCode: 'AB12CD',
      token: 'mock-token',
      onRoster,
    });

    // Socket event arrived first with p-1 SUBMITTED
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: 'round-1',
        roster: [
          { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'SUBMITTED' },
          { participantId: 'p-2', displayName: 'Guest', isHost: false, status: 'PENDING' },
        ],
        updatedAt: timestamp,
      }),
    );

    // Now reconnect fires with equal timestamp REST response
    listeners['disconnect']?.[0]?.();
    await listeners['connect']?.[0]?.();

    // p-1 MUST NOT revert to PENDING
    expect(onRoster).toHaveBeenLastCalledWith([
      { participantId: 'p-1', displayName: 'Host', isHost: true, status: 'SUBMITTED' },
      { participantId: 'p-2', displayName: 'Guest', isHost: false, status: 'PENDING' },
    ]);
  });
});
