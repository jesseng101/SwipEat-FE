import { z } from 'zod';

export const resultRoundPhaseSchema = z.enum([
  'COLLECTING',
  'GENERATING',
  'NO_MATCH',
  'DECK_READY',
  'VOTING',
  'FINALIZING',
  'TIE_ROULETTE',
  'RESOLVED',
  'NO_POSITIVE',
  'CANCELLED',
]);

export type ResultRoundPhase = z.infer<typeof resultRoundPhaseSchema>;

const id = z.string().min(1);
const count = z.number().int().nonnegative();
const versionedRound = { roundId: id, roomStateVersion: count };
export const resultRoundSnapshotSchema = z
  .object({
    ...versionedRound,
    phase: resultRoundPhaseSchema,
  })
  .strict();
const committedPhase = z.enum(['RESOLVED', 'NO_POSITIVE']);

export const committedResultSchema = z
  .object({
    ...versionedRound,
    resultId: id,
    deckId: id,
    phase: committedPhase,
    trigger: z.enum(['ALL_SUBMITTED', 'HOST_FORCE_FINISH']),
    method: z.enum(['DIRECT_SCORE', 'ROULETTE', 'NONE']),
    includedVoterCount: count,
    acceptedVoterCount: count,
    winnerPlaceId: id.nullable(),
    winnerPlaceSnapshotRef: id.nullable(),
    tiedTopPlaceIds: z.array(id).max(20),
  })
  .strict()
  .refine((result) => {
    if (result.acceptedVoterCount > result.includedVoterCount) return false;
    if (result.phase === 'NO_POSITIVE') {
      return (
        result.method === 'NONE' &&
        result.winnerPlaceId === null &&
        result.winnerPlaceSnapshotRef === null &&
        result.tiedTopPlaceIds.length === 0
      );
    }
    if (
      result.winnerPlaceId === null ||
      result.winnerPlaceSnapshotRef !== [result.deckId, result.winnerPlaceId].join('/')
    )
      return false;
    if (result.method === 'DIRECT_SCORE') return result.tiedTopPlaceIds.length === 0;
    return (
      result.method === 'ROULETTE' &&
      result.tiedTopPlaceIds.length >= 2 &&
      new Set(result.tiedTopPlaceIds).size === result.tiedTopPlaceIds.length &&
      result.tiedTopPlaceIds.includes(result.winnerPlaceId)
    );
  }, 'Inconsistent committed round result');

export const roundResultSchema = z.union([
  committedResultSchema,
  z
    .object({
      ...versionedRound,
      phase: resultRoundPhaseSchema.exclude(['RESOLVED', 'NO_POSITIVE']),
    })
    .strict(),
]);

export const abandonedRoundSchema = z
  .object({ ...versionedRound, phase: z.literal('CANCELLED') })
  .strict();

export const rematchRequestSchema = z
  .object({
    requestId: id,
    roundId: id,
    status: z.enum(['PENDING', 'DECLINED', 'ACCEPTED']),
    requestedByParticipantId: id.nullable(),
    createdAt: z.string().datetime(),
    decidedAt: z.string().datetime().nullable(),
  })
  .strict();

export const rematchResponseSchema = z
  .object({ rematchRequest: rematchRequestSchema, roomStateVersion: count })
  .strict();

export type RoundResultDto = z.infer<typeof roundResultSchema>;
