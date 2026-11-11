import { z } from 'zod';

const id = z.uuid();
const timestamp = z.iso.datetime();
export const ballotDecisionSchema = z.enum(['LIKE', 'PASS']);
export const ballotChoiceSchema = z.object({
  placeId: z.string().min(1),
  decision: ballotDecisionSchema,
});
export const participantVoteStatusSchema = z.object({
  participantId: id,
  displayName: z.string().min(1),
  isHost: z.boolean(),
  status: z.enum(['PENDING', 'SUBMITTED']),
});
export const votingRosterSchema = z
  .array(participantVoteStatusSchema)
  .refine(
    (rows) => new Set(rows.map((p) => p.participantId)).size === rows.length,
    'Duplicate roster identity',
  );
export const votingPlaceSnapshotSchema = z.object({
  placeId: z.string().min(1),
  rank: z.number().int().min(1).max(20),
  name: z.string().min(1),
  photoUrl: z.string(),
  menuPreview: z.string(),
  address: z.string(),
  priceLevel: z.enum(['BUDGET', 'MODERATE', 'PREMIUM']).nullable(),
  rating: z.number().min(0).max(5).nullable(),
  distanceKm: z.number().nonnegative(),
});
export const votingEntrySchema = z
  .object({
    roundId: id,
    deckId: id,
    deckVersion: z.number().int().positive(),
    me: z.object({ participantId: id }),
    places: z.array(votingPlaceSnapshotSchema).min(1).max(20),
    myStatus: z.enum(['PENDING', 'SUBMITTED']),
    roster: votingRosterSchema,
  })
  .refine(
    (v) =>
      new Set(v.places.map((p) => p.placeId)).size === v.places.length &&
      v.places.every((p, i) => p.rank === i + 1),
    'Invalid locked deck',
  )
  .refine(
    (v) => v.roster.some((p) => p.participantId === v.me.participantId && p.status === v.myStatus),
    'Invalid own status',
  );
export const votingStatusSchema = z.object({
  roundId: id,
  roster: votingRosterSchema,
  updatedAt: timestamp,
});
export const submitBallotBodySchema = z.strictObject({
  roundId: id,
  deckId: id,
  deckVersion: z.number().int().positive(),
  choices: z.array(ballotChoiceSchema).min(1).max(20),
  superLikePlaceId: z.string().min(1).nullable(),
  submissionIdentity: z.string().max(64).nullable().optional(),
});
export const acceptedBallotSchema = z
  .object({
    ballotId: id,
    roundId: id,
    deckId: id,
    deckVersion: z.number().int().positive(),
    choices: z.array(ballotChoiceSchema).min(1).max(20),
    superLikePlaceId: z.string().min(1).nullable(),
    acceptedAt: timestamp,
  })
  .refine(
    (v) =>
      new Set(v.choices.map((c) => c.placeId)).size === v.choices.length &&
      (v.superLikePlaceId === null ||
        v.choices.some((c) => c.placeId === v.superLikePlaceId && c.decision === 'LIKE')),
    'Invalid accepted ballot',
  );
export const ballotSubmissionSchema = z.object({
  outcome: z.enum(['ACCEPTED', 'ALREADY_ACCEPTED']),
  myStatus: z.literal('SUBMITTED'),
  ballot: acceptedBallotSchema,
});
export const myBallotSchema = z
  .discriminatedUnion('myStatus', [
    z.object({ roundId: id, myStatus: z.literal('PENDING'), ballot: z.null() }),
    z.object({ roundId: id, myStatus: z.literal('SUBMITTED'), ballot: acceptedBallotSchema }),
  ])
  .refine((v) => v.ballot === null || v.ballot.roundId === v.roundId, 'Wrong ballot round');
export const votingTerminatedSchema = z.object({
  roundId: id,
  reason: z.enum(['ELIGIBILITY_LOST', 'ROUND_CANCELLED', 'ROUND_ADVANCED']),
});
