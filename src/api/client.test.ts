import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { env } from '../config/env';
import { server } from '../mocks/server';
import { ApiError, apiRequest } from './client';

const url = `${env.apiUrl}/api/v1/rooms`;

describe('apiRequest', () => {
  it('uses the configured API URL and reads successful JSON', async () => {
    server.use(
      http.get(url, ({ request }) => {
        expect(request.headers.get('Accept')).toBe('application/json');
        expect(request.headers.has('Authorization')).toBe(false);
        expect(request.headers.has('Content-Type')).toBe(false);
        return HttpResponse.json({ room: { roomCode: 'AB12CD' } });
      }),
    );

    await expect(apiRequest<{ room: { roomCode: string } }>('/rooms')).resolves.toEqual({
      room: { roomCode: 'AB12CD' },
    });
  });

  it('sends a JSON body and Bearer token on a protected request', async () => {
    const body = { newHostParticipantId: 'new-host' };
    server.use(
      http.delete(url, async ({ request }) => {
        expect(request.headers.get('Authorization')).toBe('Bearer test-token');
        expect(request.headers.get('Content-Type')).toBe('application/json');
        expect(await request.json()).toEqual(body);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    await expect(
      apiRequest<void>('/rooms', { method: 'DELETE', body, token: 'test-token' }),
    ).resolves.toBeUndefined();
  });

  it('accepts 201 Created', async () => {
    server.use(
      http.post(url, () => HttpResponse.json({ participantToken: 'token' }, { status: 201 })),
    );

    await expect(
      apiRequest<{ participantToken: string }>('/rooms', {
        method: 'POST',
        body: { nickname: 'Bảo' },
      }),
    ).resolves.toEqual({
      participantToken: 'token',
    });
  });

  it('handles a bodyless 204 without adding a JSON content type', async () => {
    server.use(
      http.delete(url, ({ request }) => {
        expect(request.headers.has('Content-Type')).toBe(false);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    await expect(apiRequest('/rooms', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('preserves the server error code, message, details and HTTP status', async () => {
    const details = [{ field: 'nickname', rule: 'unique' }];
    server.use(
      http.post(url, () =>
        HttpResponse.json(
          { error: { code: 'NICKNAME_TAKEN', message: 'Choose another nickname.', details } },
          { status: 409 },
        ),
      ),
    );

    const result = apiRequest('/rooms', { method: 'POST', body: { nickname: 'An' } });
    await expect(result).rejects.toBeInstanceOf(ApiError);
    await expect(result).rejects.toMatchObject({
      code: 'NICKNAME_TAKEN',
      message: 'Choose another nickname.',
      status: 409,
      details,
    });
  });

  it('accepts an error without details and preserves unknown server codes', async () => {
    server.use(
      http.get(url, () =>
        HttpResponse.json(
          { error: { code: 'FUTURE_ERROR', message: 'Unavailable.' } },
          { status: 503 },
        ),
      ),
    );

    await expect(apiRequest('/rooms')).rejects.toMatchObject({
      code: 'FUTURE_ERROR',
      status: 503,
      details: undefined,
    });
  });

  it.each([
    null,
    { message: 'Database failure' },
    { error: { code: 123, message: 'Database failure' } },
    { error: { code: 'VALIDATION_ERROR', message: 'Invalid', details: 'bad details' } },
  ])('falls back safely for malformed error JSON: %j', async (payload) => {
    server.use(http.get(url, () => HttpResponse.json(payload, { status: 500 })));

    await expect(apiRequest('/rooms')).rejects.toMatchObject({
      code: 'HTTP_ERROR',
      message: 'The request could not be completed.',
      status: 500,
    });
  });

  it.each([200, 502])('handles non-JSON responses with status %i', async (status) => {
    server.use(http.get(url, () => HttpResponse.text('<html>Proxy response</html>', { status })));

    await expect(apiRequest('/rooms')).rejects.toMatchObject({
      code: status === 200 ? 'INVALID_RESPONSE' : 'HTTP_ERROR',
      status,
    });
  });

  it('turns network failures into a recognizable client error', async () => {
    server.use(http.get(url, () => HttpResponse.error()));

    await expect(apiRequest('/rooms')).rejects.toMatchObject({ code: 'NETWORK_ERROR', status: 0 });
  });

  it('preserves intentional cancellation', async () => {
    server.use(http.get(url, () => HttpResponse.json({})));
    const controller = new AbortController();
    controller.abort();

    await expect(apiRequest('/rooms', { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it.each(['token\u0000value', 'token\u0100value', 'token\nvalue', 'token value'])(
    'turns an unusable Bearer token into INVALID_SESSION: %j',
    async (token) => {
      await expect(apiRequest('/rooms', { token })).rejects.toMatchObject({
        name: 'ApiError',
        code: 'INVALID_SESSION',
        status: 401,
      });
    },
  );

  it.each(['https://other.example/rooms', '//other.example/rooms', '/\\other.example/rooms'])(
    'rejects invalid API paths before sending a token: %s',
    async (path) => {
      await expect(apiRequest(path, { token: 'test-token' })).rejects.toBeInstanceOf(TypeError);
    },
  );
});
