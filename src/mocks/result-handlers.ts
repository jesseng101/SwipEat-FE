import { http, HttpResponse } from 'msw';

import { env } from '../config/env';
import { mockContextStore } from './context-store';
import { bearerToken, readBody, respond } from './http';
import { mockResultRoundSnapshot, mockResultState, setMockResult } from './result-store';
import { MockApiError } from './room-store';

export const resultHandlers = [
  http.post(`${env.apiUrl}/api/v1/rooms/:roomCode/round/force-finish`, ({ request, params }) =>
    respond(request, async () => {
      const code = String(params.roomCode);
      const token = bearerToken(request);
      const state = mockContextStore.state(code, token);
      if (state.me.role !== 'HOST') throw new MockApiError('NOT_HOST', 403);
      const mock = mockResultState(code, token, state);
      const body = await readBody(request);
      if (!body || typeof body !== 'object' || !('confirm' in body))
        throw new MockApiError('CONFIRMATION_REQUIRED', 409);
      if (body.confirm !== true) throw new MockApiError('VALIDATION_ERROR', 400);
      if (mock?.result && 'resultId' in mock.result) return HttpResponse.json(mock.result);
      if (mock?.result.phase !== 'VOTING') throw new MockApiError('INVALID_PHASE', 409);
      const progress = mock.context.epic4?.votingProgress;
      if (!progress || progress.acceptedCount < 2)
        throw new MockApiError('INSUFFICIENT_ACCEPTED_BALLOTS', 409);
      if (progress.pendingCount < 1) throw new MockApiError('INVALID_PHASE', 409);
      setMockResult(code, 'forced', progress.acceptedCount);
      return HttpResponse.json(mockResultState(code, token, state)?.result, { status: 201 });
    }),
  ),
  http.get(`${env.apiUrl}/api/v1/rooms/:roomCode/round/result`, ({ request, params }) =>
    respond(request, () => {
      const code = String(params.roomCode);
      const token = bearerToken(request);
      const state = mockContextStore.state(code, token);
      if (!state.round) throw new MockApiError('CONTEXT_NOT_STARTED', 409);
      const mock = mockResultState(code, token, state);
      return HttpResponse.json(
        mock?.result ?? {
          roundId: mockResultRoundSnapshot(code, token, state)!.roundId,
          roomStateVersion: 0,
          phase: state.round.phase,
        },
      );
    }),
  ),
];
