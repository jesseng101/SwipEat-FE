// Local vote draft (contract section 6, E3-T10). FE only: never sent to the server (FR-14, NFR-10).
// Pure storage module. It does not touch the voting store or the UI, so gestures (T09),
// submit (T13) and the multi-tab lease (T11) can call it without coupling.

import { z } from 'zod';

import type { BallotDecision, LocalVoteDraft, VotingEntryDto } from '../api/types';

export const VOTE_DRAFT_PREFIX = 'swipeat:vote-draft:';

const draftSchema = z.object({
  schemaVersion: z.literal(1),
  participantId: z.string().min(1),
  roomCode: z.string(),
  roundId: z.string().min(1),
  deckId: z.string().min(1),
  deckVersion: z.number().int().positive(),
  choices: z.record(z.string().min(1), z.enum(['LIKE', 'PASS'])),
  cursor: z.number().int().min(0),
  lastAction: z.object({ placeId: z.string().min(1), undoable: z.boolean() }).nullable(),
  phase: z.enum(['SWIPE', 'REVIEW']),
  superLikePlaceId: z.string().min(1).nullable(),
  updatedAt: z.string().min(1),
});

/** Why a stored draft was thrown away instead of restored (BR-25, FR-13, VE-08). */
export type VoteDraftDiscardReason =
  'CORRUPT' | 'SCHEMA' | 'PARTICIPANT' | 'ROUND' | 'DECK' | 'VERSION' | 'INCONSISTENT';

export type VoteDraftLoadResult =
  | { status: 'RESTORED'; draft: LocalVoteDraft }
  | { status: 'NONE' }
  | { status: 'DISCARDED'; reason: VoteDraftDiscardReason }
  /** Browser storage is blocked (VE-09): show a warning and keep working in memory. */
  | { status: 'UNAVAILABLE' };

export type VoteDraftSaveResult = 'SAVED' | 'UNAVAILABLE';

/** The slice of the voting entry (section 4.1) a draft is matched against. */
export type VoteDraftEntry = Pick<VotingEntryDto, 'roundId' | 'deckId' | 'deckVersion'> & {
  me: { participantId: string };
  places: ReadonlyArray<{ placeId: string }>;
};

export function voteDraftKey(participantId: string, roundId: string): string {
  return `${VOTE_DRAFT_PREFIX}${participantId}:${roundId}`;
}

/** Read the global afresh each time; touching it can throw when site data is blocked. */
function getStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function createVoteDraft(
  input: Omit<LocalVoteDraft, 'schemaVersion' | 'updatedAt'>,
  now: Date = new Date(),
): LocalVoteDraft {
  return {
    ...input,
    schemaVersion: 1,
    choices: { ...input.choices },
    lastAction: input.lastAction ? { ...input.lastAction } : null,
    updatedAt: now.toISOString(),
  };
}

/** Best effort: a blocked or full storage must never break voting (VE-09, FR-15). */
export function saveVoteDraft(draft: LocalVoteDraft): VoteDraftSaveResult {
  const storage = getStorage();
  if (!storage) return 'UNAVAILABLE';
  try {
    storage.setItem(voteDraftKey(draft.participantId, draft.roundId), JSON.stringify(draft));
    return 'SAVED';
  } catch {
    return 'UNAVAILABLE';
  }
}

/** Best effort cleanup; false means storage was blocked. */
export function deleteVoteDraft(participantId: string, roundId: string): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.removeItem(voteDraftKey(participantId, roundId));
    return true;
  } catch {
    return false;
  }
}

function discard(
  participantId: string,
  roundId: string,
  reason: VoteDraftDiscardReason,
): VoteDraftLoadResult {
  deleteVoteDraft(participantId, roundId);
  return { status: 'DISCARDED', reason };
}

/** True when the draft's own decisions describe exactly the cards before the cursor. */
function isConsistent(draft: LocalVoteDraft, placeIds: readonly string[]): boolean {
  const total = placeIds.length;
  if (draft.cursor > total) return false;
  const decided = Object.keys(draft.choices);
  if (decided.length !== draft.cursor) return false;
  for (let i = 0; i < draft.cursor; i += 1) {
    if (draft.choices[placeIds[i]!] === undefined) return false;
  }
  if (draft.phase === 'REVIEW' && draft.cursor !== total) return false;
  if (draft.phase === 'SWIPE' && draft.cursor >= total) return false;
  if (draft.superLikePlaceId !== null) {
    if (draft.phase !== 'REVIEW' || draft.choices[draft.superLikePlaceId] !== 'LIKE') return false;
  }
  return true;
}

/**
 * Single-step Undo survives a refresh only if it still points at the card just decided
 * (BR-21, BR-27, FR-36). Anything else is dropped without discarding the draft.
 */
