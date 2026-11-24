import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type {
  ApiErrorResponse,
  ContextServerToClientEvents,
  VotingServerToClientEvents,
  LobbyStateDto,
} from '../api/types';
import { env } from '../config/env';

interface ServerEvents extends ContextServerToClientEvents, VotingServerToClientEvents {
  'round:resolved': (payload: unknown) => void;
  'round:phase-changed': (payload: unknown) => void;
  'round:abandoned': (payload: unknown) => void;
  'rematch:requested': (payload: unknown) => void;
  'rematch:declined': (payload: unknown) => void;
  'lobby:state': (state: LobbyStateDto) => void;
  'session:ended': (payload: { reason: 'LEFT' }) => void;
  'room:closed': (payload: { roomCode: string }) => void;
  'room:expired': (payload: { roomCode: string }) => void;
}
interface ClientEvents {
  'lobby:sync': (
    payload: Record<string, never>,
    ack: (response: LobbyStateDto | ApiErrorResponse) => void,
  ) => void;
}

export type LobbySocket = Socket<ServerEvents, ClientEvents>;

/** Register listeners before calling connect(), so the initial SNAPSHOT cannot be missed. */
export function connectLobby(token: string): LobbySocket {
  return io(env.apiUrl, {
    auth: { token },
    autoConnect: false,
    forceNew: true,
    timeout: 10_000,
  });
}
