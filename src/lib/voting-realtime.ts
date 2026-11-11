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
 * full roster reconciliation on reconnect/refresh with timestamp ordering and
 * monotonic stale-overwrite guards (BR-19, FR-27, VE-18).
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
  let latestUpdatedAt: string | null = null;
  let hasConnectedOnce = Boolean(socket.connected);
  let isReconnecting = false;

  const handleVoteStatusChanged = (payload: VoteStatusChangedPayload) => {
    // Validate socket payload with schema
    const parsedRoster = votingRosterSchema.safeParse(payload?.roster);
    if (!parsedRoster.success) {
      return;
    }

    if (payload?.updatedAt) {
      const incomingTime = new Date(payload.updatedAt).getTime();
      if (!isNaN(incomingTime) && latestUpdatedAt) {
        const latestTime = new Date(latestUpdatedAt).getTime();
        if (!isNaN(latestTime) && incomingTime < latestTime) {
          // Discard older out-of-order socket payload (contract §5.1)
          return;
        }
      }
      latestUpdatedAt = payload.updatedAt;
    }

    eventSequence++;
    onRoster(parsedRoster.data);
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
      const statusResponse = await getVotingStatus(roomCode, token);
      const roster = Array.isArray(statusResponse) ? statusResponse : statusResponse.roster;
      const parsedRoster = votingRosterSchema.safeParse(roster);
      if (!parsedRoster.success) {
        return;
      }

      const responseUpdatedAt = !Array.isArray(statusResponse) ? statusResponse.updatedAt : undefined;

      if (responseUpdatedAt) {
        const respTime = new Date(responseUpdatedAt).getTime();
        if (!isNaN(respTime) && latestUpdatedAt) {
          const currentLatestTime = new Date(latestUpdatedAt).getTime();
          if (!isNaN(currentLatestTime) && respTime < currentLatestTime) {
            // Discard stale reconciliation response older than the newest applied timestamp
            return;
          }
        }

        // Guard against equal-timestamp race when a newer socket event arrived while in-flight
        if (sequenceAtStart !== eventSequence && latestUpdatedAt) {
          const currentLatestTime = new Date(latestUpdatedAt).getTime();
          if (!isNaN(currentLatestTime) && respTime <= currentLatestTime) {
            return;
          }
        }

        latestUpdatedAt = responseUpdatedAt;
        onRoster(parsedRoster.data);
      } else {
        // Monotonic sequence fallback when REST updatedAt is unavailable:
        // Guard against stale overwrite if a socket event arrived while request was in-flight
        if (sequenceAtStart === eventSequence) {
          onRoster(parsedRoster.data);
        }
      }
    } catch (err) {
      onError?.(err);
    }
  };

  socket.on('vote:status-changed', handleVoteStatusChanged);
  socket.on('disconnect', handleDisconnect);
  socket.on('connect', handleConnect);

  return () => {
    socket.off('vote:status-changed', handleVoteStatusChanged);
    socket.off('disconnect', handleDisconnect);
    socket.off('connect', handleConnect);
  };
}
