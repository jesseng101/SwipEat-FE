import { describe, expect, it } from 'vitest';

import { createMockFixtures } from '../mocks/fixtures';
import {
  lobbyStateDtoSchema,
  roomDtoSchema,
  roomPreviewResponseSchema,
  sessionDtoSchema,
} from './schemas';

const fixture = createMockFixtures()[0]!;
const session = {
  room: fixture.dto,
  participant: fixture.participants[0]!.dto,
  participantToken: fixture.participants[0]!.token,
};
const lobby = {
  room: fixture.dto,
  participants: fixture.participants.map((member) => member.dto),
  lastEvent: { type: 'SNAPSHOT' },
};

describe('response DTO schemas', () => {
  it('accepts valid session, preview and lobby data without rewriting it', () => {
    expect(sessionDtoSchema.parse(session)).toEqual(session);
    expect(lobbyStateDtoSchema.parse(lobby)).toEqual(lobby);
    const { roomCode, referencePoint, participantCount, maxParticipants, expiresAt } = fixture.dto;
    const preview = {
      room: { roomCode, referencePoint, participantCount, maxParticipants, expiresAt },
    };
    expect(roomPreviewResponseSchema.parse(preview)).toEqual(preview);
  });

  it.each([null, {}, [], { room: {} }])('rejects incomplete payloads: %j', (payload) => {
    expect(sessionDtoSchema.safeParse(payload).success).toBe(false);
    expect(roomPreviewResponseSchema.safeParse(payload).success).toBe(false);
    expect(lobbyStateDtoSchema.safeParse(payload).success).toBe(false);
  });

  it.each([
    { participantCount: '1' },
    { participantCount: 11 },
    { participantCount: -1 },
    { participantCount: 2, maxParticipants: 1 },
    { roomCode: 'ab12cd' },
    { expiresAt: 'not-a-date' },
    { expiresAt: fixture.dto.createdAt },
    { shareUrl: 'javascript:alert(1)' },
    { referencePoint: { lat: 200, lng: 106, label: 'HCMUT' } },
  ])('rejects malformed room fields: %j', (fields) => {
    expect(roomDtoSchema.safeParse({ ...fixture.dto, ...fields }).success).toBe(false);
  });

  it.each([
    { role: 'OWNER' },
    { connectionStatus: 'OFFLINE' },
    { participantId: 'bad-id' },
    { nickname: '  Thy  ' },
    { joinedAt: 'yesterday' },
  ])('rejects malformed participant fields: %j', (fields) => {
    expect(
      sessionDtoSchema.safeParse({ ...session, participant: { ...session.participant, ...fields } })
        .success,
    ).toBe(false);
  });

  it('rejects unsafe or missing participant tokens', () => {
    for (const participantToken of [
      '',
      'token\nvalue',
      'token\u0000value',
      'token\u0100value',
      undefined,
    ]) {
      expect(sessionDtoSchema.safeParse({ ...session, participantToken }).success).toBe(false);
    }
  });

  it('rejects duplicate participant IDs and mismatched lobby counts', () => {
    expect(lobbyStateDtoSchema.safeParse({ ...lobby, participants: [] }).success).toBe(false);
    expect(
      lobbyStateDtoSchema.safeParse({
        ...lobby,
        room: { ...lobby.room, participantCount: 2 },
        participants: [session.participant, session.participant],
      }).success,
    ).toBe(false);
  });

  it('strips unexpected token/hash fields from public DTOs', () => {
    const parsed = lobbyStateDtoSchema.parse({
      ...lobby,
      room: { ...lobby.room, token: 'do-not-render' },
      participants: [
        { ...session.participant, sessionTokenHash: 'hash', participantToken: 'do-not-render' },
      ],
    });
    expect(parsed).toEqual(lobby);
  });
});
