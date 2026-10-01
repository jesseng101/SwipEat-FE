import { z } from 'zod';

import {
  MAX_PARTICIPANTS,
  nicknameSchema,
  ROOM_CODE_PATTERN,
  REFERENCE_LABEL_MAX_LENGTH,
} from '../lib/validation';
import type {
  LobbyStateDto,
  ParticipantDto,
  RoomDto,
  RoomPreviewResponse,
  SessionDto,
} from './types';

// Response schemas check server data without rewriting names, room codes or labels.
const referencePointDtoSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  label: z
    .string()
    .min(1)
    .max(REFERENCE_LABEL_MAX_LENGTH)
    .refine((value) => value === value.trim()),
});

const previewFields = {
  roomCode: z.string().regex(ROOM_CODE_PATTERN),
  referencePoint: referencePointDtoSchema,
  participantCount: z.number().int().min(0).max(MAX_PARTICIPANTS),
  maxParticipants: z.number().int().min(1).max(MAX_PARTICIPANTS),
  expiresAt: z.iso.datetime(),
};

export const roomDtoSchema = z
  .object({
    ...previewFields,
    shareUrl: z.url({ protocol: /^https?$/ }),
    status: z.enum(['ACTIVE', 'EXPIRED', 'CLOSED']),
    createdAt: z.iso.datetime(),
  })
  .refine((room) => room.participantCount <= room.maxParticipants)
  .refine(
    (room) => Date.parse(room.createdAt) < Date.parse(room.expiresAt),
  ) satisfies z.ZodType<RoomDto>;

export const participantDtoSchema = z.object({
  participantId: z.uuid(),
  nickname: z.string().refine((value) => {
    const parsed = nicknameSchema.safeParse(value);
    return parsed.success && parsed.data === value;
  }),
  role: z.enum(['HOST', 'GUEST']),
  connectionStatus: z.enum(['CONNECTED', 'GRACE_PERIOD']),
  joinedAt: z.iso.datetime(),
}) satisfies z.ZodType<ParticipantDto>;

// BE generates base64url tokens; mocks use the same alphabet with readable prefixes.
export const participantTokenSchema = z
  .string()
  .min(1)
  .regex(/^[A-Za-z0-9_-]+$/);

export const sessionDtoSchema = z.object({
  room: roomDtoSchema,
  participant: participantDtoSchema,
  participantToken: participantTokenSchema,
}) satisfies z.ZodType<SessionDto>;

export const roomPreviewResponseSchema = z.object({
  room: z.object(previewFields).refine((room) => room.participantCount <= room.maxParticipants),
}) satisfies z.ZodType<RoomPreviewResponse>;

export const lobbyStateDtoSchema = z
  .object({
    room: roomDtoSchema,
    participants: z.array(participantDtoSchema).max(MAX_PARTICIPANTS),
    lastEvent: z.object({
      type: z.enum([
        'SNAPSHOT',
        'PARTICIPANT_JOINED',
        'PARTICIPANT_LEFT',
        'PARTICIPANT_TIMED_OUT',
        'PARTICIPANT_DISCONNECTED',
        'PARTICIPANT_RECONNECTED',
        'HOST_CHANGED',
      ]),
      participantId: z.uuid().optional(),
      nickname: z.string().optional(),
      newHostParticipantId: z.uuid().optional(),
    }),
  })
  .refine((state) => state.room.participantCount === state.participants.length)
  .refine(
    (state) =>
      new Set(state.participants.map((participant) => participant.participantId)).size ===
      state.participants.length,
  ) satisfies z.ZodType<LobbyStateDto>;
