import { z } from 'zod';
import { rematchRequestSchema, resultRoundPhaseSchema } from './result-schemas';

import type {
  ContextOptionsDto,
  ContextStateDto,
  ContextStatusChangedPayload,
  ContextStatusDto,
  DeckPlaceDto,
  MasterDeckDto,
  MyCriteriaDto,
  RoundDto,
  RoundParticipantStatusDto,
} from './types';

// Transport shapes from contract v0.4.2. Business rules remain authoritative on the BE.
export const radiusKmSchema = z.union([
  z.literal(1),
  z.literal(3),
  z.literal(5),
  z.literal(10),
  z.literal(15),
]);
export const budgetSchema = z.enum(['NO_PREFERENCE', 'BUDGET', 'MODERATE', 'PREMIUM']);
export const priceLevelSchema = z.enum(['BUDGET', 'MODERATE', 'PREMIUM']);
export const cuisineSchema = z.enum([
  'VIETNAMESE',
  'CHINESE',
  'JAPANESE',
  'KOREAN',
  'THAI',
  'INDIAN',
  'ITALIAN',
  'AMERICAN',
  'FAST_FOOD',
  'BBQ_HOTPOT',
  'CAFE_DESSERT',
]);
export const cuisineSelectionSchema = z.union([z.literal('NO_PREFERENCE'), cuisineSchema]);
export const dietarySchema = z.enum(['VEGETARIAN', 'VEGAN', 'HALAL', 'GLUTEN_FREE']);
export const allergySchema = z.enum([
  'MILK',
  'EGGS',
  'FISH',
  'CRUSTACEAN_SHELLFISH',
  'TREE_NUTS',
  'PEANUTS',
  'WHEAT',
  'SOY',
  'SESAME',
]);
export const roundPhaseSchema = resultRoundPhaseSchema;

function optionSchema<T extends z.ZodType>(value: T) {
  return z.object({ value, label: z.string() });
}

export const contextOptionsSchema = z.object({
  radiusKm: z.array(optionSchema(radiusKmSchema)),
  budget: z.array(optionSchema(budgetSchema)),
  cuisines: z.array(optionSchema(cuisineSelectionSchema)),
  dietary: z.array(optionSchema(dietarySchema)),
  allergies: z.array(optionSchema(allergySchema)),
  maxDeckSize: z.number().int().positive(),
  minParticipants: z.number().int().positive(),
  minSubmissions: z.number().int().positive(),
}) satisfies z.ZodType<ContextOptionsDto>;

export const roundDtoSchema = z.object({
  roundId: z.string().min(1).optional(),
  previousRoundId: z.string().min(1).nullable().optional(),
  roomStateVersion: z.number().int().nonnegative().optional(),
  roundNo: z.number().int().positive(),
  phase: roundPhaseSchema,
  startedAt: z.iso.datetime(),
}) satisfies z.ZodType<RoundDto>;

export const myCriteriaDtoSchema = z.object({
  radiusKm: radiusKmSchema.nullable(),
  budget: budgetSchema.nullable(),
  cuisines: z.array(cuisineSelectionSchema),
  dietary: z.array(dietarySchema),
  allergies: z.array(allergySchema),
  status: z.enum(['DRAFT', 'SUBMITTED']),
  version: z.number().int().positive(),
  submittedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
}) satisfies z.ZodType<MyCriteriaDto>;

// Strip unknown fields, including accidental criteria values on a public status row.
export const roundParticipantStatusSchema = z.object({
  participantId: z.uuid(),
  nickname: z.string(),
  role: z.enum(['HOST', 'GUEST']),
  criteriaStatus: z.enum(['NOT_STARTED', 'DRAFT', 'SUBMITTED']),
  connectionStatus: z.enum(['CONNECTED', 'GRACE_PERIOD']),
}) satisfies z.ZodType<RoundParticipantStatusDto>;

export const contextStatusSchema = z.object({
  round: roundDtoSchema,
  participants: z.array(roundParticipantStatusSchema),
  totalCount: z.number().int().nonnegative(),
  submittedCount: z.number().int().nonnegative(),
  pendingCount: z.number().int().nonnegative(),
  canGenerate: z.boolean(),
  requiresConfirmation: z.boolean(),
  blockingReason: z
    .enum(['TOO_FEW_PARTICIPANTS', 'NOT_ENOUGH_SUBMISSIONS', 'NO_MATCH_UNCHANGED'])
    .nullable(),
}) satisfies z.ZodType<ContextStatusDto>;

export const deckPlaceSchema = z.object({
  rank: z.number().int().positive(),
  placeId: z.string().min(1),
  name: z.string(),
  // The contract permits photos served from FE public/; do not require an absolute URL.
  photoUrl: z.string(),
  address: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  cuisineTags: z.array(cuisineSchema),
  priceLevel: z.enum(['BUDGET', 'MODERATE', 'PREMIUM']).nullable(),
  rating: z.number().nullable(),
  menuPreview: z.string(),
  menuUrl: z.string().nullable(),
  dietarySupportTags: z.array(dietarySchema),
  allergenAccommodationTags: z.array(allergySchema),
  distanceKm: z.number().nonnegative(),
  metadataSource: z.string(),
}) satisfies z.ZodType<DeckPlaceDto>;

