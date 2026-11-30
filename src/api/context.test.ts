import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { env } from '../config/env';
import { server } from '../mocks/server';
import {
  contextToken,
  criteriaFixture,
  criteriaInput,
  deckFixture,
  optionsFixture,
  stateFixture,
  statusFixture,
} from '../test/context-fixtures';
import { ApiError } from './client';
import {
  cancelContext,
  generateDeck,
  getContextOptions,
  getContextState,
  getContextStatus,
  getDeck,
  getMyCriteria,
  getMyCriteriaState,
  saveCriteriaDraft,
  startContext,
  submitCriteria,
} from './context';
import { copyPreviousCriteria } from './result';

const api = `${env.apiUrl}/api/v1`;
const room = '/rooms/FIVE00';

describe('Epic 4 copy criteria API contract', () => {
  it('reads an enveloped draft from the BE copy endpoint', async () => {
    const criteria = criteriaFixture({ status: 'DRAFT' });
    server.use(
      http.post(`${api}${room}/context/criteria/me/copy-previous`, ({ request }) => {
        expect(request.headers.get('Authorization')).toBe(`Bearer ${contextToken}`);
        return HttpResponse.json({ criteria });
      }),
    );
    await expect(copyPreviousCriteria('FIVE00', contextToken)).resolves.toEqual(criteria);
  });

  it('preserves eligibility on GET without changing criteria-only consumers', async () => {
    const response = { criteria: null, canCopyPreviousCriteria: true };
    server.use(http.get(`${api}${room}/context/criteria/me`, () => HttpResponse.json(response)));
    await expect(getMyCriteriaState('FIVE00', contextToken)).resolves.toEqual(response);
    await expect(getMyCriteria('FIVE00', contextToken)).resolves.toBeNull();
  });
});

