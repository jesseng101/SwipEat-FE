import { describe, expect, it } from 'vitest';

import {
  contextParticipantId,
  criteriaFixture,
  deckFixture,
  optionsFixture,
  stateFixture,
  statusFixture,
} from '../test/context-fixtures';
import {
  contextOptionsSchema,
  contextStartedSchema,
  contextStateSchema,
  contextStatusChangedSchema,
  contextStatusSchema,
  deckFailedSchema,
  deckResponseSchema,
  generateDeckResponseSchema,
  masterDeckSchema,
  myCriteriaDtoSchema,
  myCriteriaResponseSchema,
  savedCriteriaResponseSchema,
} from './context-schemas';

describe('Epic 2 response/event schemas', () => {
  it('accepts a null Generate deck but rejects it for GET /deck (contract v0.4.2)', () => {
    expect(generateDeckResponseSchema.parse({ deck: null })).toEqual({ deck: null });
    expect(generateDeckResponseSchema.parse({ deck: deckFixture() })).toEqual({
      deck: deckFixture(),
    });
    expect(deckResponseSchema.safeParse({ deck: null }).success).toBe(false);
    expect(generateDeckResponseSchema.safeParse({}).success).toBe(false);
    expect(generateDeckResponseSchema.safeParse({ deck: {} }).success).toBe(false);
  });
  it('rejects inconsistent deck size, repeated ids and non-sequential ranks', () => {
    const deck = deckFixture();
    expect(masterDeckSchema.safeParse({ ...deck, size: 2 }).success).toBe(false);
    expect(
      masterDeckSchema.safeParse({
        ...deck,
        size: 2,
        places: [deck.places[0], { ...deck.places[0], rank: 2 }],
      }).success,
    ).toBe(false);
    expect(
      masterDeckSchema.safeParse({ ...deck, places: [{ ...deck.places[0], rank: 2 }] }).success,
    ).toBe(false);
  });
  it('accepts unfinished drafts and supported dietary/allergy codes', () => {
    expect(
      myCriteriaDtoSchema.parse(
        criteriaFixture({
          radiusKm: null,
          budget: null,
          cuisines: [],
          dietary: ['GLUTEN_FREE'],
          allergies: ['WHEAT', 'CRUSTACEAN_SHELLFISH'],
        }),
      ),
    ).toMatchObject({ radiusKm: null });
    expect(myCriteriaResponseSchema.parse({ criteria: null })).toEqual({ criteria: null });
    expect(savedCriteriaResponseSchema.safeParse({ criteria: null }).success).toBe(false);
  });

  it.each([2, 8, '5', -1])('rejects unsupported radius %s', (radiusKm) => {
    expect(myCriteriaDtoSchema.safeParse({ ...criteriaFixture(), radiusKm }).success).toBe(false);
  });

  it('accepts independent progress and grace-period status', () => {
    const status = statusFixture();
    status.participants[0]!.criteriaStatus = 'SUBMITTED';
    status.participants[0]!.connectionStatus = 'GRACE_PERIOD';
    expect(contextStatusSchema.parse(status).participants[0]).toMatchObject({
      criteriaStatus: 'SUBMITTED',
      connectionStatus: 'GRACE_PERIOD',
    });
  });

  it('keeps only the contract fields in public status and deck snapshots', () => {
    const status = statusFixture();
    const parsed = contextStatusSchema.parse({
      ...status,
      secret: 'unexpected',
      participants: [
        { ...status.participants[0], criteria: criteriaFixture(), participantToken: 'unexpected' },
      ],
    });
    expect(parsed).not.toHaveProperty('secret');
    expect(parsed.participants[0]).not.toHaveProperty('criteria');
    expect(parsed.participants[0]).not.toHaveProperty('participantToken');
    const deck = deckFixture();
    const snapshot = masterDeckSchema.parse({
      ...deck,
      places: [{ ...deck.places[0], score: 42 }],
    });
    expect(snapshot.places[0]).not.toHaveProperty('score');
  });

  it('accepts waiting members without their criteria or a deck', () => {
    const state = stateFixture({
      me: {
        participantId: contextParticipantId,
        role: 'GUEST',
        inRound: false,
        waitingReason: 'NOT_SUBMITTED_WHEN_PROCEEDED',
      },
      myCriteria: null,
    });
    state.status!.participants = [];
    expect(contextStateSchema.parse(state).me.inRound).toBe(false);
  });

  it('accepts an optional me.participation consistent with inRound (v0.5.0)', () => {
    const state = stateFixture();
    expect(contextStateSchema.parse(state).me.participation).toBeUndefined();
    state.me.participation = 'INCLUDED';
    expect(contextStateSchema.safeParse(state).success).toBe(true);
    state.me.participation = 'EXCLUDED';
    expect(contextStateSchema.safeParse(state).success).toBe(false);
    state.me.participation = null;
    expect(contextStateSchema.safeParse(state).success).toBe(false);
  });

  it('rejects a recovery response containing another round’s deck or private data for a waiting member', () => {
    const state = stateFixture();
    state.deck = deckFixture();
    state.deck.roundNo = 2;
    expect(contextStateSchema.safeParse(state).success).toBe(false);
    state.deck = null;
    state.me.inRound = false;
    state.me.waitingReason = 'JOINED_DURING_ROUND';
    state.status!.participants = [];
    expect(contextStateSchema.safeParse(state).success).toBe(false);
  });

  it('accepts a deck snapshot with null optional values and a relative photo URL', () => {
    expect(deckResponseSchema.parse({ deck: deckFixture() }).deck.places[0]).toMatchObject({
      photoUrl: '/favicon.svg',
      priceLevel: null,
      rating: null,
      menuUrl: null,
    });
    expect(masterDeckSchema.safeParse({ ...deckFixture(), size: 0, places: [] }).success).toBe(
      false,
    );
    expect(masterDeckSchema.safeParse({ ...deckFixture(), size: 21 }).success).toBe(false);
  });

  it('validates known socket shapes, allowing Host transfer metadata', () => {
    expect(contextStartedSchema.safeParse({ status: statusFixture() }).success).toBe(true);
    expect(
      contextStatusChangedSchema.safeParse({
        status: statusFixture(),
        lastEvent: {
          type: 'HOST_CHANGED',
          newHostParticipantId: contextParticipantId,
        },
      }).success,
    ).toBe(true);
    expect(
      deckFailedSchema.safeParse({
        roundNo: 1,
        error: { code: 'GENERATION_FAILED', message: 'Safe error' },
      }).success,
    ).toBe(true);
    expect(
      contextStatusChangedSchema.safeParse({
        status: statusFixture(),
        lastEvent: { type: 'MADE_UP' },
      }).success,
    ).toBe(false);
  });

  it('rejects missing recovery and options fields rather than inventing defaults', () => {
    expect(contextStateSchema.safeParse({ ...stateFixture(), me: undefined }).success).toBe(false);
    expect(
      contextOptionsSchema.safeParse({ ...optionsFixture(), minSubmissions: undefined }).success,
    ).toBe(false);
  });
});