export const masterDeckSchema = z
  .object({
    roundNo: z.number().int().positive(),
    generatedAt: z.iso.datetime(),
    effectiveRadiusKm: radiusKmSchema,
    size: z.number().int().min(1).max(20),
    places: z.array(deckPlaceSchema).min(1).max(20),
  })
  .superRefine((deck, ctx) => {
    if (
      deck.size !== deck.places.length ||
      new Set(deck.places.map((p) => p.placeId)).size !== deck.size ||
      deck.places.some((p, index) => p.rank !== index + 1)
    )
      ctx.addIssue({ code: 'custom', message: 'Invalid deck size or order.' });
  }) satisfies z.ZodType<MasterDeckDto>;

const votingCount = z.number().int().nonnegative();
const epic4ContextSchema = z.object({
  resultPresentation: z
    .object({
      winnerPlace: deckPlaceSchema.nullable(),
      tiedPlaces: z.array(deckPlaceSchema).max(20),
    })
    .nullable(),
  votingProgress: z
    .object({
      includedCount: votingCount,
      acceptedCount: votingCount,
      pendingCount: votingCount,
    })
    .nullable(),
  hostActions: z
    .object({
      canForceFinish: z.boolean(),
      canAbandon: z.boolean(),
    })
    .nullable(),
  rematchRequest: rematchRequestSchema.nullable(),
  rematchExcludedPlaceCount: z.number().int().positive().nullable().optional(),
});

export type Epic4ContextState = z.infer<typeof epic4ContextSchema>;

export const contextStateSchema = z
  .object({
    round: roundDtoSchema.nullable(),
    epic4: epic4ContextSchema.nullable().optional(),
    me: z.object({
      participantId: z.uuid(),
      role: z.enum(['HOST', 'GUEST']),
      inRound: z.boolean(),
      // v0.5.0 additive field; optional so a BE without it still parses (§6.9).
      participation: z.enum(['ROSTER', 'INCLUDED', 'EXCLUDED', 'WAITING']).nullable().optional(),
      waitingReason: z.enum(['JOINED_DURING_ROUND', 'NOT_SUBMITTED_WHEN_PROCEEDED']).nullable(),
    }),
    status: contextStatusSchema.nullable(),
    myCriteria: myCriteriaDtoSchema.nullable(),
    deck: masterDeckSchema.nullable(),
  })
  .superRefine((state, ctx) => {
    const { participation } = state.me;
    const invalid =
      (participation !== undefined &&
        (!state.round
          ? participation !== null
          : participation === null ||
            state.me.inRound !== (participation === 'ROSTER' || participation === 'INCLUDED'))) ||
      (!state.round
        ? state.status !== null ||
          state.myCriteria !== null ||
          state.deck !== null ||
          state.me.inRound ||
          state.me.waitingReason !== null
        : state.round.phase === 'CANCELLED' ||
          !state.status ||
          state.status.round.roundNo !== state.round.roundNo ||
          state.status.round.phase !== state.round.phase ||
          state.me.inRound !==
            state.status.participants.some((p) => p.participantId === state.me.participantId) ||
          (state.me.inRound
            ? state.me.waitingReason !== null
            : state.me.waitingReason === null ||
              state.myCriteria !== null ||
              state.deck !== null) ||
          (state.deck !== null &&
            (![
              'DECK_READY',
              'VOTING',
              'FINALIZING',
              'TIE_ROULETTE',
              'RESOLVED',
              'NO_POSITIVE',
            ].includes(state.round.phase) ||
              state.deck.roundNo !== state.round.roundNo)) ||
          (state.me.inRound && state.round.phase === 'DECK_READY' && state.deck === null));
    if (invalid) ctx.addIssue({ code: 'custom', message: 'Inconsistent round recovery state.' });
  }) satisfies z.ZodType<ContextStateDto>;

export const myCriteriaResponseSchema = z.object({
  criteria: myCriteriaDtoSchema.nullable(),
  canCopyPreviousCriteria: z.boolean().optional(),
});
export const savedCriteriaResponseSchema = z.object({ criteria: myCriteriaDtoSchema });
export const deckResponseSchema = z.object({ deck: masterDeckSchema });
// Generate succeeds for a room Host outside the round without disclosing the deck (§6.8).
// GET /deck and deck:ready still require a real deck for included participants.
export const generateDeckResponseSchema = z.object({ deck: masterDeckSchema.nullable() });

export const contextStartedSchema = z.object({ status: contextStatusSchema });
export const contextStatusChangedSchema = z.object({
  status: contextStatusSchema,
  lastEvent: z.object({
    type: z.enum([
      'CRITERIA_SAVED',
      'CRITERIA_SUBMITTED',
      'PARTICIPANT_DISCONNECTED',
      'PARTICIPANT_RECONNECTED',
      'PARTICIPANT_LEFT',
      'HOST_CHANGED',
      'PENDING_EXCLUDED',
      'ROUND_REOPENED',
      'DECK_READY',
    ]),
    participantId: z.uuid().optional(),
    nickname: z.string().optional(),
    newHostParticipantId: z.uuid().optional(),
  }),
}) satisfies z.ZodType<ContextStatusChangedPayload>;
export const roundEventSchema = z.object({ roundNo: z.number().int().positive() });
export const deckFailedSchema = roundEventSchema.extend({
  error: z.object({
    code: z.enum(['GENERATION_FAILED', 'CATALOG_UNAVAILABLE']),
    message: z.string(),
  }),
});
