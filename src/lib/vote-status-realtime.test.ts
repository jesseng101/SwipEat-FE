import { afterEach, describe, expect, it, vi } from 'vitest';

import * as votingApi from '../api/voting';
import type { ParticipantVoteStatusDto, VotingStatusDto } from '../api/types';
import type { LobbySocket } from './socket';
import { acceptVoteStatus, watchVoteStatus } from './vote-status-realtime';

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
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    // Trigger vote:status-changed event matching v0.2.x schema
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: '00000000-0000-4000-8000-000000000002',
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
      cb({
        roster: [{ participantId: '00000000-0000-4000-8000-000000000001', displayName: 'Invalid' }],
      }),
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
      roundId: '00000000-0000-4000-8000-000000000002',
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
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
      {
        participantId: '00000000-0000-4000-8000-000000000003',
        displayName: 'Guest',
        isHost: false,
        status: 'PENDING',
      },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue({
      roundId: '00000000-0000-4000-8000-000000000002',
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

    expect(votingApi.getVotingStatus).toHaveBeenCalledWith(
      'AB12CD',
      'mock-token',
      expect.any(AbortSignal),
    );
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
      {
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];
    listeners['vote:status-changed']?.[0]?.({
      roundId: '00000000-0000-4000-8000-000000000002',
      roster: socketRoster,
      updatedAt: '2026-11-10T14:30:00.000Z',
    });
    expect(onRoster).toHaveBeenCalledWith(socketRoster);

    // Now resolve the older REST fetch
    const staleRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'PENDING',
      },
    ];
    resolveFetch({
      roundId: '00000000-0000-4000-8000-000000000002',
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
      {
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];
    const olderRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'PENDING',
      },
    ];

    // Newer event arrives first
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: newerRoster,
        updatedAt: '2026-11-10T14:30:00.000Z',
      }),
    );
    expect(onRoster).toHaveBeenCalledWith(newerRoster);

    // Stale/out-of-order event arrives later
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: '00000000-0000-4000-8000-000000000002',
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
      {
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];
    const staleRestRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'PENDING',
      },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue({
      roundId: '00000000-0000-4000-8000-000000000002',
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
        roundId: '00000000-0000-4000-8000-000000000002',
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
      {
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'PENDING',
      },
    ];
    const newerRestRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue({
      roundId: '00000000-0000-4000-8000-000000000002',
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
        roundId: '00000000-0000-4000-8000-000000000002',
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
      roundId: '00000000-0000-4000-8000-000000000004',
      onRoster,
    });

    // Socket event from a different/former round arrives
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: '00000000-0000-4000-8000-000000000005',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'User',
            isHost: false,
            status: 'SUBMITTED',
          },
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
      roundId: '00000000-0000-4000-8000-000000000006',
      roster: [
        {
          participantId: '00000000-0000-4000-8000-000000000001',
          displayName: 'User',
          isHost: false,
          status: 'SUBMITTED',
        },
      ],
      updatedAt: '2026-11-10T14:35:00.000Z',
    });

    const onRoster = vi.fn();
    watchVoteStatus({
      socket: mockSocket,
      roomCode: 'AB12CD',
      token: 'mock-token',
      roundId: '00000000-0000-4000-8000-000000000004',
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
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED',
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'PENDING',
          },
        ],
        updatedAt: timestamp,
      }),
    );
    expect(onRoster).toHaveBeenLastCalledWith([
      {
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
      {
        participantId: '00000000-0000-4000-8000-000000000003',
        displayName: 'Guest',
        isHost: false,
        status: 'PENDING',
      },
    ]);

    // Second event with equal timestamp tick, but carrying delayed PENDING for p-1
    // (e.g. from reverse commit or equal timestamp broadcast)
    listeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'PENDING',
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: timestamp,
      }),
    );

    // Monotonic absorbing SUBMITTED: p-1 MUST remain SUBMITTED, and p-2 becomes SUBMITTED
    expect(onRoster).toHaveBeenLastCalledWith([
      {
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
      {
        participantId: '00000000-0000-4000-8000-000000000003',
        displayName: 'Guest',
        isHost: false,
        status: 'SUBMITTED',
      },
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
      roundId: '00000000-0000-4000-8000-000000000002',
      roster: [
        {
          participantId: '00000000-0000-4000-8000-000000000001',
          displayName: 'Host',
          isHost: true,
          status: 'PENDING',
        },
        {
          participantId: '00000000-0000-4000-8000-000000000003',
          displayName: 'Guest',
          isHost: false,
          status: 'PENDING',
        },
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
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED',
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'PENDING',
          },
        ],
        updatedAt: timestamp,
      }),
    );

    // Now reconnect fires with equal timestamp REST response
    listeners['disconnect']?.[0]?.();
    await listeners['connect']?.[0]?.();

    // p-1 MUST NOT revert to PENDING
    expect(onRoster).toHaveBeenLastCalledWith([
      {
        participantId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Host',
        isHost: true,
        status: 'SUBMITTED',
      },
      {
        participantId: '00000000-0000-4000-8000-000000000003',
        displayName: 'Guest',
        isHost: false,
        status: 'PENDING',
      },
    ]);
  });

  describe('initial baseline ordering integration (Tech Lead review follow-up)', () => {
    it('initializes ordering state from initial VotingStatusDto and discards delayed socket events older than that baseline', () => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const mockSocket = {
        connected: true,
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
        }),
        off: vi.fn(),
      } as unknown as LobbySocket;

      const initialBaseline: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED',
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: '2026-11-10T14:30:00.000Z',
      };

      const onRoster = vi.fn();
      watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        initial: initialBaseline,
        onRoster,
      });

      // Socket event emitted before the initial GET arrives late with older timestamp
      const delayedSocketPayload: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'PENDING',
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'PENDING',
          },
        ],
        updatedAt: '2026-11-10T14:29:50.000Z',
      };

      listeners['vote:status-changed']?.forEach((cb) => cb(delayedSocketPayload));

      // The delayed event older than the baseline MUST NOT overwrite the initial state
      expect(onRoster).not.toHaveBeenCalled();
    });

    it('preserves SUBMITTED status from initial baseline when equal-timestamp delayed socket event carries PENDING', () => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const mockSocket = {
        connected: true,
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
        }),
        off: vi.fn(),
      } as unknown as LobbySocket;

      const timestamp = '2026-11-10T14:30:00.000Z';
      const initialBaseline: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED',
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'PENDING',
          },
        ],
        updatedAt: timestamp,
      };

      const onRoster = vi.fn();
      watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        initial: initialBaseline,
        onRoster,
      });

      // Equal-timestamp socket event arrives carrying delayed PENDING for p-1, and SUBMITTED for p-2
      const equalTimestampPayload: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'PENDING',
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: timestamp,
      };

      listeners['vote:status-changed']?.forEach((cb) => cb(equalTimestampPayload));

      // Monotonic absorbing: p-1 from initial baseline stays SUBMITTED, p-2 becomes SUBMITTED
      expect(onRoster).toHaveBeenLastCalledWith([
        {
          participantId: '00000000-0000-4000-8000-000000000001',
          displayName: 'Host',
          isHost: true,
          status: 'SUBMITTED',
        },
        {
          participantId: '00000000-0000-4000-8000-000000000003',
          displayName: 'Guest',
          isHost: false,
          status: 'SUBMITTED',
        },
      ]);
    });

    it('accepts newer socket events and advances baseline when initialized with initial VotingStatusDto', () => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const mockSocket = {
        connected: true,
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
        }),
        off: vi.fn(),
      } as unknown as LobbySocket;

      const initialBaseline: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED',
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'PENDING',
          },
        ],
        updatedAt: '2026-11-10T14:30:00.000Z',
      };

      const onRoster = vi.fn();
      watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        initial: initialBaseline,
        onRoster,
      });

      // Newer socket event arrives
      const newerPayload: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED',
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: '2026-11-10T14:31:00.000Z',
      };

      listeners['vote:status-changed']?.forEach((cb) => cb(newerPayload));

      expect(onRoster).toHaveBeenCalledWith(newerPayload.roster);

      // Subsequent delayed socket event arriving at 14:30:30 (older than newerPayload) is discarded
      const delayedPayload: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'PENDING',
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'PENDING',
          },
        ],
        updatedAt: '2026-11-10T14:30:30.000Z',
      };

      onRoster.mockClear();
      listeners['vote:status-changed']?.forEach((cb) => cb(delayedPayload));
      expect(onRoster).not.toHaveBeenCalled();
    });

    it('discards delayed socket event with mismatched roundId when seeded from initial baseline', () => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const mockSocket = {
        connected: true,
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
        }),
        off: vi.fn(),
      } as unknown as LobbySocket;

      const initialBaseline: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: '2026-11-10T14:30:00.000Z',
      };

      const onRoster = vi.fn();
      watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        initial: initialBaseline,
        onRoster,
      });

      // Socket event arrives from an old or different round
      listeners['vote:status-changed']?.forEach((cb) =>
        cb({
          roundId: '00000000-0000-4000-8000-000000000007',
          roster: [
            {
              participantId: '00000000-0000-4000-8000-000000000001',
              displayName: 'Host',
              isHost: true,
              status: 'PENDING',
            },
          ],
          updatedAt: '2026-11-10T14:35:00.000Z',
        }),
      );

      expect(onRoster).not.toHaveBeenCalled();
    });

    it('discards socket payload with invalid non-ISO datetime updatedAt to prevent bypassing ordering', () => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const mockSocket = {
        connected: true,
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
        }),
        off: vi.fn(),
      } as unknown as LobbySocket;

      const initialBaseline: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: '2026-11-10T14:30:00.000Z',
      };

      const onRoster = vi.fn();
      watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        initial: initialBaseline,
        onRoster,
      });

      // Socket event with unparsable / non-ISO updatedAt string
      listeners['vote:status-changed']?.forEach((cb) =>
        cb({
          roundId: '00000000-0000-4000-8000-000000000002',
          roster: [
            {
              participantId: '00000000-0000-4000-8000-000000000001',
              displayName: 'Host',
              isHost: true,
              status: 'PENDING',
            },
          ],
          updatedAt: 'not-a-valid-iso-date',
        }),
      );

      expect(onRoster).not.toHaveBeenCalled();
    });

    it('discards stale reconnect REST response older than initial baseline', async () => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const mockSocket = {
        connected: false,
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
        }),
        off: vi.fn(),
      } as unknown as LobbySocket;

      const initialBaseline: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: '2026-11-10T14:30:00.000Z',
      };

      const staleRestRoster: ParticipantVoteStatusDto[] = [
        {
          participantId: '00000000-0000-4000-8000-000000000001',
          displayName: 'Host',
          isHost: true,
          status: 'PENDING',
        },
      ];

      vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue({
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: staleRestRoster,
        updatedAt: '2026-11-10T14:20:00.000Z',
      });

      const onRoster = vi.fn();
      watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        initial: initialBaseline,
        onRoster,
      });

      listeners['disconnect']?.[0]?.();
      await listeners['connect']?.[0]?.();

      // Stale response older than initial baseline MUST NOT overwrite the roster
      expect(onRoster).not.toHaveBeenCalled();
    });
  });

  describe('cleanup and reconnect safety (Review Finding 1 & 2)', () => {
    it('aborts in-flight reconcile fetch on cleanup and suppresses onRoster callback', async () => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const mockSocket = {
        connected: false,
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
        }),
        off: vi.fn(),
      } as unknown as LobbySocket;

      let capturedSignal: AbortSignal | undefined;
      let resolveFetch!: (value: VotingStatusDto) => void;
      const slowFetch = new Promise<VotingStatusDto>((resolve) => {
        resolveFetch = resolve;
      });

      vi.spyOn(votingApi, 'getVotingStatus').mockImplementation((_code, _token, signal) => {
        capturedSignal = signal;
        return slowFetch;
      });

      const onRoster = vi.fn();
      const onError = vi.fn();
      const cleanup = watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        onRoster,
        onError,
      });

      // Trigger reconnect to start in-flight fetch
      listeners['disconnect']?.[0]?.();
      const connectPromise = listeners['connect']?.[0]?.();

      expect(capturedSignal).toBeDefined();
      expect(capturedSignal?.aborted).toBe(false);

      // Call cleanup while fetch is still in flight
      cleanup();
      expect(capturedSignal?.aborted).toBe(true);

      // Now resolve the in-flight fetch
      resolveFetch({
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: '2026-11-10T14:30:00.000Z',
      });
      await connectPromise;

      // Callbacks must be completely suppressed
      expect(onRoster).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
    });

    it('suppresses onError callback when in-flight reconcile fails after cleanup', async () => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const mockSocket = {
        connected: false,
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
        }),
        off: vi.fn(),
      } as unknown as LobbySocket;

      let rejectFetch!: (reason: unknown) => void;
      const slowFetch = new Promise<VotingStatusDto>((_, reject) => {
        rejectFetch = reject;
      });

      vi.spyOn(votingApi, 'getVotingStatus').mockImplementation(() => slowFetch);

      const onRoster = vi.fn();
      const onError = vi.fn();
      const cleanup = watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        onRoster,
        onError,
      });

      listeners['disconnect']?.[0]?.();
      const connectPromise = listeners['connect']?.[0]?.();

      cleanup();

      rejectFetch(new Error('Network error after cleanup'));
      await connectPromise;

      expect(onError).not.toHaveBeenCalled();
      expect(onRoster).not.toHaveBeenCalled();
    });

    it('supersedes previous in-flight reconcile on rapid reconnect and aborts previous request', async () => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const mockSocket = {
        connected: false,
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
        }),
        off: vi.fn(),
      } as unknown as LobbySocket;

      const signals: AbortSignal[] = [];
      let resolveFirst!: (value: VotingStatusDto) => void;
      let resolveSecond!: (value: VotingStatusDto) => void;

      const firstFetch = new Promise<VotingStatusDto>((resolve) => {
        resolveFirst = resolve;
      });
      const secondFetch = new Promise<VotingStatusDto>((resolve) => {
        resolveSecond = resolve;
      });

      let callCount = 0;
      vi.spyOn(votingApi, 'getVotingStatus').mockImplementation((_code, _token, signal) => {
        if (signal) signals.push(signal);
        callCount++;
        return callCount === 1 ? firstFetch : secondFetch;
      });

      const onRoster = vi.fn();
      watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        onRoster,
      });

      // First reconnect attempt
      listeners['disconnect']?.[0]?.();
      const firstConnectPromise = listeners['connect']?.[0]?.();

      expect(signals.length).toBe(1);
      expect(signals[0]?.aborted).toBe(false);

      // Rapid second reconnect arrives before first finishes
      listeners['disconnect']?.[0]?.();
      const secondConnectPromise = listeners['connect']?.[0]?.();

      expect(signals.length).toBe(2);
      expect(signals[0]?.aborted).toBe(true);
      expect(signals[1]?.aborted).toBe(false);

      // First fetch resolves with stale data
      resolveFirst({
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'PENDING',
          },
        ],
        updatedAt: '2026-11-10T14:20:00.000Z',
      });
      await firstConnectPromise;

      // Roster was not called for the aborted first fetch
      expect(onRoster).not.toHaveBeenCalled();

      // Second fetch resolves with authoritative data
      const authoritativeRoster: ParticipantVoteStatusDto[] = [
        {
          participantId: '00000000-0000-4000-8000-000000000001',
          displayName: 'Host',
          isHost: true,
          status: 'SUBMITTED',
        },
      ];
      resolveSecond({
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: authoritativeRoster,
        updatedAt: '2026-11-10T14:30:00.000Z',
      });
      await secondConnectPromise;

      expect(onRoster).toHaveBeenCalledTimes(1);
      expect(onRoster).toHaveBeenCalledWith(authoritativeRoster);
    });

    it('reports validation failure via onError and does not adopt initial.roundId when initial baseline is invalid', () => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const mockSocket = {
        connected: true,
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
        }),
        off: vi.fn(),
      } as unknown as LobbySocket;

      const invalidInitial = {
        roundId: 'corrupted-round-baseline',
        roster: [{ participantId: '00000000-0000-4000-8000-000000000001', displayName: 'Host' }], // missing status & isHost
        updatedAt: 'invalid-date',
      } as unknown as VotingStatusDto;

      const onRoster = vi.fn();
      const onError = vi.fn();
      watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        initial: invalidInitial,
        onRoster,
        onError,
      });

      // Validation error reported via onError
      expect(onError).toHaveBeenCalledWith(expect.any(Error));

      // Subsequent valid socket event for round-1 is NOT filtered out by corrupted-round-baseline
      const validPayload: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: '2026-11-10T14:30:00.000Z',
      };

      listeners['vote:status-changed']?.forEach((cb) => cb(validPayload));
      expect(onRoster).toHaveBeenCalledWith(validPayload.roster);
    });

    it('surfaces schema validation failure via onError when reconcile response fails votingStatusSchema and does not overwrite state', async () => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const mockSocket = {
        connected: false,
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
        }),
        off: vi.fn(),
      } as unknown as LobbySocket;

      const initialBaseline: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: '2026-11-10T14:30:00.000Z',
      };

      const malformedPayload = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [{ participantId: '00000000-0000-4000-8000-000000000001', displayName: 'Corrupt' }],
        updatedAt: 'not-a-date',
      } as unknown as VotingStatusDto;

      vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(malformedPayload);

      const onRoster = vi.fn();
      const onError = vi.fn();
      watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        initial: initialBaseline,
        onRoster,
        onError,
      });

      listeners['disconnect']?.[0]?.();
      await listeners['connect']?.[0]?.();

      // Validation error surfaced via onError; roster callback not invoked with malformed data
      expect(onError).toHaveBeenCalledWith(expect.any(Error));
      expect(onRoster).not.toHaveBeenCalled();

      // Subsequent socket event for round-1 still monotonically preserves SUBMITTED status from baseline
      const socketPayload: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'PENDING',
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: '2026-11-10T14:30:00.000Z',
      };

      listeners['vote:status-changed']?.forEach((cb) => cb(socketPayload));
      expect(onRoster).toHaveBeenCalledWith([
        {
          participantId: '00000000-0000-4000-8000-000000000001',
          displayName: 'Host',
          isHost: true,
          status: 'SUBMITTED',
        },
        {
          participantId: '00000000-0000-4000-8000-000000000003',
          displayName: 'Guest',
          isHost: false,
          status: 'SUBMITTED',
        },
      ]);
    });

    it('suppresses onError callback when invalid reconcile response resolves after cleanup', async () => {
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
      const slowFetch = new Promise<VotingStatusDto>((resolve) => {
        resolveFetch = resolve;
      });

      vi.spyOn(votingApi, 'getVotingStatus').mockImplementation(() => slowFetch);

      const onRoster = vi.fn();
      const onError = vi.fn();
      const cleanup = watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        onRoster,
        onError,
      });

      listeners['disconnect']?.[0]?.();
      const connectPromise = listeners['connect']?.[0]?.();

      // Cancel subscription while fetch is in-flight
      cleanup();

      // Resolve with malformed payload that fails schema
      const malformedPayload = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [{ participantId: '00000000-0000-4000-8000-000000000001' }],
        updatedAt: 'bad-date',
      } as unknown as VotingStatusDto;

      resolveFetch(malformedPayload);
      await connectPromise;

      expect(onError).not.toHaveBeenCalled();
      expect(onRoster).not.toHaveBeenCalled();
    });

    it('suppresses onError callback when invalid reconcile response was aborted/superseded by rapid reconnect', async () => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const mockSocket = {
        connected: false,
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
        }),
        off: vi.fn(),
      } as unknown as LobbySocket;

      let resolveFirst!: (value: VotingStatusDto) => void;
      let resolveSecond!: (value: VotingStatusDto) => void;

      const firstFetch = new Promise<VotingStatusDto>((resolve) => {
        resolveFirst = resolve;
      });
      const secondFetch = new Promise<VotingStatusDto>((resolve) => {
        resolveSecond = resolve;
      });

      let callCount = 0;
      vi.spyOn(votingApi, 'getVotingStatus').mockImplementation(() => {
        callCount++;
        return callCount === 1 ? firstFetch : secondFetch;
      });

      const onRoster = vi.fn();
      const onError = vi.fn();
      watchVoteStatus({
        socket: mockSocket,
        roomCode: 'AB12CD',
        token: 'mock-token',
        onRoster,
        onError,
      });

      // First reconnect triggers first fetch
      listeners['disconnect']?.[0]?.();
      const firstConnectPromise = listeners['connect']?.[0]?.();

      // Rapid second reconnect supersedes the first
      listeners['disconnect']?.[0]?.();
      const secondConnectPromise = listeners['connect']?.[0]?.();

      // First fetch resolves with invalid payload: must be suppressed because it was aborted
      const malformedPayload = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [{ participantId: '00000000-0000-4000-8000-000000000001' }],
        updatedAt: 'bad-date',
      } as unknown as VotingStatusDto;

      resolveFirst(malformedPayload);
      await firstConnectPromise;

      expect(onError).not.toHaveBeenCalled();

      // Second fetch resolves with valid authoritative payload
      const validRoster: ParticipantVoteStatusDto[] = [
        {
          participantId: '00000000-0000-4000-8000-000000000001',
          displayName: 'Host',
          isHost: true,
          status: 'SUBMITTED',
        },
      ];
      resolveSecond({
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: validRoster,
        updatedAt: '2026-11-10T14:30:00.000Z',
      });
      await secondConnectPromise;

      expect(onError).not.toHaveBeenCalled();
      expect(onRoster).toHaveBeenCalledTimes(1);
      expect(onRoster).toHaveBeenCalledWith(validRoster);
    });
  });

  describe('acceptVoteStatus helper (Review Finding 3)', () => {
    it('adopts roundId when state.currentRoundId is null and accepts payload', () => {
      const state = { currentRoundId: null, latestUpdatedAt: null, currentRoster: null };
      const incoming: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000008',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'PENDING',
          },
        ],
        updatedAt: '2026-11-10T14:30:00.000Z',
      };

      const result = acceptVoteStatus(state, incoming);
      expect(result).toEqual(incoming.roster);
      expect(state.currentRoundId).toBe('00000000-0000-4000-8000-000000000008');
      expect(state.latestUpdatedAt).toBe('2026-11-10T14:30:00.000Z');
    });

    it('discards payload when roundId does not match state.currentRoundId', () => {
      const state = {
        currentRoundId: '00000000-0000-4000-8000-000000000009',
        latestUpdatedAt: '2026-11-10T14:30:00.000Z',
        currentRoster: [],
      };
      const incoming: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-00000000000a',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'PENDING',
          },
        ],
        updatedAt: '2026-11-10T14:31:00.000Z',
      };

      const result = acceptVoteStatus(state, incoming);
      expect(result).toBeNull();
      expect(state.currentRoundId).toBe('00000000-0000-4000-8000-000000000009');
    });

    it('discards payload with older updatedAt timestamp', () => {
      const state = {
        currentRoundId: '00000000-0000-4000-8000-000000000002',
        latestUpdatedAt: '2026-11-10T14:30:00.000Z',
        currentRoster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED' as const,
          },
        ],
      };
      const incoming: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'PENDING',
          },
        ],
        updatedAt: '2026-11-10T14:29:59.000Z',
      };

      const result = acceptVoteStatus(state, incoming);
      expect(result).toBeNull();
      expect(state.latestUpdatedAt).toBe('2026-11-10T14:30:00.000Z');
    });

    it('merges SUBMITTED status monotonically for equal timestamp payload', () => {
      const state = {
        currentRoundId: '00000000-0000-4000-8000-000000000002',
        latestUpdatedAt: '2026-11-10T14:30:00.000Z',
        currentRoster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'SUBMITTED' as const,
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'PENDING' as const,
          },
        ],
      };
      const incoming: VotingStatusDto = {
        roundId: '00000000-0000-4000-8000-000000000002',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Host',
            isHost: true,
            status: 'PENDING',
          },
          {
            participantId: '00000000-0000-4000-8000-000000000003',
            displayName: 'Guest',
            isHost: false,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: '2026-11-10T14:30:00.000Z',
      };

      const result = acceptVoteStatus(state, incoming);
      expect(result).toEqual([
        {
          participantId: '00000000-0000-4000-8000-000000000001',
          displayName: 'Host',
          isHost: true,
          status: 'SUBMITTED',
        },
        {
          participantId: '00000000-0000-4000-8000-000000000003',
          displayName: 'Guest',
          isHost: false,
          status: 'SUBMITTED',
        },
      ]);
    });
  });
});
