import type {
  AcceptedBallotDto,
  SubmitBallotBody,
  VotingEntryDto,
  VotingStatusDto,
} from '../api/types';
export const votingRoundId = '11111111-1111-4111-8111-111111111111';
export const votingDeckId = '22222222-2222-4222-8222-222222222222';
export const votingParticipantId = '00000000-0000-4000-8000-000000000101';
export function votingEntry(size = 12): VotingEntryDto {
  return {
    roundId: votingRoundId,
    deckId: votingDeckId,
    deckVersion: 1,
    me: { participantId: votingParticipantId },
    places: Array.from({ length: size }, (_, i) => ({
      placeId: `place-${i + 1}`,
      rank: i + 1,
      name: `Place ${i + 1}`,
      photoUrl: '/favicon.svg',
      menuPreview: 'Menu',
      address: 'Address',
      priceLevel: null,
      rating: null,
      distanceKm: 1,
    })),
    myStatus: 'PENDING',
    roster: [
      { participantId: votingParticipantId, displayName: 'Thy', isHost: true, status: 'PENDING' },
    ],
  };
}
export function votingStatus(entry = votingEntry()): VotingStatusDto {
  return { roundId: entry.roundId, roster: entry.roster, updatedAt: '2026-11-11T00:00:00.000Z' };
}
export function ballotBody(entry = votingEntry()): SubmitBallotBody {
  return {
    roundId: entry.roundId,
    deckId: entry.deckId,
    deckVersion: entry.deckVersion,
    choices: entry.places.map((p) => ({ placeId: p.placeId, decision: 'PASS' })),
    superLikePlaceId: null,
  };
}
export function acceptedBallot(entry = votingEntry()): AcceptedBallotDto {
  return {
    ...ballotBody(entry),
    ballotId: '33333333-3333-4333-8333-333333333333',
    acceptedAt: '2026-11-11T00:00:00.000Z',
  };
}
