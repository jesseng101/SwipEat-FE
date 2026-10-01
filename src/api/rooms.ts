import { roomCodeSchema } from '../lib/validation';
import { ApiError, apiRequest } from './client';
import { lobbyStateDtoSchema, roomPreviewResponseSchema, sessionDtoSchema } from './schemas';
import type {
  CreateRoomBody,
  JoinRoomBody,
  LeaveRoomBody,
  LobbyStateDto,
  RoomPreviewDto,
  RoomPreviewResponse,
  SessionDto,
} from './types';

/** Check code format before URL construction; the server still checks all join conditions. */
function roomPath(roomCode: string): string {
  const parsed = roomCodeSchema.safeParse(roomCode);
  if (!parsed.success)
    throw new ApiError('INVALID_ROOM_CODE', 'Room code must be 6 letters or digits.', 400);
  return `/rooms/${encodeURIComponent(parsed.data)}`;
}

export function createRoom(body: CreateRoomBody, signal?: AbortSignal): Promise<SessionDto> {
  return apiRequest<SessionDto>('/rooms', {
    method: 'POST',
    body,
    signal,
    schema: sessionDtoSchema,
  });
}

/** The HTTP response wraps the preview in { room }; callers receive the preview itself. */
export async function getPreview(roomCode: string, signal?: AbortSignal): Promise<RoomPreviewDto> {
  const response = await apiRequest<RoomPreviewResponse>(roomPath(roomCode), {
    signal,
    schema: roomPreviewResponseSchema,
  });
  return response.room;
}

export async function joinRoom(
  roomCode: string,
  body: JoinRoomBody,
  signal?: AbortSignal,
): Promise<SessionDto> {
  return apiRequest<SessionDto>(`${roomPath(roomCode)}/participants`, {
    method: 'POST',
    body,
    signal,
    schema: sessionDtoSchema,
  });
}

export async function getLobby(
  roomCode: string,
  token: string,
  signal?: AbortSignal,
): Promise<LobbyStateDto> {
  return apiRequest<LobbyStateDto>(`${roomPath(roomCode)}/lobby`, {
    token,
    signal,
    schema: lobbyStateDtoSchema,
  });
}

export async function leaveRoom(
  roomCode: string,
  token: string,
  newHostParticipantId?: string,
  signal?: AbortSignal,
): Promise<void> {
  const body: LeaveRoomBody | undefined =
    newHostParticipantId === undefined ? undefined : { newHostParticipantId };

  // INVALID_SESSION is preserved so the Leave UI can treat it as success (F6).
  return apiRequest<void>(`${roomPath(roomCode)}/participants/me`, {
    method: 'DELETE',
    token,
    body,
    signal,
  });
}
