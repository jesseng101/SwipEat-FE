import { roomCodeSchema } from '../lib/validation';
import { ApiError, apiRequest } from './client';
import { contextStateSchema, savedCriteriaResponseSchema } from './context-schemas';
import {
  abandonedRoundSchema,
  committedResultSchema,
  rematchResponseSchema,
  roundResultSchema,
} from './result-schemas';

function resultRoomPath(roomCode: string): string {
  const code = roomCodeSchema.safeParse(roomCode);
  if (!code.success)
    throw new ApiError('INVALID_ROOM_CODE', 'Room code must be 6 letters or digits.', 400);
  return `/rooms/${encodeURIComponent(code.data)}`;
}

export function getRoundResult(roomCode: string, token: string, signal?: AbortSignal) {
  return apiRequest(`${resultRoomPath(roomCode)}/round/result`, {
    token,
    signal,
    schema: roundResultSchema,
  });
}

export function forceFinishVoting(roomCode: string, token: string, signal?: AbortSignal) {
  return apiRequest(`${resultRoomPath(roomCode)}/round/force-finish`, {
    method: 'POST',
    body: { confirm: true },
    token,
    signal,
    schema: committedResultSchema,
  });
}

export function abandonVoting(roomCode: string, token: string, signal?: AbortSignal) {
  return apiRequest(`${resultRoomPath(roomCode)}/round/abandon`, {
    method: 'POST',
    body: { confirm: true },
    token,
    signal,
    schema: abandonedRoundSchema,
  });
}

export function requestRematch(roomCode: string, token: string, signal?: AbortSignal) {
  return apiRequest(`${resultRoomPath(roomCode)}/rematch/request`, {
    method: 'POST',
    token,
    signal,
    schema: rematchResponseSchema,
  });
}

export function declineRematch(roomCode: string, token: string, signal?: AbortSignal) {
  return apiRequest(`${resultRoomPath(roomCode)}/rematch/request/decline`, {
    method: 'POST',
    token,
    signal,
    schema: rematchResponseSchema,
  });
}

export function startRematch(roomCode: string, token: string, signal?: AbortSignal) {
  return apiRequest(`${resultRoomPath(roomCode)}/rematch/start`, {
    method: 'POST',
    body: { confirm: true },
    token,
    signal,
    schema: contextStateSchema,
  });
}

export async function copyPreviousCriteria(roomCode: string, token: string, signal?: AbortSignal) {
  const response = await apiRequest(
    `${resultRoomPath(roomCode)}/context/criteria/me/copy-previous`,
    {
      method: 'POST',
      token,
      signal,
      schema: savedCriteriaResponseSchema,
    },
  );
  return response.criteria;
}