function validUndo(
  draft: LocalVoteDraft,
  placeIds: readonly string[],
): LocalVoteDraft['lastAction'] {
  const action = draft.lastAction;
  if (!action || !action.undoable || draft.phase !== 'SWIPE' || draft.cursor < 1) return null;
  return placeIds[draft.cursor - 1] === action.placeId ? { ...action } : null;
}

/**
 * Restore only when schema, participant, round, deck and deck version all match the entry
 * (BR-25). A mismatching or malformed draft is deleted, never parked for reuse (VE-08).
 */
export function loadVoteDraft(entry: VoteDraftEntry): VoteDraftLoadResult {
  const participantId = entry.me.participantId;
  const storage = getStorage();
  if (!storage) return { status: 'UNAVAILABLE' };

  let raw: string | null;
  try {
    raw = storage.getItem(voteDraftKey(participantId, entry.roundId));
  } catch {
    return { status: 'UNAVAILABLE' };
  }
  if (raw === null) return { status: 'NONE' };

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return discard(participantId, entry.roundId, 'CORRUPT');
  }
  if (typeof payload === 'object' && payload !== null && 'schemaVersion' in payload) {
    if ((payload as { schemaVersion: unknown }).schemaVersion !== 1) {
      return discard(participantId, entry.roundId, 'SCHEMA');
    }
  }
  const parsed = draftSchema.safeParse(payload);
  if (!parsed.success) return discard(participantId, entry.roundId, 'CORRUPT');

  const draft: LocalVoteDraft = parsed.data;
  if (draft.participantId !== participantId)
    return discard(participantId, entry.roundId, 'PARTICIPANT');
  if (draft.roundId !== entry.roundId) return discard(participantId, entry.roundId, 'ROUND');
  if (draft.deckId !== entry.deckId) return discard(participantId, entry.roundId, 'DECK');
  if (draft.deckVersion !== entry.deckVersion)
    return discard(participantId, entry.roundId, 'VERSION');

  const placeIds = entry.places.map((p) => p.placeId);
  if (!isConsistent(draft, placeIds)) return discard(participantId, entry.roundId, 'INCONSISTENT');

  return { status: 'RESTORED', draft: { ...draft, lastAction: validUndo(draft, placeIds) } };
}

/**
 * Shared-browser privacy: on entering a round, remove every other saved vote draft
 * (other rounds and other participants). Returns how many were removed.
 */
export function sweepVoteDrafts(keep: { participantId: string; roundId: string }): number {
  const storage = getStorage();
  if (!storage) return 0;
  const keepKey = voteDraftKey(keep.participantId, keep.roundId);
  try {
    const stale: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key !== null && key.startsWith(VOTE_DRAFT_PREFIX) && key !== keepKey) stale.push(key);
    }
    for (const key of stale) storage.removeItem(key);
    return stale.length;
  } catch {
    return 0;
  }
}

/**
 * Contract section 6: delete on 403 / 410 from a voting call; keep on timeout, network
 * error and 5xx (BR-17, BR-24, FR-35). Accepted submit, terminated, closed and expired
 * are deleted by the caller through deleteVoteDraft.
 */
export function shouldDeleteDraftAfterFailure(httpStatus: number | undefined): boolean {
  return httpStatus === 403 || httpStatus === 410;
}

/** The fields a restored draft puts back into the local voting state. */
export function draftToVotingState(draft: LocalVoteDraft): {
  choices: Record<string, BallotDecision>;
  cursor: number;
  lastAction: LocalVoteDraft['lastAction'];
  superLikePlaceId: string | null;
  phase: 'SWIPE' | 'REVIEW';
} {
  return {
    choices: { ...draft.choices },
    cursor: draft.cursor,
    lastAction: draft.lastAction ? { ...draft.lastAction } : null,
    superLikePlaceId: draft.superLikePlaceId,
    phase: draft.phase,
  };
}

/**
 * Terminal/eligibility paths (BR-18, FR-34): remove every saved vote draft of this participant
 * from this browser, optionally restricted to a known room. Returns how many were removed.
 */
export function clearVoteDrafts(participantId: string, roomCode?: string): number {
  const storage = getStorage();
  if (!storage) return 0;
  const prefix = `${VOTE_DRAFT_PREFIX}${participantId}:`;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key === null || !key.startsWith(prefix)) continue;
      if (roomCode !== undefined) {
        try {
          const draft = draftSchema.safeParse(JSON.parse(storage.getItem(key) ?? 'null'));
          if (!draft.success || draft.data.roomCode.toUpperCase() !== roomCode.toUpperCase())
            continue;
        } catch {
          continue;
        }
      }
      keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
    return keys.length;
  } catch {
    return 0;
  }
}
