import { describe, expect, it } from 'vitest';

import {
  participantVoteStatusSchema,
  votingEntrySchema,
  votingPlaceSnapshotSchema,
  votingRosterSchema,
  votingStatusSchema,
} from './voting';

describe('voting API schemas (Epic 3 Contract Alignment)', () => {
  it('validates a participant vote status', () => {
    const valid = {
      participantId: 'p-1',
      displayName: 'Alice',
      isHost: true,
      status: 'SUBMITTED',
    };
    expect(participantVoteStatusSchema.parse(valid)).toEqual(valid);
  });

  it('rejects invalid vote status values', () => {
    const invalid = {
      participantId: 'p-1',
      displayName: 'Alice',
      isHost: true,
      status: 'VOTED',
    };
    expect(() => participantVoteStatusSchema.parse(invalid)).toThrow();
  });

  it('validates a voting place snapshot without obsolete image or estimatedDistance', () => {
    const valid = {
      placeId: 'pl-1',
      rank: 1,
      name: 'Banh Mi Huynh Hoa',
      photoUrl: 'https://example.com/bm.jpg',
      menuPreview: 'Banh mi dac biet',
      address: '26 Le Thi Rieng, D1',
      priceLevel: 'BUDGET',
      rating: 4.8,
      distanceKm: 0.8,
    };
    expect(votingPlaceSnapshotSchema.parse(valid)).toEqual(valid);
  });

  it('requires photoUrl and distanceKm in votingPlaceSnapshotSchema', () => {
    const missingPhoto = {
      placeId: 'pl-1',
      rank: 1,
      name: 'Banh Mi',
      menuPreview: 'Banh mi',
      address: '26 Le Thi Rieng',
      priceLevel: 'BUDGET',
      rating: 4.8,
      distanceKm: 0.8,
    };
    expect(() => votingPlaceSnapshotSchema.parse(missingPhoto)).toThrow();

    const missingDistance = {
      placeId: 'pl-1',
      rank: 1,
      name: 'Banh Mi',
      photoUrl: 'https://example.com/bm.jpg',
      menuPreview: 'Banh mi',
      address: '26 Le Thi Rieng',
      priceLevel: 'BUDGET',
      rating: 4.8,
    };
    expect(() => votingPlaceSnapshotSchema.parse(missingDistance)).toThrow();
  });

  it('validates full voting entry response matching BE contract v0.2.x', () => {
    const entry = {
      roundId: '5e1d7c3a-0b2f-4c8e-9d61-0123456789ab',
      deckId: 'deck-123',
      deckVersion: 1,
      me: {
        participantId: 'p-1',
      },
      places: [
        {
          placeId: 'pl-1',
          rank: 1,
          name: 'Pho Hoa',
          photoUrl: 'https://example.com/pho.jpg',
          menuPreview: 'Pho Bo',
          address: 'Pasteur, D3',
          priceLevel: 'MODERATE',
          rating: 4.5,
          distanceKm: 1.5,
        },
      ],
      myStatus: 'PENDING',
      roster: [
        {
          participantId: 'p-1',
          displayName: 'Host User',
          isHost: true,
          status: 'PENDING',
        },
        {
          participantId: 'p-2',
          displayName: 'Guest User',
          isHost: false,
          status: 'SUBMITTED',
        },
      ],
    };

    expect(votingEntrySchema.parse(entry)).toEqual(entry);
    expect(votingRosterSchema.parse(entry.roster)).toHaveLength(2);
  });

  it('requires myStatus and deckVersion in votingEntrySchema', () => {
    const missingMyStatus = {
      roundId: 'round-1',
      deckId: 'deck-123',
      deckVersion: 1,
      me: { participantId: 'p-1' },
      places: [],
      roster: [],
    };
    expect(() => votingEntrySchema.parse(missingMyStatus)).toThrow();

    const missingDeckVersion = {
      roundId: 'round-1',
      deckId: 'deck-123',
      me: { participantId: 'p-1' },
      places: [],
      myStatus: 'PENDING',
      roster: [],
    };
    expect(() => votingEntrySchema.parse(missingDeckVersion)).toThrow();
  });

  it('validates voting status response with roundId and updatedAt', () => {
    const statusPayload = {
      roundId: 'round-abc',
      roster: [
        {
          participantId: 'p-1',
          displayName: 'Host User',
          isHost: true,
          status: 'SUBMITTED',
        },
      ],
      updatedAt: '2026-11-10T14:30:00.000Z',
    };

    expect(votingStatusSchema.parse(statusPayload)).toEqual(statusPayload);
  });

  it('rejects voting status missing required roundId or updatedAt', () => {
    const missingRoundId = {
      roster: [],
      updatedAt: '2026-11-10T14:30:00.000Z',
    };
    expect(() => votingStatusSchema.parse(missingRoundId)).toThrow();

    const missingUpdatedAt = {
      roundId: 'round-1',
      roster: [],
    };
    expect(() => votingStatusSchema.parse(missingUpdatedAt)).toThrow();
  });

  it('rejects voting status with invalid ISO datetime updatedAt', () => {
    const invalidFormats = [
      'not-a-datetime',
      '2026-11-99',
      '',
      '1234567890',
      '2026-11-10 14:30:00',
    ];

    for (const invalidUpdatedAt of invalidFormats) {
      expect(() =>
        votingStatusSchema.parse({
          roundId: 'round-1',
          roster: [],
          updatedAt: invalidUpdatedAt,
        }),
      ).toThrow();
    }
  });

  it('accepts valid ISO datetime formats for updatedAt in voting status', () => {
    const validFormats = [
      '2026-11-10T14:30:00.000Z',
      '2026-11-10T14:30:00Z',
    ];

    for (const validUpdatedAt of validFormats) {
      const parsed = votingStatusSchema.parse({
        roundId: 'round-1',
        roster: [],
        updatedAt: validUpdatedAt,
      });
      expect(parsed.updatedAt).toBe(validUpdatedAt);
    }
  });

  it('rejects voting entry missing required roundId or me', () => {
    const missingRoundId = {
      deckId: 'deck-123',
      deckVersion: 1,
      me: { participantId: 'p-1' },
      places: [],
      myStatus: 'PENDING',
      roster: [],
    };
    expect(() => votingEntrySchema.parse(missingRoundId)).toThrow();

    const missingMe = {
      roundId: 'round-1',
      deckId: 'deck-123',
      deckVersion: 1,
      places: [],
      myStatus: 'PENDING',
      roster: [],
    };
    expect(() => votingEntrySchema.parse(missingMe)).toThrow();
  });
});
