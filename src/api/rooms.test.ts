import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { env } from '../config/env';
import { server } from '../mocks/server';
import { createRoom, getLobby, getPreview, joinRoom, leaveRoom } from './rooms';
import type { LobbyStateDto, RoomPreviewDto, SessionDto } from './types';

const apiUrl = `${env.apiUrl}/api/v1`;
const token = 'test-participant-token';
const hostId = '8b0caaaa-1111-4111-8111-111111111111';
const guestId = '8b0caaaa-2222-4222-8222-222222222222';

const session: SessionDto = {
  room: {
    roomCode: 'AB12CD',
    shareUrl: 'http://localhost:5173/join/AB12CD',
    referencePoint: { lat: 10.7725, lng: 106.658, label: 'HCMUT Campus 1' },
    status: 'ACTIVE',
    maxParticipants: 10,
    participantCount: 1,
    createdAt: '2026-10-01T08:00:00.000Z',
    expiresAt: '2026-10-02T08:00:00.000Z',
  },
  participant: {
    participantId: hostId,
    nickname: 'Bảo',
    role: 'HOST',
    connectionStatus: 'CONNECTED',
    joinedAt: '2026-10-01T08:00:00.000Z',
  },
  participantToken: token,
};

const preview: RoomPreviewDto = {
  roomCode: session.room.roomCode,
  referencePoint: session.room.referencePoint,
  participantCount: 1,
  maxParticipants: 10,
  expiresAt: session.room.expiresAt,
};

