import { ApiError } from '../api/client';
import { getLobby } from '../api/rooms';
import { clearSession, getSession } from './session';

/** Serialize session lookup + join + storage across tabs when Web Locks is available. */
export function withRoomSessionLock<T>(
  roomCode: string,
  signal: AbortSignal,
  action: () => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  if (typeof navigator.locks?.request === 'function') {
    return navigator.locks.request(`swipeat:join:${roomCode}`, { signal }, async () => {
      signal.throwIfAborted();
      return action();
    });
  }
  // Without Web Locks, callers still prevent duplicate submits in this page.
  return action();
}

/** A temporary lookup failure must never turn a stored participant into a new join. */
export async function hasValidRoomSession(roomCode: string, signal: AbortSignal): Promise<boolean> {
  while (!signal.aborted) {
    const stored = getSession(roomCode);
    if (!stored) return false;
    try {
      await getLobby(roomCode, stored.participantToken, signal);
      signal.throwIfAborted();
      return true;
    } catch (cause) {
      signal.throwIfAborted();
      if (
        !(cause instanceof ApiError) ||
        !['INVALID_SESSION', 'NOT_A_PARTICIPANT'].includes(cause.code)
      )
        throw cause;
      // An older lookup must not clear a replacement session saved in another tab.
      const current = getSession(roomCode);
      if (current && current.participantToken !== stored.participantToken) continue;
      clearSession(roomCode);
      return false;
    }
  }
  signal.throwIfAborted();
  return false;
}
