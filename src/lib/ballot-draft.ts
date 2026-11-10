import { z } from 'zod';

export const BALLOT_DRAFT_SCHEMA_VERSION = 1;

export const ballotActionSchema = z.enum(['LIKE', 'PASS']);
export type BallotAction = z.infer<typeof ballotActionSchema>;

export const ballotChoiceSchema = z.object({
  placeId: z.string().min(1),
  action: ballotActionSchema,
});
export type BallotChoice = z.infer<typeof ballotChoiceSchema>;

export const ballotDraftSchema = z.object({
  version: z.literal(BALLOT_DRAFT_SCHEMA_VERSION),
  roomCode: z.string().min(1),
  participantId: z.string().min(1),
  roundId: z.string().min(1),
  choices: z.record(z.string(), ballotChoiceSchema),
  superLikePlaceId: z.string().nullable().optional(),
  cursorIndex: z.number().int().nonnegative().default(0),
  isReviewing: z.boolean().default(false),
  lastUndoneChoice: ballotChoiceSchema.nullable().optional(),
  tabOwnerId: z.string().optional(),
  updatedAt: z.string(),
});
export type BallotDraft = z.infer<typeof ballotDraftSchema>;
export type BallotDraftInput = z.input<typeof ballotDraftSchema>;

export interface BallotDraftScope {
  roomCode: string;
  participantId: string;
  roundId: string;
}

export function getBallotDraftKey(scope: BallotDraftScope): string {
  return `swipeat:ballot-draft:v${BALLOT_DRAFT_SCHEMA_VERSION}:${scope.roomCode.trim().toUpperCase()}:${scope.participantId}:${scope.roundId}`;
}

const ROOM_PREFIX = 'swipeat:ballot-draft:';

/**
 * Saves uncommitted ballot choices locally with validation (T10 / AC-05).
 * Returns true if saved, or false if storage is disabled/quota exceeded (FR-15, AC-05.4).
 */
export function saveBallotDraft(
  scope: BallotDraftScope,
  draft: Partial<Omit<BallotDraftInput, 'version' | 'roomCode' | 'participantId' | 'roundId'>> & {
    choices: Record<string, BallotChoice>;
  },
): boolean {
  try {
    const fullDraft = {
      ...draft,
      version: BALLOT_DRAFT_SCHEMA_VERSION,
      roomCode: scope.roomCode.trim().toUpperCase(),
      participantId: scope.participantId,
      roundId: scope.roundId,
      updatedAt: draft.updatedAt || new Date().toISOString(),
    };

    const parsed = ballotDraftSchema.safeParse(fullDraft);
    if (!parsed.success) {
      return false;
    }

    localStorage.setItem(getBallotDraftKey(scope), JSON.stringify(parsed.data));
    return true;
  } catch {
    return false;
  }
}

/**
 * Retrieves uncommitted ballot draft for a specific participant and round (AC-05.2).
 * Deletes mismatched/corrupt drafts and returns null.
 */
export function getBallotDraft(scope: BallotDraftScope): BallotDraft | null {
  const targetKey = getBallotDraftKey(scope);
  try {
    // Clean up old round drafts for this room + participant to prevent cross-round leakage (AC-05.2)
    const participantPrefix = `${ROOM_PREFIX}v${BALLOT_DRAFT_SCHEMA_VERSION}:${scope.roomCode.trim().toUpperCase()}:${scope.participantId}:`;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(participantPrefix) && key !== targetKey) {
        localStorage.removeItem(key);
      }
    }

    const raw = localStorage.getItem(targetKey);
    if (!raw) return null;

    const json = JSON.parse(raw);
    const parsed = ballotDraftSchema.safeParse(json);
    if (!parsed.success) {
      localStorage.removeItem(targetKey);
      return null;
    }

    return parsed.data;
  } catch {
    try {
      localStorage.removeItem(targetKey);
    } catch {
      // ignore
    }
    return null;
  }
}

/**
 * Clears uncommitted ballot draft for a specific scope or all drafts for a room (T10/T14).
 */
export function clearBallotDraft(target: BallotDraftScope | string): void {
  try {
    if (typeof target === 'string') {
      const roomUpper = target.trim().toUpperCase();
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.includes(`:${roomUpper}:`)) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    } else {
      localStorage.removeItem(getBallotDraftKey(target));
    }
  } catch {
    // Non-blocking best-effort
  }
}
