import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type {
  ApiErrorResponse,
  ContextServerToClientEvents,
  LobbyStateDto,
  VotingStatusDto,
  VotingTerminatedPayload,
} from '../api/types';
import { env } from '../config/env';

interface ServerEvents extends ContextServerToClientEvents {
  'lobby:state': (state: LobbyStateDto) => void;
  'session:ended': (payload: { reason: 'LEFT' }) => void;
  'room:closed': (payload: { roomCode: string }) => void;
  'room:expired': (payload: { roomCode: string }) => void;
  'vote:status-changed': (payload: VotingStatusDto) => void;
  'voting:terminated': (payload: VotingTerminatedPayload) => void;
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
