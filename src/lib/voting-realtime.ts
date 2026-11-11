import { getVotingStatus, votingRosterSchema } from '../api/voting';
import type { ParticipantVoteStatusDto, VoteStatusChangedPayload } from '../api/types';
import type { LobbySocket } from './socket';

export interface WatchVoteStatusOptions {
  socket: LobbySocket;
  roomCode: string;
  token: string;
  onRoster: (roster: ParticipantVoteStatusDto[]) => void;
  onError?: (error: unknown) => void;
  reconcileOnConnect?: boolean;
  skipInitialConnect?: boolean;
}

/**
 * T15: Subscribes to real-time vote:status-changed socket events and performs
 * full roster reconciliation on reconnect/refresh with stale-overwrite guards.
 */
export function watchVoteStatus({
  socket,
  roomCode,
  token,
  onRoster,
  onError,
  reconcileOnConnect = true,
  skipInitialConnect = true,
}: WatchVoteStatusOptions): () => void {
  let eventSequence = 0;
  let hasConnectedOnce = Boolean(socket.connected);
  let isReconnecting = false;

  const handleVoteStatusChanged = (payload: VoteStatusChangedPayload) => {
    // Validate socket payload with schema
    const parsed = votingRosterSchema.safeParse(payload?.roster);
    if (parsed.success) {
      eventSequence++;
      onRoster(parsed.data);
    }
  };

  const handleDisconnect = () => {
    isReconnecting = true;
  };

  const handleConnect = async () => {
    if (!reconcileOnConnect) return;

    if (skipInitialConnect && !hasConnectedOnce && !isReconnecting) {
      hasConnectedOnce = true;
      return;
    }
    hasConnectedOnce = true;
    isReconnecting = false;

    const sequenceAtStart = eventSequence;
    try {
      const freshRoster = await getVotingStatus(roomCode, token);
      // Guard against stale overwrite if a socket event arrived while request was in-flight
      if (sequenceAtStart === eventSequence) {
        onRoster(freshRoster);
      }
    } catch (err) {
      onError?.(err);
    }
  };

  socket.on('vote:status-changed', handleVoteStatusChanged);
  socket.on('disconnect', handleDisconnect);
  socket.on('connect', handleConnect);

  if (!skipInitialConnect && socket.connected) {
    void handleConnect();
  }

  return () => {
    socket.off('vote:status-changed', handleVoteStatusChanged);
    socket.off('disconnect', handleDisconnect);
    socket.off('connect', handleConnect);
  };
}
