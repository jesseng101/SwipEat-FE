import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest';

import { ApiError } from '../api/client';
import { createRoom, getPreview, joinRoom, getLobby, leaveRoom } from '../api/rooms';
import { env } from '../config/env';
import { mockRoomStore } from './room-store';

const body = {
  nickname: '  Bảo   Nguyễn ',
  referencePoint: { lat: 10.7725, lng: 106.658, label: ' HCMUT ' },
};
const fixtureToken = (code = 'AB12CD', index = 1) => `mock-token-${code}-${index}`;

beforeEach(() => mockRoomStore.reset());
afterEach(() => vi.useRealTimers());

describe('mock API', () => {
  it('answers the health endpoint like the backend', async () => {
    const res = await fetch(`${env.apiUrl}/api/v1/health`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('supports create → preview → join → lobby → guest leave with matching DTOs', async () => {
    const host = await createRoom(body);
    const code = host.room.roomCode;
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    expect(host.room.shareUrl).toBe(`${window.location.origin}/join/${code}`);
    expect(host.participant.nickname).toBe('Bảo Nguyễn');
    expect(host.participant.role).toBe('HOST');
    expect(host.room.referencePoint.label).toBe('HCMUT');
    expect(Date.parse(host.room.expiresAt) - Date.parse(host.room.createdAt)).toBe(24 * 3_600_000);
    expect(await getPreview(code.toLowerCase())).toMatchObject({
      participantCount: 1,
      roomCode: code,
    });

    const guest = await joinRoom(code, { nickname: 'An' });
    expect(guest.participant.role).toBe('GUEST');
    expect(guest.room.participantCount).toBe(2);
    const lobby = await getLobby(code, host.participantToken);
    expect(lobby.lastEvent).toEqual({ type: 'SNAPSHOT' });
    expect(lobby.participants.map((participant) => participant.nickname)).toEqual([
      'Bảo Nguyễn',
      'An',
    ]);
    expect(JSON.stringify(lobby)).not.toContain('participantToken');
    expect(JSON.stringify(lobby)).not.toContain('sessionTokenHash');

    await leaveRoom(code, guest.participantToken);
    expect((await getLobby(code, host.participantToken)).room.participantCount).toBe(1);
    await expect(getLobby(code, guest.participantToken)).rejects.toMatchObject({
      code: 'INVALID_SESSION',
    });
    const rejoined = await joinRoom(code, { nickname: 'An' });
    expect(rejoined.participant.participantId).not.toBe(guest.participant.participantId);
  });

  it.each([
    ['NOTFND', 'ROOM_NOT_FOUND', 404],
    ['CLOSED', 'ROOM_CLOSED', 410],
    ['EXPIRE', 'ROOM_EXPIRED', 410],
    ['FULL00', 'ROOM_FULL', 409],
    ['AB 2CD', 'INVALID_ROOM_CODE', 400],
  ])(
    'returns %s availability errors consistently for preview and join',
    async (code, error, status) => {
      await expect(getPreview(String(code))).rejects.toMatchObject({ code: error, status });
      await expect(joinRoom(String(code), { nickname: 'New guest' })).rejects.toMatchObject({
        code: error,
        status,
      });
    },
  );

  it.each([
    [{ nickname: 'A', referencePoint: body.referencePoint }, 'nickname'],
    [{ nickname: 'Host' }, 'referencePoint'],
    [
      { nickname: 'Host', referencePoint: { lat: 200, lng: 106, label: 'HCMUT' } },
      'referencePoint.lat',
    ],
    [{ nickname: 'Host', referencePoint: { lat: 10, lng: 106 } }, 'referencePoint.label'],
  ])('returns field details for invalid create input: %j', async (input, field) => {
    const response = await fetch(`${env.apiUrl}/api/v1/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: 'VALIDATION_ERROR', details: [{ field }] },
    });
  });

  it('rejects malformed JSON without exposing parser errors', async () => {
    const response = await fetch(`${env.apiUrl}/api/v1/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{broken',
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'The request body is not valid JSON.' },
    });
  });

  it('rejects bodies larger than 10 KB with the BE status and safe message', async () => {
    const response = await fetch(`${env.apiUrl}/api/v1/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, extra: 'a'.repeat(10 * 1024) }),
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'The request body is too large.' },
    });
  });

  it.each([
    ['ROOM_FULL', 'This room is already full.'],
    ['INVALID_SESSION', 'Your session is no longer valid. Please join again.'],
    ['INTERNAL_ERROR', 'Something went wrong. Please try again.'],
  ])('matches the BE message for %s', async (code, message) => {
    const response = await fetch(`${env.apiUrl}/api/v1/rooms/AB12CD`, {
      headers: { 'x-swipeat-mock-error': code },
    });
    expect(await response.json()).toMatchObject({ error: { code, message } });
  });

  it('rejects malformed room codes on raw HTTP requests as well as through the API layer', async () => {
    const response = await fetch(`${env.apiUrl}/api/v1/rooms/AB%202CD`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'INVALID_ROOM_CODE' } });
  });

  it('holds grace-period nicknames and counts them toward capacity', async () => {
    const lobby = await getLobby('FIVE00', fixtureToken('FIVE00'));
    expect(lobby.room.participantCount).toBe(5);
    expect(lobby.participants.at(-1)).toMatchObject({
      nickname: 'Vy',
      connectionStatus: 'GRACE_PERIOD',
    });
    await expect(joinRoom('FIVE00', { nickname: '  vY  ' })).rejects.toMatchObject({
      code: 'NICKNAME_TAKEN',
    });
    expect((await getLobby('FULL00', fixtureToken('FULL00'))).room.participantCount).toBe(10);
    await expect(joinRoom('FULL00', { nickname: 'Guest 11' })).rejects.toMatchObject({
      code: 'ROOM_FULL',
    });
  });

  it('accepts only nine of twelve concurrent joins when the host occupies one slot', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, index) =>
        joinRoom('AB12CD', { nickname: `Guest ${index + 1}` }),
      ),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(9);
    const errors = results.filter((result) => result.status === 'rejected');
    expect(errors).toHaveLength(3);
    for (const result of errors) {
      if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'ROOM_FULL' });
    }
    expect((await getLobby('AB12CD', fixtureToken())).room.participantCount).toBe(10);
  });

  it('accepts only one of two concurrent joins using normalized duplicate nicknames', async () => {
    const results = await Promise.allSettled([
      joinRoom('AB12CD', { nickname: '  Bảo   Nguyễn ' }),
      joinRoom('AB12CD', { nickname: 'bẢO nguyễn'.normalize('NFD') }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason).toMatchObject({
      code: 'NICKNAME_TAKEN',
    });
  });

  it('rejects missing/unknown tokens and tokens belonging to another room', async () => {
    await expect(getLobby('AB12CD', '')).rejects.toMatchObject({
      code: 'INVALID_SESSION',
      status: 401,
    });
    await expect(getLobby('AB12CD', 'unknown')).rejects.toMatchObject({
      code: 'INVALID_SESSION',
      status: 401,
    });
    await expect(getLobby('FIVE00', fixtureToken())).rejects.toMatchObject({
      code: 'NOT_A_PARTICIPANT',
      status: 403,
    });
    await expect(leaveRoom('FIVE00', fixtureToken())).rejects.toMatchObject({
      code: 'NOT_A_PARTICIPANT',
    });
    await expect(getLobby('EXPIRE', fixtureToken('EXPIRE'))).rejects.toMatchObject({
      code: 'ROOM_EXPIRED',
    });
  });

  it('checks expiresAt even when the room status is still ACTIVE', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 25 * 3_600_000);
    await expect(getPreview('AB12CD')).rejects.toMatchObject({ code: 'ROOM_EXPIRED' });
    await expect(getLobby('AB12CD', fixtureToken())).rejects.toMatchObject({
      code: 'ROOM_EXPIRED',
    });
  });

  it('requires a connected successor, rejects invalid choices without mutation, and transfers the host', async () => {
    const code = 'FIVE00';
    const hostToken = fixtureToken(code);
    const original = await getLobby(code, hostToken);
    await expect(leaveRoom(code, hostToken)).rejects.toMatchObject({ code: 'NEW_HOST_REQUIRED' });
    const graceParticipant = original.participants.find(
      (participant) => participant.connectionStatus === 'GRACE_PERIOD',
    )!;
    const wrongRoomId = (await getLobby('AB12CD', fixtureToken())).participants[0]!.participantId;
    for (const id of [
      original.participants[0]!.participantId,
      graceParticipant.participantId,
      wrongRoomId,
    ]) {
      await expect(leaveRoom(code, hostToken, id)).rejects.toMatchObject({
        code: 'INVALID_NEW_HOST',
      });
    }
    expect(await getLobby(code, hostToken)).toEqual(original);

    const successor = original.participants[1]!;
    await leaveRoom(code, hostToken, successor.participantId);
    const updated = await getLobby(code, fixtureToken(code, 2));
    expect(updated.participants[0]).toMatchObject({
      participantId: successor.participantId,
      role: 'HOST',
    });
    expect(updated.participants.filter((participant) => participant.role === 'HOST')).toHaveLength(
      1,
    );
    expect(updated.room.participantCount).toBe(4);
    expect(updated.room).toMatchObject({
      roomCode: code,
      referencePoint: original.room.referencePoint,
      expiresAt: original.room.expiresAt,
    });
    await expect(getLobby(code, hostToken)).rejects.toMatchObject({ code: 'INVALID_SESSION' });
  });

  it('validates successor UUIDs and keeps the host session on validation failure', async () => {
    await expect(leaveRoom('FIVE00', fixtureToken('FIVE00'), 'not-a-uuid')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [{ field: 'newHostParticipantId', rule: 'invalid_format' }],
    });
    expect((await getLobby('FIVE00', fixtureToken('FIVE00'))).room.participantCount).toBe(5);
  });

  it('closes a room when the host leaves alone', async () => {
    await leaveRoom('AB12CD', fixtureToken());
    await expect(getPreview('AB12CD')).rejects.toMatchObject({ code: 'ROOM_CLOSED' });
    await expect(getLobby('AB12CD', fixtureToken())).rejects.toMatchObject({
      code: 'INVALID_SESSION',
    });
  });

  it('closes a room when the only other participant is in grace period', async () => {
    for (const index of [2, 3, 4]) await leaveRoom('FIVE00', fixtureToken('FIVE00', index));
    const graceToken = fixtureToken('FIVE00', 5);
    expect((await getLobby('FIVE00', graceToken)).room.participantCount).toBe(2);
    await leaveRoom('FIVE00', fixtureToken('FIVE00'));
    await expect(getPreview('FIVE00')).rejects.toMatchObject({ code: 'ROOM_CLOSED' });
    await expect(getLobby('FIVE00', graceToken)).rejects.toMatchObject({ code: 'INVALID_SESSION' });
  });

  it('isolates mutations and keeps repeated lobby reads from duplicating participants', async () => {
    const other = await getLobby('FIVE00', fixtureToken('FIVE00'));
    await joinRoom('AB12CD', { nickname: 'New guest' });
    for (let i = 0; i < 3; i++)
      expect((await getLobby('AB12CD', fixtureToken())).room.participantCount).toBe(2);
    expect(await getLobby('FIVE00', fixtureToken('FIVE00'))).toEqual(other);
  });

  it.each([
    ['VALIDATION_ERROR', 400],
    ['INVALID_ROOM_CODE', 400],
    ['INVALID_SESSION', 401],
    ['NOT_A_PARTICIPANT', 403],
    ['NOT_FOUND', 404],
    ['ROOM_NOT_FOUND', 404],
    ['ROOM_FULL', 409],
    ['NICKNAME_TAKEN', 409],
    ['ROOM_CLOSED', 410],
    ['ROOM_EXPIRED', 410],
    ['NEW_HOST_REQUIRED', 400],
    ['INVALID_NEW_HOST', 400],
    ['RATE_LIMITED', 429],
    ['INTERNAL_ERROR', 500],
    ['ROOM_CODE_UNAVAILABLE', 503],
  ])('allows explicitly forcing %s without mutating the room', async (code, status) => {
    const response = await fetch(`${env.apiUrl}/api/v1/rooms/AB12CD`, {
      headers: { 'x-swipeat-mock-error': String(code) },
    });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
    expect((await getPreview('AB12CD')).participantCount).toBe(1);
  });

  it('does not treat inherited property names as forced error codes', async () => {
    const response = await fetch(`${env.apiUrl}/api/v1/rooms/AB12CD`, {
      headers: { 'x-swipeat-mock-error': 'constructor' },
    });
    expect(response.status).toBe(200);
  });

  it('supports clearing a session after repeated Leave returns INVALID_SESSION', async () => {
    const guest = await joinRoom('AB12CD', { nickname: 'An' });
    await leaveRoom('AB12CD', guest.participantToken);
    const result = leaveRoom('AB12CD', guest.participantToken);
    await expect(result).rejects.toBeInstanceOf(ApiError);
    await expect(result).rejects.toMatchObject({ code: 'INVALID_SESSION', status: 401 });
  });
});
