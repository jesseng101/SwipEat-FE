import { describe, expect, it, vi } from 'vitest';
import { io } from 'socket.io-client';
import { connectLobby } from './socket';

vi.mock('socket.io-client', () => ({ io: vi.fn(() => ({ connect: vi.fn() })) }));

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
});
