import { roomCodeSchema } from '../lib/validation';
import { toCriteriaInput } from '../lib/context-validation';
import { ApiError, apiRequest } from './client';
import {
  contextOptionsSchema,
  contextStateSchema,
  contextStatusSchema,
  deckResponseSchema,
  generateDeckResponseSchema,
  myCriteriaResponseSchema,
  savedCriteriaResponseSchema,
} from './context-schemas';
import type {
  ContextOptionsDto,
  ContextStateDto,
  ContextStatusDto,
  CriteriaInput,
  GenerateDeckBody,
  MasterDeckDto,
  MyCriteriaDto,
} from './types';

function roomPath(roomCode: string): string {
  const parsed = roomCodeSchema.safeParse(roomCode);
  if (!parsed.success)
    throw new ApiError('INVALID_ROOM_CODE', 'Room code must be 6 letters or digits.', 400);
  return `/rooms/${encodeURIComponent(parsed.data)}`;
}

export function getContextOptions(signal?: AbortSignal): Promise<ContextOptionsDto> {
  return apiRequest('/context/options', { signal, schema: contextOptionsSchema });
}

export function startContext(
  roomCode: string,
  token: string,
  signal?: AbortSignal,
): Promise<ContextStateDto> {
  return apiRequest(`${roomPath(roomCode)}/context/start`, {
    method: 'POST',
    token,
    signal,
    schema: contextStateSchema,
  });
}

export function cancelContext(
  roomCode: string,
  token: string,
  signal?: AbortSignal,
): Promise<void> {
  // The caller must treat CONTEXT_NOT_STARTED as success (already cancelled), then clear/recover the round.
  return apiRequest<void>(`${roomPath(roomCode)}/context/cancel`, {
    method: 'POST',
    token,
    signal,
  });
}

export async function getMyCriteria(
  roomCode: string,
  token: string,
  signal?: AbortSignal,
): Promise<MyCriteriaDto | null> {
  return (await getMyCriteriaState(roomCode, token, signal)).criteria;
}

export function getMyCriteriaState(roomCode: string, token: string, signal?: AbortSignal) {
  return apiRequest(`${roomPath(roomCode)}/context/criteria/me`, {
    token,
    signal,
    schema: myCriteriaResponseSchema,
  });
}

export async function saveCriteriaDraft(
  roomCode: string,
  token: string,
  body: CriteriaInput,
  signal?: AbortSignal,
): Promise<MyCriteriaDto> {
  const response = await apiRequest(`${roomPath(roomCode)}/context/criteria/me`, {
    method: 'PUT',
    body: toCriteriaInput(body),
    token,
    signal,
    schema: savedCriteriaResponseSchema,
  });
  return response.criteria;
}

export async function submitCriteria(
  roomCode: string,
  token: string,
  body: CriteriaInput,
  signal?: AbortSignal,
): Promise<MyCriteriaDto> {
  const response = await apiRequest(`${roomPath(roomCode)}/context/criteria/me/submit`, {
    method: 'POST',
    body: toCriteriaInput(body),
    token,
    signal,
    schema: savedCriteriaResponseSchema,
  });
  return response.criteria;
}

export function getContextStatus(
  roomCode: string,
  token: string,
  signal?: AbortSignal,
): Promise<ContextStatusDto> {
  return apiRequest(`${roomPath(roomCode)}/context/status`, {
    token,
    signal,
    schema: contextStatusSchema,
  });
}

export async function generateDeck(
  roomCode: string,
  token: string,
  body?: GenerateDeckBody,
  signal?: AbortSignal,
): Promise<MasterDeckDto | null> {
  const response = await apiRequest(`${roomPath(roomCode)}/deck/generate`, {
    method: 'POST',
    body,
    token,
    signal,
    schema: generateDeckResponseSchema,
  });
  return response.deck;
}

export function getContextState(
  roomCode: string,
  token: string,
  signal?: AbortSignal,
): Promise<ContextStateDto> {
  return apiRequest(`${roomPath(roomCode)}/context/state`, {
    token,
    signal,
    schema: contextStateSchema,
  });
}

export async function getDeck(
  roomCode: string,
  token: string,
  signal?: AbortSignal,
): Promise<MasterDeckDto> {
  const response = await apiRequest(`${roomPath(roomCode)}/deck`, {
    token,
    signal,
    schema: deckResponseSchema,
  });
  return response.deck;
}
