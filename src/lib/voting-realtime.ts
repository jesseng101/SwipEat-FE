import { getVotingStatus, votingStatusSchema } from '../api/voting';
import type { ParticipantVoteStatusDto, VotingStatusDto } from '../api/types';
import type { LobbySocket } from './socket';

export interface WatchVoteStatusOptions {
  socket: LobbySocket;
  roomCode: string;
  token: string;
  roundId?: string;
  onRoster: (roster: ParticipantVoteStatusDto[]) => void;
  onError?: (error: unknown) => void;
  reconcileOnConnect?: boolean;
  skipInitialConnect?: boolean;
  /**
   * Authoritative initial voting status {roundId, roster, updatedAt} used to seed ordering state.
   * Delayed socket events or reconnect fetches older than this baseline are discarded.
   */
  initial?: VotingStatusDto;
}

/**
 * Merges current and incoming rosters with monotonic absorbing SUBMITTED status (contract §4.2):
 * Once a participant is observed as SUBMITTED in this round, they remain SUBMITTED.
 * A delayed or equal-timestamp payload carrying PENDING can never revert an accepted vote.
 */
export function mergeVoteRosters(
  current: ParticipantVoteStatusDto[] | null,
  incoming: ParticipantVoteStatusDto[],
): ParticipantVoteStatusDto[] {
  if (!current) return incoming;
  const currentStatusMap = new Map(current.map((p) => [p.participantId, p.status]));
  return incoming.map((p) => {
    const prevStatus = currentStatusMap.get(p.participantId);
    if (prevStatus === 'SUBMITTED' && p.status === 'PENDING') {
      return { ...p, status: 'SUBMITTED' as const };
    }
    return p;
  });
}

/**
 * T15: Subscribes to real-time vote:status-changed socket events and performs
 * full roster reconciliation on reconnect/refresh with timestamp ordering,
 * roundId filtering, and monotonic absorbing status guards (BR-19, FR-27, VE-18, Contract §4.2, §5.1).
 */
export function watchVoteStatus({
  socket,
  roomCode,
  token,
  roundId,
  onRoster,
  onError,
  reconcileOnConnect = true,
  skipInitialConnect = true,
  initial,
}: WatchVoteStatusOptions): () => void {
  let currentRoundId: string | null = roundId ?? null;
  let latestUpdatedAt: string | null = null;
  let currentRoster: ParticipantVoteStatusDto[] | null = null;

  if (initial) {
    const parsedInitial = votingStatusSchema.safeParse(initial);
    if (parsedInitial.success) {
      currentRoundId = roundId ?? parsedInitial.data.roundId;
      latestUpdatedAt = parsedInitial.data.updatedAt;
      currentRoster = [...parsedInitial.data.roster];
    } else {
      currentRoundId = roundId ?? initial.roundId ?? null;
    }
  }

  let hasConnectedOnce = Boolean(socket.connected);
  let isReconnecting = false;

  const handleVoteStatusChanged = (payload: VotingStatusDto) => {
    // Validate socket payload with schema (requires roundId, roster, updatedAt as ISO datetime)
    const parsed = votingStatusSchema.safeParse(payload);
    if (!parsed.success) {
      return;
    }

    const incoming = parsed.data;

    // 1. Discard payloads for a different roundId
    if (currentRoundId === null) {
      currentRoundId = incoming.roundId;
    } else if (incoming.roundId !== currentRoundId) {
      return;
    }

    // 2. Discard strictly older updatedAt
    const incomingTime = new Date(incoming.updatedAt).getTime();
    if (latestUpdatedAt !== null) {
      const latestTime = new Date(latestUpdatedAt).getTime();
      if (!isNaN(incomingTime) && !isNaN(latestTime) && incomingTime < latestTime) {
        return;
      }
    }

    // 3. For equal or newer timestamps: merge roster status monotonically
    const merged = mergeVoteRosters(currentRoster, incoming.roster);
    currentRoster = merged;

    if (latestUpdatedAt === null || incomingTime > new Date(latestUpdatedAt).getTime()) {
      latestUpdatedAt = incoming.updatedAt;
    }

    onRoster(merged);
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

    try {
      const statusResponse = await getVotingStatus(roomCode, token);
      const parsed = votingStatusSchema.safeParse(statusResponse);
      if (!parsed.success) {
        return;
      }

      const incoming = parsed.data;

      // 1. Discard if different roundId
      if (currentRoundId === null) {
        currentRoundId = incoming.roundId;
      } else if (incoming.roundId !== currentRoundId) {
        return;
      }

      // 2. Discard strictly older updatedAt
      const respTime = new Date(incoming.updatedAt).getTime();
      if (latestUpdatedAt !== null) {
        const latestTime = new Date(latestUpdatedAt).getTime();
        if (!isNaN(respTime) && !isNaN(latestTime) && respTime < latestTime) {
          return;
        }
      }

      // 3. Merge status monotonically so SUBMITTED never regresses to PENDING
      const merged = mergeVoteRosters(currentRoster, incoming.roster);
      currentRoster = merged;

      if (latestUpdatedAt === null || respTime > new Date(latestUpdatedAt).getTime()) {
        latestUpdatedAt = incoming.updatedAt;
      }

      onRoster(merged);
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
