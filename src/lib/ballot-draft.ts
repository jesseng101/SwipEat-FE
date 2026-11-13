import { z } from 'zod';

// TODO (T09/T10 / #40): Resolve schema/version/phase alignment for the persisted ballot draft
// shape after a shared route/data-layer decision is established across voting flows.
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
  roundId: z.string().min(1),
  participantId: z.string().min(1),
  deckId: z.string().min(1),
  deckVersion: z.number().int().positive(),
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
  roundId: string;
  participantId: string;
  deckId: string;
  deckVersion: number;
}

export function getBallotDraftKey(scope: BallotDraftScope): string {
  return `swipeat:ballot-draft:v${BALLOT_DRAFT_SCHEMA_VERSION}:${scope.roomCode.trim().toUpperCase()}:${scope.roundId}:${scope.participantId}:${scope.deckId}:${scope.deckVersion}`;
}

const ROOM_PREFIX = 'swipeat:ballot-draft:';

/**
 * Saves uncommitted ballot choices locally with validation (T10 / AC-05).
 * Scoped by schema version, roomCode, roundId, participantId, deckId, and deckVersion (BR-25, FR-13, Contract §6).
 * Returns true if saved, or false if storage is disabled/quota exceeded (FR-15, AC-05.4).
 */
export function saveBallotDraft(
  scope: BallotDraftScope,
  draft: Partial<
    Omit<
      BallotDraftInput,
      'version' | 'roomCode' | 'roundId' | 'participantId' | 'deckId' | 'deckVersion'
    >
  > & {
    choices: Record<string, BallotChoice>;
  },
): boolean {
  try {
    const fullDraft = {
      ...draft,
      version: BALLOT_DRAFT_SCHEMA_VERSION,
      roomCode: scope.roomCode.trim().toUpperCase(),
      roundId: scope.roundId,
      participantId: scope.participantId,
      deckId: scope.deckId,
      deckVersion: scope.deckVersion,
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
 * Retrieves uncommitted ballot draft for a specific participant, round, deck, and deck version (AC-05.2, BR-25).
 * Removes stale round/deck versions, corrupt, or mismatched drafts and returns null.
 */
export function getBallotDraft(scope: BallotDraftScope): BallotDraft | null {
  const targetKey = getBallotDraftKey(scope);
  try {
    // Clean up old round/deck/version drafts for this room + participant to prevent cross-round leakage (AC-05.2).
    // Collect keys first before removing to never mutate localStorage during forward iteration.
    const roomUpper = scope.roomCode.trim().toUpperCase();
    const staleKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        key.startsWith(`${ROOM_PREFIX}v${BALLOT_DRAFT_SCHEMA_VERSION}:${roomUpper}:`) &&
        key.includes(`:${scope.participantId}:`) &&
        key !== targetKey
      ) {
        staleKeys.push(key);
      }
    }
    staleKeys.forEach((key) => localStorage.removeItem(key));

    const raw = localStorage.getItem(targetKey);
    if (!raw) return null;

    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      localStorage.removeItem(targetKey);
      return null;
    }

    const parsed = ballotDraftSchema.safeParse(json);
    if (!parsed.success) {
      localStorage.removeItem(targetKey);
      return null;
    }

    // Verify scope matches the loaded draft content
    if (
      parsed.data.roomCode !== scope.roomCode.trim().toUpperCase() ||
      parsed.data.roundId !== scope.roundId ||
      parsed.data.participantId !== scope.participantId ||
      parsed.data.deckId !== scope.deckId ||
      parsed.data.deckVersion !== scope.deckVersion
    ) {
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
 *
 * NOTE: Passing a roomCode string intentionally clears every participant's draft
 * for that room on a shared browser to prevent stale ballot leakage across sessions.
 */
export function clearBallotDraft(target: BallotDraftScope | string): void {
  try {
    if (typeof target === 'string') {
      const roomUpper = target.trim().toUpperCase();
      if (!roomUpper) return;

      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(ROOM_PREFIX)) continue;

        const remainder = key.slice(ROOM_PREFIX.length);
        const parts = remainder.split(':');
        // Schema key structure:
        // Versioned: swipeat:ballot-draft:v<version>:<ROOM>:<roundId>:<participantId>:<deckId>:<deckVersion>
        // Unversioned: swipeat:ballot-draft:<ROOM>:<roundId>...
        let candidateRoom = '';
        const firstPart = parts[0];
        const secondPart = parts[1];
        if (
          firstPart &&
          secondPart &&
          firstPart.startsWith('v') &&
          /^\d+$/.test(firstPart.slice(1))
        ) {
          candidateRoom = secondPart;
        } else if (firstPart) {
          candidateRoom = firstPart;
        }

        if (candidateRoom === roomUpper) {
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
