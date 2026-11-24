import { http, HttpResponse } from 'msw';

import { env } from '../config/env';
import { mockContextStore } from './context-store';
import { bearerToken, respond } from './http';
import { mockResultState } from './result-store';
import { MockApiError } from './room-store';

export const resultHandlers = [
  http.get(`${env.apiUrl}/api/v1/rooms/:roomCode/round/result`, ({ request, params }) =>
    respond(request, () => {
      const code = String(params.roomCode);
      const token = bearerToken(request);
      const state = mockContextStore.state(code, token);
      if (!state.round) throw new MockApiError('CONTEXT_NOT_STARTED', 409);
      const mock = mockResultState(code, token, state);
      return HttpResponse.json(
        mock?.result ?? {
          roundId: `${code}:${state.round.startedAt}`,
          roomStateVersion: 0,
          phase: state.round.phase,
        },
      );
    }),
  ),
];
