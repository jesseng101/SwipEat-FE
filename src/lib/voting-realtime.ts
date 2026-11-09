import { getVotingStatus } from '../api/voting';
import type { ParticipantVoteStatusDto, VoteStatusChangedPayload } from '../api/types';
import type { LobbySocket } from './socket';

export interface WatchVoteStatusOptions {
  socket: LobbySocket;
  roomCode: string;
  token: string;
  onRoster: (roster: ParticipantVoteStatusDto[]) => void;
  onError?: (error: unknown) => void;
  reconcileOnConnect?: boolean;
}

/**
 * T15: Subscribes to real-time vote:status-changed socket events and performs
 * full roster reconciliation on reconnect/refresh.
 */
export function watchVoteStatus({
  socket,
  roomCode,
  token,
  onRoster,
  onError,
  reconcileOnConnect = true,
}: WatchVoteStatusOptions): () => void {
  const handleVoteStatusChanged = (payload: VoteStatusChangedPayload) => {
    if (payload && Array.isArray(payload.roster)) {
      onRoster(payload.roster);
    }
  };

  const handleReconnect = async () => {
    if (!reconcileOnConnect) return;
    try {
      const freshRoster = await getVotingStatus(roomCode, token);
      onRoster(freshRoster);
    } catch (err) {
      onError?.(err);
    }
  };

  socket.on('vote:status-changed', handleVoteStatusChanged);
  socket.on('connect', handleReconnect);

  return () => {
    socket.off('vote:status-changed', handleVoteStatusChanged);
    socket.off('connect', handleReconnect);
  };
}
