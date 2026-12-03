import type { ParticipantVoteStatusDto } from '../api/types';

/**
 * The single roster merge rule (contract section 4.2). Membership, order and labels come from the
 * incoming snapshot, so a departed member is never resurrected, but SUBMITTED is absorbing: a
 * delayed or equal-timestamp payload carrying PENDING can never revert an accepted vote.
 */
export function mergeVoteRosters(
  current: readonly ParticipantVoteStatusDto[] | null,
  incoming: ParticipantVoteStatusDto[],
): ParticipantVoteStatusDto[] {
  if (!current) return incoming;
  const submitted = new Set(
    current.filter((p) => p.status === 'SUBMITTED').map((p) => p.participantId),
  );
  return incoming.map((p) =>
    submitted.has(p.participantId) && p.status === 'PENDING'
      ? { ...p, status: 'SUBMITTED' as const }
      : p,
  );
}
