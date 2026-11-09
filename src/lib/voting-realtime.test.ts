import { afterEach, describe, expect, it, vi } from 'vitest';

import * as votingApi from '../api/voting';
import type { ParticipantVoteStatusDto } from '../api/types';
import type { LobbySocket } from './socket';
import { watchVoteStatus } from './voting-realtime';

describe('watchVoteStatus', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('updates roster on vote:status-changed event', () => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    const mockSocket = {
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
    expect(mockSocket.off).toHaveBeenCalledWith('connect', expect.any(Function));
  });

  it('reconciles roster from server on reconnect event', async () => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    const mockSocket = {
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

    // Trigger socket reconnect
    await listeners['connect']?.[0]?.();

    expect(votingApi.getVotingStatus).toHaveBeenCalledWith('AB12CD', 'mock-token');
    expect(onRoster).toHaveBeenCalledWith(serverRoster);
  });
});