describe('Epic 2 API functions', () => {
  it('sends only criteria input fields when editing a saved DTO', async () => {
    server.use(
      http.put(`${api}${room}/context/criteria/me`, async ({ request }) => {
        expect(await request.json()).toEqual(criteriaInput);
        return HttpResponse.json({ criteria: criteriaFixture() });
      }),
    );
    await expect(saveCriteriaDraft('FIVE00', contextToken, criteriaFixture())).resolves.toEqual(
      criteriaFixture(),
    );
  });
  it('loads public options without sending a participant token', async () => {
    const options = optionsFixture();
    server.use(
      http.get(`${api}/context/options`, ({ request }) => {
        expect(request.headers.has('Authorization')).toBe(false);
        return HttpResponse.json(options);
      }),
    );
    await expect(getContextOptions()).resolves.toEqual(options);
  });

  it.each([
    [
      'start',
      'POST',
      '/context/start',
      () => startContext(' five00 ', contextToken),
      () => stateFixture(),
    ],
    [
      'my criteria',
      'GET',
      '/context/criteria/me',
      () => getMyCriteria('FIVE00', contextToken),
      () => ({ criteria: criteriaFixture() }),
    ],
    [
      'save draft',
      'PUT',
      '/context/criteria/me',
      () => saveCriteriaDraft('FIVE00', contextToken, criteriaInput),
      () => ({ criteria: criteriaFixture() }),
    ],
    [
      'submit',
      'POST',
      '/context/criteria/me/submit',
      () => submitCriteria('FIVE00', contextToken, criteriaInput),
      () => ({
        criteria: criteriaFixture({ status: 'SUBMITTED', submittedAt: '2026-10-14T08:00:00.000Z' }),
      }),
    ],
    [
      'group status',
      'GET',
      '/context/status',
      () => getContextStatus('FIVE00', contextToken),
      () => statusFixture(),
    ],
    [
      'generate',
      'POST',
      '/deck/generate',
      () => generateDeck('FIVE00', contextToken, { proceedWithSubmittedOnly: true }),
      () => ({ deck: deckFixture() }),
    ],
    [
      'recovery',
      'GET',
      '/context/state',
      () => getContextState('FIVE00', contextToken),
      () => stateFixture(),
    ],
    [
      'deck',
      'GET',
      '/deck',
      () => getDeck('FIVE00', contextToken),
      () => ({ deck: deckFixture() }),
    ],
  ] as const)(
    '%s uses the contract method, path, auth and response wrapper',
    async (_name, method, suffix, call, payload) => {
      const seen = vi.fn();
      server.use(
        http.all(`${api}${room}${suffix}`, async ({ request }) => {
          seen();
          expect(request.method).toBe(method);
          expect(request.headers.get('Authorization')).toBe(`Bearer ${contextToken}`);
          if (method === 'PUT' || suffix.endsWith('/submit')) {
            expect(request.headers.get('Content-Type')).toBe('application/json');
            expect(await request.json()).toEqual(criteriaInput);
          } else if (suffix === '/deck/generate') {
            expect(await request.json()).toEqual({ proceedWithSubmittedOnly: true });
          } else {
            expect(request.headers.has('Content-Type')).toBe(false);
            expect(await request.text()).toBe('');
          }
          return HttpResponse.json(payload(), { status: suffix.endsWith('/start') ? 201 : 200 });
        }),
      );
      const result = await call();
      const response = payload();
      expect(result).toEqual(
        'round' in response
          ? response
          : 'criteria' in response
            ? response.criteria
            : 'deck' in response
              ? response.deck
              : response,
      );
      expect(seen).toHaveBeenCalledOnce();
    },
  );

  it('accepts no saved criteria and a cancelled/no-round recovery state', async () => {
    server.use(
      http.get(`${api}${room}/context/criteria/me`, () => HttpResponse.json({ criteria: null })),
      http.get(`${api}${room}/context/state`, () =>
        HttpResponse.json(
          stateFixture({
            round: null,
            status: null,
            myCriteria: null,
            me: {
              participantId: stateFixture().me.participantId,
              role: 'HOST',
              inRound: false,
              waitingReason: null,
            },
          }),
        ),
      ),
    );
    await expect(getMyCriteria('FIVE00', contextToken)).resolves.toBeNull();
    expect((await getContextState('FIVE00', contextToken)).round).toBeNull();
  });

  it('handles Cancel 204 without reading JSON or sending a body', async () => {
    server.use(
      http.post(`${api}${room}/context/cancel`, async ({ request }) => {
        expect(request.headers.get('Authorization')).toBe(`Bearer ${contextToken}`);
        expect(await request.text()).toBe('');
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await expect(cancelContext('FIVE00', contextToken)).resolves.toBeUndefined();
  });

  it('keeps CONTEXT_NOT_STARTED for the Cancel UI to interpret', async () => {
    server.use(
      http.post(`${api}${room}/context/cancel`, () =>
        HttpResponse.json(
          {
            error: {
              code: 'CONTEXT_NOT_STARTED',
              message: 'Already cancelled.',
            },
          },
          { status: 409 },
        ),
      ),
    );
    await expect(cancelContext('FIVE00', contextToken)).rejects.toMatchObject({
      code: 'CONTEXT_NOT_STARTED',
      status: 409,
    });
  });

  it('omits the optional generation body when all participants have submitted', async () => {
    server.use(
      http.post(`${api}${room}/deck/generate`, async ({ request }) => {
        expect(await request.text()).toBe('');
        expect(request.headers.has('Content-Type')).toBe(false);
        return HttpResponse.json({ deck: deckFixture() }, { status: 201 });
      }),
    );
    await expect(generateDeck('FIVE00', contextToken)).resolves.toEqual(deckFixture());
  });

  it.each([200, 201])(
    'accepts Generate %s with a null deck for a Host outside the round',
    async (status) => {
      server.use(
        http.post(`${api}${room}/deck/generate`, () =>
          HttpResponse.json({ deck: null }, { status }),
        ),
      );
      await expect(generateDeck('FIVE00', contextToken)).resolves.toBeNull();
    },
  );

  it.each([
    ['CONFIRMATION_REQUIRED', 409],
    ['NO_MATCHING_PLACES', 422],
    ['GENERATION_FAILED', 503],
  ] as const)(
    'preserves %s instead of treating it as a successful empty deck',
    async (code, status) => {
      server.use(
        http.post(`${api}${room}/deck/generate`, () =>
          HttpResponse.json(
            { error: { code, message: 'Server text is not UI copy.' } },
            { status },
          ),
        ),
      );
      await expect(generateDeck('FIVE00', contextToken)).rejects.toMatchObject({ code, status });
    },
  );

  it('preserves field/rule details returned by validation', async () => {
    const details = [
      { field: 'radiusKm', rule: 'required' },
      { field: 'allergies', rule: 'unsupported_value' },
    ];
    server.use(
      http.post(`${api}${room}/context/criteria/me/submit`, () =>
        HttpResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: 'Choose a radius.', details } },
          { status: 400 },
        ),
      ),
    );
    await expect(submitCriteria('FIVE00', contextToken, criteriaInput)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details,
    });
  });

  it.each([
    [
      'state missing me',
      '/context/state',
      () => getContextState('FIVE00', contextToken),
      { round: null },
    ],
    [
      'null saved criteria',
      '/context/criteria/me',
      () => saveCriteriaDraft('FIVE00', contextToken, criteriaInput),
      { criteria: null },
    ],
    ['unwrapped deck', '/deck', () => getDeck('FIVE00', contextToken), deckFixture()],
    ['null GET deck', '/deck', () => getDeck('FIVE00', contextToken), { deck: null }],
  ] as const)('rejects malformed success: %s', async (_name, suffix, call, body) => {
    server.use(http.all(`${api}${room}${suffix}`, () => HttpResponse.json(body)));
    await expect(call()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('rejects an invalid path before fetching and propagates cancellation', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      await expect(async () => getContextState('AB/123', contextToken)).rejects.toBeInstanceOf(
        ApiError,
      );
      expect(fetchSpy).not.toHaveBeenCalled();
      const controller = new AbortController();
      controller.abort();
      await expect(
        getContextState('FIVE00', contextToken, controller.signal),
      ).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
