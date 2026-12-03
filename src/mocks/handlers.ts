import { http, HttpResponse, type HttpHandler } from 'msw';

import { env } from '../config/env';
import {
  createRoomBodySchema,
  joinRoomBodySchema,
  leaveRoomBodySchema,
  roomCodeSchema,
} from '../lib/validation';
import { contextHandlers } from './context-handlers';
import { resultHandlers } from './result-handlers';
import { votingHandlers } from './voting-handlers';
import { bearerToken, readBody, respond } from './http';
import { MockApiError, mockRoomStore } from './room-store';

const api = (path: string) => `${env.apiUrl}/api/v1${path}`;

/**
 * Mock API used when VITE_USE_MOCK=true and in tests. Every response must be
 * shaped exactly like the API contract (same fields, same error codes).
 */
export const handlers: HttpHandler[] = [
  ...resultHandlers,
  ...votingHandlers,
  ...contextHandlers,
  http.get(api('/health'), () => HttpResponse.json({ status: 'ok' })),
  http.post(api('/rooms'), ({ request }) =>
    respond(request, async () => {
      const body = createRoomBodySchema.parse(await readBody(request));
      return HttpResponse.json(mockRoomStore.create(body), { status: 201 });
    }),
  ),
  http.get(api('/rooms/:roomCode'), ({ request, params }) =>
    respond(request, () =>
      HttpResponse.json({ room: mockRoomStore.preview(String(params.roomCode)) }),
    ),
  ),
  http.post(api('/rooms/:roomCode/participants'), ({ request, params }) =>
    respond(request, async () => {
      const code = roomCodeSchema.safeParse(params.roomCode);
      if (!code.success) throw new MockApiError('INVALID_ROOM_CODE', 400);
      const body = joinRoomBodySchema.parse(await readBody(request));
      return HttpResponse.json(mockRoomStore.join(code.data, body), { status: 201 });
    }),
  ),
  http.get(api('/rooms/:roomCode/lobby'), ({ request, params }) =>
    respond(request, () =>
      HttpResponse.json(mockRoomStore.lobby(String(params.roomCode), bearerToken(request))),
    ),
  ),
  http.delete(api('/rooms/:roomCode/participants/me'), ({ request, params }) =>
    respond(request, async () => {
      // Match protected routes: authenticate before parsing the Leave body.
      mockRoomStore.lobby(String(params.roomCode), bearerToken(request));
      const body = leaveRoomBodySchema.parse(await readBody(request));
      mockRoomStore.leave(String(params.roomCode), bearerToken(request), body);
      return new HttpResponse(null, { status: 204 });
    }),
  ),
];
