import { describe, expect, it } from 'vitest';

import {
  participantVoteStatusSchema,
  votingEntrySchema,
  votingPlaceSnapshotSchema,
  votingRosterSchema,
} from './voting';

describe('voting API schemas', () => {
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

  it('validates a voting place snapshot', () => {
    const valid = {
      placeId: 'pl-1',
      rank: 1,
      name: 'Banh Mi Huynh Hoa',
      photoUrl: 'https://example.com/bm.jpg',
      image: 'https://example.com/bm.jpg',
      menuPreview: 'Banh mi dac biet',
      address: '26 Le Thi Rieng, D1',
      priceLevel: 'BUDGET',
      rating: 4.8,
      distanceKm: 0.8,
      estimatedDistance: 0.8,
    };
    expect(votingPlaceSnapshotSchema.parse(valid)).toEqual(valid);
  });

  it('validates full voting entry response', () => {
    const entry = {
      deckId: 'deck-123',
      deckVersion: 1,
      places: [
        {
          placeId: 'pl-1',
          rank: 1,
          name: 'Pho Hoa',
          photoUrl: 'https://example.com/pho.jpg',
          image: 'https://example.com/pho.jpg',
          menuPreview: 'Pho Bo',
          address: 'Pasteur, D3',
          priceLevel: 'MODERATE',
          rating: 4.5,
          distanceKm: 1.5,
          estimatedDistance: 1.5,
        },
      ],
      myStatus: 'PENDING',
      status: 'PENDING',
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
});
