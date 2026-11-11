import { z } from 'zod';

import { ApiError, apiRequest } from './client';
import { priceLevelSchema } from './context-schemas';
import type {
  ParticipantVoteStatusDto,
  VotingEntryDto,
  VotingPlaceSnapshotDto,
  VotingStatusDto,
} from './types';
import { roomCodeSchema } from '../lib/validation';

export const participantVoteStatusSchema = z.object({
  participantId: z.string().min(1),
  displayName: z.string().min(1),
  isHost: z.boolean(),
  status: z.enum(['PENDING', 'SUBMITTED']),
}) satisfies z.ZodType<ParticipantVoteStatusDto>;

export const votingRosterSchema = z.array(participantVoteStatusSchema);

export const votingPlaceSnapshotSchema = z.object({
  placeId: z.string().min(1),
  rank: z.number().int().positive(),
  name: z.string().min(1),
  photoUrl: z.string(),
  image: z.string().optional(),
  menuPreview: z.string(),
  address: z.string(),
  priceLevel: priceLevelSchema.nullable(),
  rating: z.number().nullable(),
  distanceKm: z.number(),
  estimatedDistance: z.number().optional(),
}) satisfies z.ZodType<VotingPlaceSnapshotDto>;

export const votingEntrySchema = z.object({
  roundId: z.string().optional(),
  deckId: z.string().min(1),
  deckVersion: z.number().int().positive(),
  me: z.object({ participantId: z.string().min(1) }).optional(),
  places: z.array(votingPlaceSnapshotSchema),
  myStatus: z.enum(['PENDING', 'SUBMITTED']),
  roster: votingRosterSchema,
}) satisfies z.ZodType<VotingEntryDto>;

export const votingStatusSchema = z.object({
  roundId: z.string().optional(),
  roster: votingRosterSchema,
  updatedAt: z.string().optional(),
}) satisfies z.ZodType<VotingStatusDto>;

export const votingStatusResponseSchema = z.union([
  votingStatusSchema,
  votingRosterSchema.transform((roster) => ({ roster })),
]);

function roomVotingPath(roomCode: string): string {
  const parsed = roomCodeSchema.safeParse(roomCode.trim().toUpperCase());
  if (!parsed.success) {
    throw new ApiError('INVALID_ROOM_CODE', 'Room code must be 6 letters or digits.', 400);
  }
  return `/rooms/${encodeURIComponent(parsed.data)}/voting`;
}

/**
 * T04 / T06 / T15: Fetches initial voting entry data including snapshot places and roster.
 */
export function getVotingEntry(
  roomCode: string,
  token: string,
  signal?: AbortSignal,
): Promise<VotingEntryDto> {
  return apiRequest<VotingEntryDto>(roomVotingPath(roomCode), {
    token,
    signal,
    schema: votingEntrySchema,
  });
}

/**
 * T06 / T15: Fetches latest voting roster status for all round participants.
 */
export function getVotingStatus(
  roomCode: string,
  token: string,
  signal?: AbortSignal,
): Promise<VotingStatusDto> {
  return apiRequest<VotingStatusDto>(`${roomVotingPath(roomCode)}/status`, {
    token,
    signal,
    schema: votingStatusResponseSchema,
  });
}
