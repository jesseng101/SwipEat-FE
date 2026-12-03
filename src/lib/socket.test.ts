import { describe, expect, it, vi } from 'vitest';
import { io } from 'socket.io-client';
import { connectLobby, type LobbySocket } from './socket';
import type { VotingTerminatedPayload } from '../api/types';

vi.mock('socket.io-client', () => ({ io: vi.fn(() => ({ connect: vi.fn(), on: vi.fn() })) }));

describe('Lobby socket factory', () => {
  it('uses handshake auth and waits for listeners before opening an isolated connection', () => {
    const socket = connectLobby('test-token');
    expect(io).toHaveBeenCalledWith('http://localhost:4000', {
      auth: { token: 'test-token' },
      autoConnect: false,
      forceNew: true,
      timeout: 10_000,
    });
    expect(socket.connect).not.toHaveBeenCalled();
  });

  it('supports typed voting:terminated server event payload', () => {
    const socket = connectLobby('test-token') as LobbySocket;
    const handler = vi.fn((_payload: VotingTerminatedPayload) => {});
    socket.on('voting:terminated', handler);
    expect(socket.on).toHaveBeenCalledWith('voting:terminated', handler);
  });
});
