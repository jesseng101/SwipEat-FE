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
 * Mutable state tracked by vote status subscription and shared acceptance logic.
 */
export interface VoteStatusState {
  currentRoundId: string | null;
  latestUpdatedAt: string | null;
  currentRoster: ParticipantVoteStatusDto[] | null;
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
 * Shared acceptance logic for incoming socket event or REST reconciliation response:
 * 1. Discard if different roundId (or adopt roundId if null).
 * 2. Discard if strictly older updatedAt timestamp (guaranteed valid ISO datetime by schema).
 * 3. Merge status monotonically so SUBMITTED never regresses to PENDING.
 * Updates state and returns merged roster if accepted, or null if rejected.
 */
export function acceptVoteStatus(
  state: VoteStatusState,
  incoming: VotingStatusDto,
): ParticipantVoteStatusDto[] | null {
  // 1. Discard payloads for a different roundId
  if (state.currentRoundId === null) {
    state.currentRoundId = incoming.roundId;
  } else if (incoming.roundId !== state.currentRoundId) {
    return null;
  }

  // 2. Discard strictly older updatedAt
  const incomingTime = new Date(incoming.updatedAt).getTime();
  if (state.latestUpdatedAt !== null) {
    const latestTime = new Date(state.latestUpdatedAt).getTime();
    if (incomingTime < latestTime) {
      return null;
    }
  }

  // 3. For equal or newer timestamps: merge roster status monotonically
  const merged = mergeVoteRosters(state.currentRoster, incoming.roster);
  state.currentRoster = merged;

  if (state.latestUpdatedAt === null || incomingTime > new Date(state.latestUpdatedAt).getTime()) {
    state.latestUpdatedAt = incoming.updatedAt;
  }

  return merged;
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
  const state: VoteStatusState = {
    currentRoundId: roundId ?? null,
    latestUpdatedAt: null,
    currentRoster: null,
  };

  if (initial) {
    const parsedInitial = votingStatusSchema.safeParse(initial);
    if (parsedInitial.success) {
      state.currentRoundId = roundId ?? parsedInitial.data.roundId;
      state.latestUpdatedAt = parsedInitial.data.updatedAt;
      state.currentRoster = [...parsedInitial.data.roster];
    } else {
      // Review finding 2: If initial fails validation, do not use any field from it.
      // Report validation failure via onError without starting from initial.roundId.
      onError?.(parsedInitial.error);
    }
  }

  let isStopped = false;
  let reconcileAbortController: AbortController | null = null;
  let hasConnectedOnce = Boolean(socket.connected);
  let isReconnecting = false;

  const handleVoteStatusChanged = (payload: VotingStatusDto) => {
    if (isStopped) return;

    // Validate socket payload with schema (requires roundId, roster, updatedAt as ISO datetime)
    const parsed = votingStatusSchema.safeParse(payload);
    if (!parsed.success) {
      return;
    }

    const merged = acceptVoteStatus(state, parsed.data);
    if (merged && !isStopped) {
      onRoster(merged);
    }
  };

  const handleDisconnect = () => {
    isReconnecting = true;
  };

  const handleConnect = async () => {
    if (isStopped || !reconcileOnConnect) return;

    if (skipInitialConnect && !hasConnectedOnce && !isReconnecting) {
      hasConnectedOnce = true;
      return;
    }
    hasConnectedOnce = true;
    isReconnecting = false;

    // Supersede any pending reconcile request
    if (reconcileAbortController) {
      reconcileAbortController.abort();
      reconcileAbortController = null;
    }

    const controller = new AbortController();
    reconcileAbortController = controller;

    try {
      const statusResponse = await getVotingStatus(roomCode, token, controller.signal);
      if (isStopped || controller.signal.aborted) {
        return;
      }

      const parsed = votingStatusSchema.safeParse(statusResponse);
      if (!parsed.success) {
        if (!isStopped && !controller.signal.aborted) {
          onError?.(parsed.error);
        }
        return;
      }

      const merged = acceptVoteStatus(state, parsed.data);
      if (merged && !isStopped && !controller.signal.aborted) {
        onRoster(merged);
      }
    } catch (err) {
      if (isStopped || controller.signal.aborted) {
        return;
      }
      onError?.(err);
    } finally {
      if (reconcileAbortController === controller) {
        reconcileAbortController = null;
      }
    }
  };

  socket.on('vote:status-changed', handleVoteStatusChanged);
  socket.on('disconnect', handleDisconnect);
  socket.on('connect', handleConnect);

  return () => {
    isStopped = true;
    if (reconcileAbortController) {
      reconcileAbortController.abort();
      reconcileAbortController = null;
    }
    socket.off('vote:status-changed', handleVoteStatusChanged);
    socket.off('disconnect', handleDisconnect);
    socket.off('connect', handleConnect);
  };
}
