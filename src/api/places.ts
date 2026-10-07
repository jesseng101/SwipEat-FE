import { z } from 'zod';
import type { ReferencePoint } from './types';
import { referencePointSchema } from '../lib/validation';

export const PHOTON_URL = 'https://photon.komoot.io/api/';
const responseSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(z.unknown()),
});
const featureSchema = z.object({
  type: z.literal('Feature'),
  geometry: z.object({ type: z.literal('Point'), coordinates: z.tuple([z.number(), z.number()]) }),
  properties: z.object({
    name: z.string().optional(),
    street: z.string().optional(),
    housenumber: z.string().optional(),
    district: z.string().optional(),
    city: z.string().optional(),
  }),
});

/** Photon uses GeoJSON [longitude, latitude], unlike our reference point DTO. */
export function parsePlaces(payload: unknown): ReferencePoint[] {
  const response = responseSchema.parse(payload);
  const places: ReferencePoint[] = [];
  const seen = new Set<string>();
  for (const feature of response.features) {
    const parsed = featureSchema.safeParse(feature);
    if (!parsed.success) continue;
    const { properties, geometry } = parsed.data;
    const address = [properties.housenumber, properties.street].filter(Boolean).join(' ');
    if (!properties.name?.trim() && !address.trim()) continue;
    const parts = [properties.name, address, properties.district, properties.city]
      .map((part) => part?.trim())
      .filter((part): part is string => Boolean(part));
    const point = referencePointSchema.safeParse({
      lng: geometry.coordinates[0],
      lat: geometry.coordinates[1],
      label: [...new Set(parts)].join(', '),
    });
    if (!point.success) continue;
    const key = JSON.stringify(point.data);
    if (!seen.has(key)) {
      seen.add(key);
      places.push(point.data);
    }
    if (places.length === 5) break;
  }
  return places;
}

/** Public place search; never attach a room participant token. */
export async function searchPlaces(query: string, signal: AbortSignal): Promise<ReferencePoint[]> {
  if (!query.trim()) return [];
  const url = new URL(PHOTON_URL);
  url.search = new URLSearchParams({
    q: query.trim(),
    lat: '10.77',
    lon: '106.66',
    limit: '5',
  }).toString();
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 10_000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error('Place search unavailable.');
    return parsePlaces(await response.json());
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}
