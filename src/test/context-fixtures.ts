import type {
  ContextOptionsDto,
  ContextStateDto,
  ContextStatusDto,
  CriteriaInput,
  MasterDeckDto,
  MyCriteriaDto,
} from '../api/types';

export const contextParticipantId = '00000000-0000-4000-8000-000000000001';
export const contextToken = 'mock-token-FIVE00-1';
export const criteriaInput: CriteriaInput = {
  radiusKm: 3,
  budget: 'NO_PREFERENCE',
  cuisines: ['NO_PREFERENCE'],
  dietary: [],
  allergies: [],
};

export function criteriaFixture(overrides: Partial<MyCriteriaDto> = {}): MyCriteriaDto {
  return {
    ...criteriaInput,
    cuisines: [...criteriaInput.cuisines],
    dietary: [],
    allergies: [],
    status: 'DRAFT',
    version: 1,
    submittedAt: null,
    updatedAt: '2026-10-14T08:00:00.000Z',
    ...overrides,
  };
}
export function statusFixture(overrides: Partial<ContextStatusDto> = {}): ContextStatusDto {
  return {
    round: { roundNo: 1, phase: 'COLLECTING', startedAt: '2026-10-14T08:00:00.000Z' },
    participants: [
      {
        participantId: contextParticipantId,
        nickname: 'Thy',
        role: 'HOST',
        criteriaStatus: 'DRAFT',
        connectionStatus: 'CONNECTED',
      },
    ],
    totalCount: 1,
    submittedCount: 0,
    pendingCount: 1,
    canGenerate: false,
    requiresConfirmation: false,
    blockingReason: 'TOO_FEW_PARTICIPANTS',
    ...overrides,
  };
}
export function stateFixture(overrides: Partial<ContextStateDto> = {}): ContextStateDto {
  const status = statusFixture();
  return {
    round: status.round,
    me: { participantId: contextParticipantId, role: 'HOST', inRound: true, waitingReason: null },
    status,
    myCriteria: criteriaFixture(),
    deck: null,
    ...overrides,
  };
}
export function deckFixture(): MasterDeckDto {
  return {
    roundNo: 1,
    generatedAt: '2026-10-14T08:10:00.000Z',
    effectiveRadiusKm: 3,
    size: 1,
    places: [
      {
        rank: 1,
        placeId: 'mock-place-001',
        name: 'Demo place',
        photoUrl: '/favicon.svg',
        address: 'Demo address',
        latitude: 10.77,
        longitude: 106.66,
        cuisineTags: ['VIETNAMESE'],
        priceLevel: null,
        rating: null,
        menuPreview: 'Demo menu',
        menuUrl: null,
        dietarySupportTags: [],
        allergenAccommodationTags: [],
        distanceKm: 0.5,
        metadataSource: 'MOCK_FIXTURE',
      },
    ],
  };
}
export function optionsFixture(): ContextOptionsDto {
  return {
    radiusKm: [{ value: 3, label: '3 km' }],
    budget: [{ value: 'NO_PREFERENCE', label: 'No preference' }],
    cuisines: [{ value: 'NO_PREFERENCE', label: 'No preference' }],
    dietary: [],
    allergies: [],
    maxDeckSize: 20,
    minParticipants: 3,
    minSubmissions: 3,
  };
}
