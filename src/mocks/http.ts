import { HttpResponse } from 'msw';
import { ZodError } from 'zod';

import { MockApiError, mockRoomStore } from './room-store';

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
  NOT_HOST: 403,
  NOT_IN_CURRENT_ROUND: 403,
  DECK_NOT_FOUND: 404,
  CONTEXT_NOT_STARTED: 409,
  NOT_ENOUGH_PARTICIPANTS: 409,
  NOT_ENOUGH_SUBMISSIONS: 409,
  CONFIRMATION_REQUIRED: 409,
  DECK_ALREADY_FINALIZED: 409,
  CRITERIA_LOCKED: 409,
  CRITERIA_UNCHANGED: 409,
  GENERATION_IN_PROGRESS: 409,
  NO_MATCHING_PLACES: 422,
  GENERATION_FAILED: 503,
};

export async function readBody(request: Request): Promise<unknown> {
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

export function bearerToken(request: Request): string | null {
  return /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1] ?? null;
}

/** Header-based forcing covers rare errors without changing application request bodies. */
export async function respond(
  request: Request,
  action: () => Response | Promise<Response>,
  field = 'nickname',
  allowForced = true,
): Promise<Response> {
  try {
    const forced = allowForced ? request.headers.get('x-swipeat-mock-error') : null;
    if (forced && Object.hasOwn(forcedErrors, forced)) {
      const details =
        forced === 'VALIDATION_ERROR'
          ? [{ field, rule: field === 'nickname' ? 'min_length' : 'required' }]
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
        forced === 'VALIDATION_ERROR'
          ? field === 'nickname'
            ? 'Nickname must be at least 2 characters.'
            : 'Choose a maximum travel distance.'
          : undefined,
      );
    }
    const response = await mockRoomStore.run(action);
    if (response.ok && request.method !== 'GET')
      window.dispatchEvent(new Event('swipeat:mock:context-changed'));
    return response;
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