describe('room API', () => {
  it('creates a room with the nickname and reference point, without a token', async () => {
    const body = { nickname: 'Bảo', referencePoint: session.room.referencePoint };
    server.use(
      http.post(`${apiUrl}/rooms`, async ({ request }) => {
        expect(await request.json()).toEqual(body);
        expect(request.headers.has('Authorization')).toBe(false);
        return HttpResponse.json(session, { status: 201 });
      }),
    );

    await expect(createRoom(body)).resolves.toEqual(session);
  });

  it('normalizes the code and unwraps the room preview response', async () => {
    server.use(
      http.get(`${apiUrl}/rooms/AB12CD`, ({ request }) => {
        expect(request.headers.has('Authorization')).toBe(false);
        return HttpResponse.json({ room: preview });
      }),
    );

    await expect(getPreview(' ab12cd ')).resolves.toEqual(preview);
  });

  it('joins the normalized room with only the nickname body', async () => {
    const guestSession: SessionDto = {
      ...session,
      room: { ...session.room, participantCount: 2 },
      participant: {
        ...session.participant,
        participantId: guestId,
        nickname: 'An',
        role: 'GUEST',
      },
    };
    server.use(
      http.post(`${apiUrl}/rooms/AB12CD/participants`, async ({ request }) => {
        expect(await request.json()).toEqual({ nickname: 'An' });
        expect(request.headers.has('Authorization')).toBe(false);
        return HttpResponse.json(guestSession, { status: 201 });
      }),
    );

    await expect(joinRoom(' ab12cd ', { nickname: 'An' })).resolves.toEqual(guestSession);
  });

  it('loads the normalized room lobby using the supplied session token', async () => {
    const lobby: LobbyStateDto = {
      room: session.room,
      participants: [session.participant],
      lastEvent: { type: 'SNAPSHOT' },
    };
    server.use(
      http.get(`${apiUrl}/rooms/AB12CD/lobby`, ({ request }) => {
        expect(request.headers.get('Authorization')).toBe(`Bearer ${token}`);
        return HttpResponse.json(lobby);
      }),
    );

    await expect(getLobby(' ab12cd ', token)).resolves.toEqual(lobby);
  });

  it('leaves as a guest with the token and no body, returning void for 204', async () => {
    server.use(
      http.delete(`${apiUrl}/rooms/AB12CD/participants/me`, async ({ request }) => {
        expect(request.headers.get('Authorization')).toBe(`Bearer ${token}`);
        expect(request.headers.has('Content-Type')).toBe(false);
        expect(await request.text()).toBe('');
        return new HttpResponse(null, { status: 204 });
      }),
    );

    await expect(leaveRoom(' ab12cd ', token)).resolves.toBeUndefined();
  });

  it('sends the chosen successor when a host leaves', async () => {
    server.use(
      http.delete(`${apiUrl}/rooms/AB12CD/participants/me`, async ({ request }) => {
        expect(request.headers.get('Authorization')).toBe(`Bearer ${token}`);
        expect(await request.json()).toEqual({ newHostParticipantId: guestId });
        return new HttpResponse(null, { status: 204 });
      }),
    );

    await expect(leaveRoom('AB12CD', token, guestId)).resolves.toBeUndefined();
  });

  it.each(['ROOM_NOT_FOUND', 'ROOM_FULL', 'ROOM_CLOSED', 'ROOM_EXPIRED'])(
    'preserves the availability error %s',
    async (code) => {
      const status = { ROOM_NOT_FOUND: 404, ROOM_FULL: 409, ROOM_CLOSED: 410, ROOM_EXPIRED: 410 }[
        code
      ];
      server.use(
        http.get(`${apiUrl}/rooms/AB12CD`, () =>
          HttpResponse.json({ error: { code, message: 'Room unavailable.' } }, { status }),
        ),
      );

      await expect(getPreview('AB12CD')).rejects.toMatchObject({ code, status });
    },
  );

  it('keeps nickname errors available for inline join feedback', async () => {
    const details = [{ field: 'nickname', rule: 'unique' }];
    server.use(
      http.post(`${apiUrl}/rooms/AB12CD/participants`, () =>
        HttpResponse.json(
          { error: { code: 'NICKNAME_TAKEN', message: 'Nickname taken.', details } },
          { status: 409 },
        ),
      ),
    );

    await expect(joinRoom('AB12CD', { nickname: 'An' })).rejects.toMatchObject({
      code: 'NICKNAME_TAKEN',
      details,
      status: 409,
    });
  });

  it('preserves INVALID_SESSION on Leave for the UI to handle', async () => {
    server.use(
      http.delete(`${apiUrl}/rooms/AB12CD/participants/me`, () =>
        HttpResponse.json(
          { error: { code: 'INVALID_SESSION', message: 'Session removed.' } },
          { status: 401 },
        ),
      ),
    );

    await expect(leaveRoom('AB12CD', token)).rejects.toMatchObject({
      code: 'INVALID_SESSION',
      status: 401,
    });
  });

  it('rejects reserved characters before they can alter the request URL', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      await expect(getPreview('ab/?#cd')).rejects.toMatchObject({ code: 'INVALID_ROOM_CODE' });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('forwards cancellation to the underlying request', async () => {
    server.use(http.get(`${apiUrl}/rooms/AB12CD`, () => HttpResponse.json({ room: preview })));
    const controller = new AbortController();
    controller.abort();

    await expect(getPreview('AB12CD', controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it.each([
    [
      'POST',
      '/rooms',
      () => createRoom({ nickname: 'Host', referencePoint: session.room.referencePoint }),
    ],
    ['GET', '/rooms/AB12CD', () => getPreview('AB12CD')],
    ['POST', '/rooms/AB12CD/participants', () => joinRoom('AB12CD', { nickname: 'An' })],
    ['GET', '/rooms/AB12CD/lobby', () => getLobby('AB12CD', token)],
  ] as const)('rejects malformed success JSON from %s %s', async (method, path, request) => {
    const handler = method === 'POST' ? http.post : http.get;
    server.use(handler(`${apiUrl}${path}`, () => HttpResponse.json({})));
    await expect(request()).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });

  it('rejects an unexpected bodyless preview response instead of returning undefined', async () => {
    server.use(http.get(`${apiUrl}/rooms/AB12CD`, () => new HttpResponse(null, { status: 204 })));
    await expect(getPreview('AB12CD')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      status: 204,
    });
  });

  it.each(['', '   ', '.', '..', 'A\uD800BCDE'])(
    'rejects invalid code %j without sending a request',
    async (code) => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      try {
        for (const request of [
          () => getPreview(code),
          () => joinRoom(code, { nickname: 'An' }),
          () => getLobby(code, token),
          () => leaveRoom(code, token),
        ]) {
          await expect(request()).rejects.toMatchObject({ code: 'INVALID_ROOM_CODE' });
        }
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    },
  );
});
