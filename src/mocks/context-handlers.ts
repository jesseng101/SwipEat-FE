import { delay, http, HttpResponse } from 'msw';

import { env } from '../config/env';
import { mockContextOptions } from './context-fixtures';
import { mockContextStore, type MockGeneration } from './context-store';
import { mockResultState } from './result-store';
import { bearerToken, readBody, respond } from './http';

const api = (path: string) => `${env.apiUrl}/api/v1${path}`;
const base = '/rooms/:roomCode';
const execute = (request: Request, action: () => Response | Promise<Response>) =>
  respond(request, () => mockContextStore.run(action), 'radiusKm');

export const contextHandlers = [
  http.get(api('/context/options'), ({ request }) =>
    execute(request, () => HttpResponse.json(mockContextOptions)),
  ),
  http.post(api(`${base}/context/start`), ({ request, params }) =>
    execute(request, async () => {
      const result = mockContextStore.start(String(params.roomCode), bearerToken(request));
      await readBody(request);
      return HttpResponse.json(result.state, { status: result.created ? 201 : 200 });
    }),
  ),
  http.post(api(`${base}/context/cancel`), ({ request, params }) =>
    execute(request, async () => {
      mockContextStore.cancel(String(params.roomCode), bearerToken(request));
      await readBody(request);
      return new HttpResponse(null, { status: 204 });
    }),
  ),
  http.get(api(`${base}/context/criteria/me`), ({ request, params }) =>
    execute(request, () =>
      HttpResponse.json({
        criteria: mockContextStore.criteria(String(params.roomCode), bearerToken(request)),
      }),
    ),
  ),
  http.put(api(`${base}/context/criteria/me`), ({ request, params }) =>
    execute(request, async () => {
      mockContextStore.access(String(params.roomCode), bearerToken(request), true, false, true);
      const criteria = mockContextStore.save(
        String(params.roomCode),
        bearerToken(request),
        await readBody(request),
        false,
      );
      return HttpResponse.json({ criteria });
    }),
  ),
  http.post(api(`${base}/context/criteria/me/submit`), ({ request, params }) =>
    execute(request, async () => {
      mockContextStore.access(String(params.roomCode), bearerToken(request), true, false, true);
      const criteria = mockContextStore.save(
        String(params.roomCode),
        bearerToken(request),
        await readBody(request),
        true,
      );
      return HttpResponse.json({ criteria });
    }),
  ),
  http.get(api(`${base}/context/status`), ({ request, params }) =>
    execute(request, () =>
      HttpResponse.json(mockContextStore.status(String(params.roomCode), bearerToken(request))),
    ),
  ),
  http.get(api(`${base}/context/state`), ({ request, params }) =>
    execute(request, () => {
      const code = String(params.roomCode);
      const token = bearerToken(request);
      const state = mockContextStore.state(code, token);
      const mock = mockResultState(code, token, state);
      return HttpResponse.json(
        mock?.context ?? {
          ...state,
          round: state.round && {
            ...state.round,
            roundId: `${code}:${state.round.startedAt}`,
            roomStateVersion: 0,
          },
        },
      );
    }),
  ),
  http.get(api(`${base}/deck`), ({ request, params }) =>
    execute(request, () =>
      HttpResponse.json({
        deck: mockContextStore.deck(String(params.roomCode), bearerToken(request)),
      }),
    ),
  ),
  http.post(api(`${base}/deck/generate`), async ({ request, params }) => {
    const code = String(params.roomCode);
    const token = bearerToken(request);
    const forced = request.headers.get('x-swipeat-mock-error');
    const failure =
      forced === 'GENERATION_FAILED' || forced === 'NO_MATCHING_PLACES' ? forced : undefined;
    let job: MockGeneration | undefined;
    const prepared = await respond(
      request,
      () =>
        mockContextStore.run(async () => {
          const result = await mockContextStore.beginGenerate(code, token, undefined, () =>
            readBody(request),
          );
          if ('existing' in result)
            return HttpResponse.json({ deck: mockContextStore.state(code, token).deck });
          job = result;
          return new HttpResponse(null, { status: 202 });
        }),
      'radiusKm',
      !failure,
    );
    if (!prepared.ok || !job) return prepared;
    const activeJob = job;
    // Separate transactions let another Host tab observe GENERATING.
    await delay(40);
    return respond(
      request,
      () =>
        mockContextStore.run(() => {
          const result = mockContextStore.finishGenerate(code, activeJob, failure);
          return 'deck' in result
            ? HttpResponse.json({ deck: mockContextStore.state(code, token).deck }, { status: 201 })
            : HttpResponse.json(
                { error: { code: result.error, message: 'Could not prepare places.' } },
                { status: result.status },
              );
        }),
      'radiusKm',
      false,
    );
  }),
];
