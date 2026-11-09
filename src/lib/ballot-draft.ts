export interface BallotChoice {
  placeId: string;
  action: 'LIKE' | 'DISLIKE' | 'SUPERLIKE';
}

export interface BallotDraft {
  roomCode: string;
  choices: Record<string, BallotChoice>;
  updatedAt: string;
}

function draftKey(roomCode: string): string {
  return `swipeat:ballot-draft:${roomCode.trim().toUpperCase()}`;
}

/**
 * Saves uncommitted ballot choices locally (T10).
 */
export function saveBallotDraft(roomCode: string, draft: BallotDraft): void {
  try {
    localStorage.setItem(draftKey(roomCode), JSON.stringify(draft));
  } catch {
    // Non-blocking best-effort
  }
}

/**
 * Retrieves uncommitted ballot draft for a room.
 */
export function getBallotDraft(roomCode: string): BallotDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(roomCode));
    if (!raw) return null;
    return JSON.parse(raw) as BallotDraft;
  } catch {
    return null;
  }
}

/**
 * Clears uncommitted ballot draft (T10/T14: called on terminal state, submission, or room end).
 */
export function clearBallotDraft(roomCode: string): void {
  try {
    localStorage.removeItem(draftKey(roomCode));
  } catch {
    // Non-blocking best-effort
  }
}
