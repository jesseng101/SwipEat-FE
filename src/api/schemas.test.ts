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
    { maxParticipants: '10' },
    { roomCode: 123 },
    { expiresAt: 'not-a-date' },
    { shareUrl: 'javascript:alert(1)' },
    { referencePoint: { lat: '10', lng: 106, label: 'HCMUT' } },
  ])('rejects malformed room fields: %j', (fields) => {
    expect(roomDtoSchema.safeParse({ ...fixture.dto, ...fields }).success).toBe(false);
  });

  it.each([
    { role: 'OWNER' },
    { connectionStatus: 'OFFLINE' },
    { participantId: 'bad-id' },
    { nickname: 123 },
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

  it('does not reject a lobby when the count and list come from different reads', () => {
    const payload = { ...lobby, room: { ...lobby.room, participantCount: 2 } };
    expect(lobbyStateDtoSchema.parse(payload)).toEqual(payload);
  });

  it('leaves nickname and capacity rules to the BE without rewriting its data', () => {
    const participants = Array.from({ length: 12 }, (_, index) => ({
      ...session.participant,
      participantId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      nickname: index === 0 ? '  Thy  ' : 'A longer nickname from a future BE rule',
    }));
    const payload = {
      ...lobby,
      room: { ...lobby.room, maxParticipants: 20, participantCount: 12 },
      participants,
    };
    expect(lobbyStateDtoSchema.parse(payload)).toEqual(payload);
  });

  it('leaves cross-field consistency to the BE', () => {
    expect(
      lobbyStateDtoSchema.safeParse({
        ...lobby,
        room: { ...lobby.room, participantCount: 2 },
        participants: [session.participant, session.participant],
      }).success,
    ).toBe(true);
    expect(
      roomDtoSchema.safeParse({
        ...fixture.dto,
        participantCount: 2,
        maxParticipants: 1,
        expiresAt: fixture.dto.createdAt,
      }).success,
    ).toBe(true);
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
