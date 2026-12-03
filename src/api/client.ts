import { z } from 'zod';

import { env } from '../config/env';
import { participantTokenSchema } from './schemas';
import { resultRoundSnapshotSchema } from './result-schemas';
import type { ErrorDetail } from './types';

const errorResponseSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string(),
    details: z.array(z.object({ field: z.string(), rule: z.string() })).optional(),
    acceptedBallot: z.unknown().optional(),
    round: z.unknown().optional(),
  }),
});

/** Server error codes are preserved; UI messages must come from the error mapper. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details?: ErrorDetail[],
    readonly acceptedBallot?: unknown,
    readonly round?: z.infer<typeof resultRoundSnapshotSchema>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiRequestOptions<T = unknown> {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  token?: string;
  signal?: AbortSignal;
  schema?: z.ZodType<T>;
}

/**
 * Paths are relative to /api/v1 (e.g. /rooms), not absolute URLs.
 * Supply a schema to validate success JSON. Room API functions always do this.
 * Use T = void without a schema for endpoints returning 204.
 */
export async function apiRequest<T = void>(
  path: string,
  { method = 'GET', body, token, signal, schema }: ApiRequestOptions<T> = {},
): Promise<T> {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) {
    throw new TypeError('API path must start with a single slash.');
  }

  const headers = new Headers({ Accept: 'application/json' });
  const serializedBody = body === undefined ? undefined : JSON.stringify(body);
  if (serializedBody !== undefined) headers.set('Content-Type', 'application/json');
  if (token !== undefined) {
    if (!participantTokenSchema.safeParse(token).success) {
      throw new ApiError(
        'INVALID_SESSION',
        'Your session is no longer valid. Please join again.',
        401,
      );
    }
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(`${env.apiUrl}/api/v1${path}`, {
      method,
      headers,
      body: serializedBody,
      signal,
    });
  } catch (error) {
    // Navigation/search cancellation is intentional and must not become a network alert.
    if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
      throw error;
    }
    throw new ApiError('NETWORK_ERROR', 'Unable to reach the server.', 0);
  }

  if (response.status === 204) {
    if (schema)
      throw new ApiError('INVALID_RESPONSE', 'Expected room information in the response.', 204);
    return undefined as T;
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
      throw error;
    }
    throw new ApiError(
      response.ok ? 'INVALID_RESPONSE' : 'HTTP_ERROR',
      'The server returned an unexpected response.',
      response.status,
    );
  }

  if (!response.ok) {
    const parsed = errorResponseSchema.safeParse(payload);
    if (parsed.success) {
      const { code, message, details, acceptedBallot, round } = parsed.data.error;
      const snapshot = resultRoundSnapshotSchema.safeParse(round);
      throw new ApiError(code, message, response.status, details, acceptedBallot, snapshot.data);
    }
    throw new ApiError('HTTP_ERROR', 'The request could not be completed.', response.status);
  }

  if (schema) {
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new ApiError(
        'INVALID_RESPONSE',
        'The server returned incomplete room information.',
        response.status,
      );
    }
    return parsed.data;
  }

  return payload as T;
}
