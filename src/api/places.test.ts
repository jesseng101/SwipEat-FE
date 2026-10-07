import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { presetPlaces } from '../data/preset-places';
import { referencePointSchema } from '../lib/validation';
import { server } from '../mocks/server';
import { parsePlaces, PHOTON_URL, searchPlaces } from './places';

const feature = (
  coordinates: unknown = [106.658, 10.7725],
  properties: unknown = {
    name: 'HCMUT',
    street: 'Lý Thường Kiệt',
    housenumber: '268',
    city: 'HCM',
  },
) => ({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties });
const collection = (features: unknown[]) => ({ type: 'FeatureCollection', features });
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Photon place search', () => {
  it('maps longitude/latitude correctly and deduplicates formatted labels', () => {
    expect(parsePlaces(collection([feature(), feature()]))).toEqual([
      { lat: 10.7725, lng: 106.658, label: 'HCMUT, 268 Lý Thường Kiệt, HCM' },
    ]);
    expect(
      parsePlaces(collection([feature([106, 10], { street: 'Road', housenumber: '12' })]))[0]
        ?.label,
    ).toBe('12 Road');
  });
  it('skips malformed, out-of-range, unnamed or overlong places while keeping good results', () => {
    expect(
      parsePlaces(
        collection([
          null,
          feature([106, 200]),
          feature(['106', 10]),
          feature([106, 10], {}),
          feature([106, 10], { name: 'x'.repeat(256) }),
          feature(),
        ]),
      ),
    ).toHaveLength(1);
    expect(parsePlaces(collection([]))).toEqual([]);
    expect(() => parsePlaces({ features: [] })).toThrow();
  });
  it('limits to five usable places and validates all five verified presets', () => {
    expect(
      parsePlaces(
        collection(
          Array.from({ length: 8 }, (_, i) => feature([106 + i, 10], { name: `Place ${i}` })),
        ),
      ),
    ).toHaveLength(5);
    expect(presetPlaces).toHaveLength(5);
    for (const place of presetPlaces)
      expect(referencePointSchema.safeParse(place).success).toBe(true);
  });
  it('encodes query text, applies the specified bias/limit and sends no authorization', async () => {
    server.use(
      http.get(PHOTON_URL, ({ request }) => {
        const params = new URL(request.url).searchParams;
        expect(params.get('q')).toBe('Bách khoa & cafe');
        expect(params.get('lat')).toBe('10.77');
        expect(params.get('lon')).toBe('106.66');
        expect(params.get('limit')).toBe('5');
        expect(request.headers.has('authorization')).toBe(false);
        return HttpResponse.json(collection([feature()]));
      }),
    );
    expect(await searchPlaces(' Bách khoa & cafe ', new AbortController().signal)).toHaveLength(1);
  });
  it('avoids requests for blank queries and surfaces HTTP, malformed and network failures', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    expect(await searchPlaces('  ', new AbortController().signal)).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    for (const response of [
      new Response('Unavailable', { status: 503 }),
      HttpResponse.json({}),
      HttpResponse.error(),
    ]) {
      server.use(http.get(PHOTON_URL, () => response));
      await expect(searchPlaces('HCMUT', new AbortController().signal)).rejects.toThrow();
    }
  });
  it('propagates cancellation and aborts a hung search after ten seconds', async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        }),
    );
    const controller = new AbortController();
    const cancelled = searchPlaces('HCMUT', controller.signal);
    const cancelledCheck = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await cancelledCheck;
    const timedOut = searchPlaces('HCMUT', new AbortController().signal);
    const timeoutCheck = expect(timedOut).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(10_000);
    await timeoutCheck;
    expect(vi.getTimerCount()).toBe(0);
  });
});
