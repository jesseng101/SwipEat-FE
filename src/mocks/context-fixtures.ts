import { allergySchema, budgetSchema, cuisineSchema, dietarySchema } from '../api/context-schemas';
import type {
  ContextOptionsDto,
  CriteriaInput,
  DeckPlaceDto,
  MasterDeckDto,
  RoomDto,
} from '../api/types';

const labels: Record<string, string> = {
  NO_PREFERENCE: 'No preference',
  FAST_FOOD: 'Fast Food',
  BBQ_HOTPOT: 'BBQ/Hotpot',
  CAFE_DESSERT: 'Café & Dessert',
  GLUTEN_FREE: 'Gluten-Free',
  CRUSTACEAN_SHELLFISH: 'Crustacean Shellfish',
  TREE_NUTS: 'Tree Nuts',
};
const option = <T extends string>(value: T) => ({
  value,
  label: labels[value] ?? value[0] + value.slice(1).toLowerCase(),
});
export const mockContextOptions: ContextOptionsDto = {
  radiusKm: [1, 3, 5, 10, 15].map((value) => ({
    value: value as 1 | 3 | 5 | 10 | 15,
    label: `${value} km`,
  })),
  budget: budgetSchema.options.map(option),
  cuisines: ['NO_PREFERENCE' as const, ...cuisineSchema.options].map(option),
  dietary: dietarySchema.options.map(option),
  allergies: allergySchema.options.map(option),
  maxDeckSize: 20,
  minParticipants: 3,
  minSubmissions: 3,
};

/** Synthetic fixtures for FE development. This is not the real BE place catalog. */
export function buildMockDeck(
  room: RoomDto,
  roundNo: number,
  criteria: CriteriaInput[],
): MasterDeckDto | null {
  const radius = Math.min(
    ...criteria.map((c) => c.radiusKm!),
  ) as MasterDeckDto['effectiveRadiusKm'];
  const candidates = Array.from({ length: 24 }, (_, index) => {
    const offset = (index + 1) * 0.0005;
    const meters = ((offset * Math.PI) / 180) * 6_371_000;
    const place: DeckPlaceDto = {
      rank: 0,
      placeId: `mock-place-${String(index + 1).padStart(2, '0')}`,
      name: `Demo place ${index + 1}`,
      photoUrl: '/favicon.svg',
      address: 'Demo location near the reference point',
      latitude: room.referencePoint.lat + (room.referencePoint.lat > 89 ? -offset : offset),
      longitude: room.referencePoint.lng,
      cuisineTags: [cuisineSchema.options[index % cuisineSchema.options.length]!],
      priceLevel: (['BUDGET', 'MODERATE', 'PREMIUM'] as const)[index % 3]!,
      rating: 4.5 - (index % 4) / 10,
      menuPreview: 'Demo menu',
      menuUrl: null,
      dietarySupportTags: [
        ...(index % 3 === 0 ? (['VEGAN', 'VEGETARIAN'] as const) : []),
        ...(index % 4 === 0 ? (['HALAL'] as const) : []),
        ...(index % 2 === 0 ? (['GLUTEN_FREE'] as const) : []),
      ],
      allergenAccommodationTags: allergySchema.options.filter((a) => a !== 'SESAME'),
      distanceKm: Math.round(meters / 100) / 10,
      metadataSource: 'MOCK_FIXTURE',
    };
    const eligible =
      meters <= radius * 1000 &&
      criteria.every(
        (c) =>
          c.dietary.every((d) => place.dietarySupportTags.includes(d)) &&
          c.allergies.every((a) => place.allergenAccommodationTags.includes(a)),
      );
    const score = criteria.reduce(
      (sum, c) =>
        sum +
        Number(c.budget === place.priceLevel) +
        Number(c.cuisines.some((v) => v !== 'NO_PREFERENCE' && place.cuisineTags.includes(v))),
      0,
    );
    return { place, eligible, score, meters };
  })
    .filter((p) => p.eligible)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.place.rating! - a.place.rating! ||
        a.meters - b.meters ||
        (a.place.placeId < b.place.placeId ? -1 : 1),
    );
  const places = candidates.slice(0, 20).map(({ place }, index) => ({ ...place, rank: index + 1 }));
  return places.length
    ? {
        roundNo,
        generatedAt: new Date().toISOString(),
        effectiveRadiusKm: radius,
        size: places.length,
        places,
      }
    : null;
}
