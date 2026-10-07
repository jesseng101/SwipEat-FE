import { http, HttpResponse, type HttpHandler } from 'msw';
import { ZodError } from 'zod';

import { env } from '../config/env';
import {
  createRoomBodySchema,
  joinRoomBodySchema,
  leaveRoomBodySchema,
  roomCodeSchema,
} from '../lib/validation';
import { MockApiError, mockRoomStore } from './room-store';

const api = (path: string) => `${env.apiUrl}/api/v1${path}`;

const forcedErrors: Record<string, number> = {
  VALIDATION_ERROR: 400,
  INVALID_ROOM_CODE: 400,
  INVALID_SESSION: 401,
  NOT_A_PARTICIPANT: 403,
  NOT_FOUND: 404,
  ROOM_NOT_FOUND: 404,
  ROOM_FULL: 409,
  NICKNAME_TAKEN: 409,
  ROOM_CLOSED: 410,
  ROOM_EXPIRED: 410,
  NEW_HOST_REQUIRED: 400,
  INVALID_NEW_HOST: 400,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  ROOM_CODE_UNAVAILABLE: 503,
};

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > 10 * 1024) {
    throw new MockApiError('VALIDATION_ERROR', 413, undefined, 'The request body is too large.');
  }
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new MockApiError(
      'VALIDATION_ERROR',
      400,
      undefined,
      'The request body is not valid JSON.',
    );
  }
}

function bearerToken(request: Request): string | null {
  return /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1] ?? null;
}

/** Header-based forcing covers rare errors without changing application request bodies. */
async function respond(
  request: Request,
  action: () => Response | Promise<Response>,
): Promise<Response> {
  try {
    const forced = request.headers.get('x-swipeat-mock-error');
    if (forced && Object.hasOwn(forcedErrors, forced)) {
      const details =
        forced === 'VALIDATION_ERROR'
          ? [{ field: 'nickname', rule: 'min_length' }]
          : forced === 'NICKNAME_TAKEN'
            ? [{ field: 'nickname', rule: 'unique' }]
            : forced === 'NEW_HOST_REQUIRED'
              ? [{ field: 'newHostParticipantId', rule: 'required' }]
              : forced === 'INVALID_NEW_HOST'
                ? [{ field: 'newHostParticipantId', rule: 'connected_member' }]
                : undefined;
      throw new MockApiError(
        forced,
        forcedErrors[forced]!,
        details,
        forced === 'VALIDATION_ERROR' ? 'Nickname must be at least 2 characters.' : undefined,
      );
    }
    return await mockRoomStore.run(action);
  } catch (error) {
    if (error instanceof MockApiError) {
      return HttpResponse.json(
        {
          error: {
            code: error.code,
            message: error.message,
            ...(error.details && { details: error.details }),
          },
        },
        { status: error.status },
      );
    }
    if (error instanceof ZodError) {
      const details = error.issues.map((issue) => ({
        field: issue.path.join('.'),
        rule:
          issue.code === 'custom' && typeof issue.params?.rule === 'string'
            ? issue.params.rule
            : issue.code,
      }));
      return HttpResponse.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: error.issues[0]?.message ?? 'Some fields are invalid.',
            details,
          },
        },
        { status: 400 },
      );
    }
    return HttpResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' } },
      { status: 500 },
    );
  }
}

/**
 * Mock API used when VITE_USE_MOCK=true and in tests. Every response must be
 * shaped exactly like the API contract (same fields, same error codes).
 */
export const handlers: HttpHandler[] = [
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
