import { z } from 'zod';

import type {
  LobbyStateDto,
  ParticipantDto,
  RoomDto,
  RoomPreviewResponse,
  SessionDto,
} from './types';

// Validate the transport shape; the BE owns nickname, capacity and membership rules.
const referencePointDtoSchema = z.object({
  lat: z.number(),
  lng: z.number(),
  label: z.string(),
});

const previewFields = {
  roomCode: z.string(),
  referencePoint: referencePointDtoSchema,
  participantCount: z.number(),
  maxParticipants: z.number(),
  expiresAt: z.iso.datetime(),
};

export const roomDtoSchema = z.object({
  ...previewFields,
  shareUrl: z.url({ protocol: /^https?$/ }),
  status: z.enum(['ACTIVE', 'EXPIRED', 'CLOSED']),
  createdAt: z.iso.datetime(),
}) satisfies z.ZodType<RoomDto>;

export const participantDtoSchema = z.object({
  participantId: z.uuid(),
  nickname: z.string(),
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
  room: z.object(previewFields),
}) satisfies z.ZodType<RoomPreviewResponse>;

export const lobbyStateDtoSchema = z.object({
  room: roomDtoSchema,
  participants: z.array(participantDtoSchema),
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
}) satisfies z.ZodType<LobbyStateDto>;
