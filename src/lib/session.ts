import { z } from 'zod';

import { participantTokenSchema } from '../api/schemas';

const sessionSchema = z.object({
  participantId: z.uuid(),
  participantToken: participantTokenSchema,
});

export type StoredSession = z.infer<typeof sessionSchema>;

export class SessionStorageError extends Error {
  readonly code = 'SESSION_STORAGE_UNAVAILABLE';

  constructor() {
    super('Unable to save the room session in this browser.');
    this.name = 'SessionStorageError';
  }
}

function sessionKey(roomCode: string): string {
  return `swipeat:session:${roomCode.trim().toUpperCase()}`;
}

/** Store only the participant identity/token, shared by tabs on the same origin. */
export function saveSession(roomCode: string, session: StoredSession): void {
  const parsed = sessionSchema.safeParse(session);
  if (!parsed.success) throw new TypeError('A participant id and token are required.');

  try {
    localStorage.setItem(sessionKey(roomCode), JSON.stringify(parsed.data));
  } catch {
    // Do not silently navigate to a lobby whose session was never persisted.
    throw new SessionStorageError();
  }
}

/** Read storage afresh so a session cleared in another tab is not cached here. */
export function getSession(roomCode: string): StoredSession | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(sessionKey(roomCode));
  } catch {
    return null;
  }
  if (raw === null) return null;

  try {
    const payload: unknown = JSON.parse(raw);
    const parsed = sessionSchema.safeParse(payload);
    if (parsed.success) return parsed.data;
  } catch {
    // Malformed JSON is an unusable session, not a page-level error.
  }

  clearSession(roomCode);
  return null;
}

/** Best-effort cleanup; false indicates the browser blocked storage access. */
export function clearSession(roomCode: string): boolean {
  try {
    localStorage.removeItem(sessionKey(roomCode));
    return true;
  } catch {
    return false;
  }
}
