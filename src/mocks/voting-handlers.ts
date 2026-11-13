import { delay, http, HttpResponse } from 'msw';
import { env } from '../config/env';
import { bearerToken, readBody, respond } from './http';
import { MockApiError } from './room-store';
import { mockContextStore } from './context-store';
import { mockVotingStore } from './voting-store';

const api = (suffix = '') => `${env.apiUrl}/api/v1/rooms/:roomCode/voting${suffix}`;
const codes: Record<string, number> = {
  NOT_ROUND_PARTICIPANT: 403,
  ROUND_NOT_READY: 409,
  DECK_INVALID: 409,
  DECK_MISMATCH: 409,
  INVALID_BALLOT: 422,
  ROOM_CLOSED: 410,
  ROOM_EXPIRED: 410,
  INTERNAL_ERROR: 500,
  INVALID_SESSION: 401,
  NOT_A_PARTICIPANT: 403,
  CONTEXT_NOT_STARTED: 409,
};
function execute(request: Request, code: string, action: () => Response | Promise<Response>) {
  return respond(
    request,
    () =>
      mockContextStore.run(async () => {
        const ctx = mockVotingStore.access(code, bearerToken(request));
        const forced = request.headers.get('x-swipeat-mock-error') ?? ctx.scenario.error;
        if (forced && codes[forced]) throw new MockApiError(forced, codes[forced]);
        return action();
      }),
    'choices',
    false,
  );
}
export const votingHandlers = [
  http.get(api(), ({ request, params }) =>
    execute(request, String(params.roomCode), () =>
      HttpResponse.json(mockVotingStore.entry(String(params.roomCode), bearerToken(request))),
    ),
  ),
  http.get(api('/status'), ({ request, params }) =>
    execute(request, String(params.roomCode), () =>
      HttpResponse.json(mockVotingStore.status(String(params.roomCode), bearerToken(request))),
    ),
  ),
  http.get(api('/ballot/me'), ({ request, params }) =>
    execute(request, String(params.roomCode), () =>
      HttpResponse.json(mockVotingStore.mine(String(params.roomCode), bearerToken(request))),
    ),
  ),
  http.post(api('/ballot'), async ({ request, params }) => {
    const code = String(params.roomCode);
    const response = await execute(request, code, async () => {
      const input = await readBody(request);
      const scenario = mockVotingStore.access(code, bearerToken(request)).scenario;
      if (scenario.timeout) return new HttpResponse(null, { status: 202 });
      const { status, result } = mockVotingStore.submit(code, bearerToken(request), input);
      return scenario.loseResponse
        ? new HttpResponse(null, { status: 202 })
        : HttpResponse.json(result, { status });
    });
    // Never hold the mock transaction/room lock while simulating an uncertain send.
    if (response.status === 202) {
      await delay(11_000);
      return HttpResponse.error();
    }
    return response;
  }),
];
