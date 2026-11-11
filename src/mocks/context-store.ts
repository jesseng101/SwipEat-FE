import { z } from 'zod';

import { masterDeckSchema, myCriteriaDtoSchema, roundDtoSchema } from '../api/context-schemas';
import type {
  ContextStateDto,
  ContextStatusDto,
  CriteriaInput,
  MyCriteriaDto,
  RoomDto,
} from '../api/types';
import {
  criteriaDetails,
  criteriaDraftSchema,
  criteriaSubmitSchema,
} from '../lib/context-validation';
import { roomCodeSchema } from '../lib/validation';
import { buildMockDeck } from './context-fixtures';
import { MockApiError, mockRoomStore, type MockRoomStore } from './room-store';

export const MOCK_CONTEXT_STORAGE_KEY = 'swipeat:mock:context:v1';
export const MOCK_CONTEXT_EVENT = 'swipeat:mock:context-changed';
const roundSchema = roundDtoSchema.extend({
  roomCreatedAt: z.string(),
  members: z.array(z.uuid()),
  excluded: z.array(z.uuid()),
  criteria: z.record(z.string(), myCriteriaDtoSchema),
  deck: masterDeckSchema.nullable(),
  noMatchFingerprint: z.string().nullable(),
  lastFailure: z.literal('GENERATION_FAILED').nullable().optional(),
  /** Set by the first generate that passes its checks; `members` is then the Included set. */
  includedLocked: z.boolean().optional(),
});
const snapshotSchema = z.record(z.string(), roundSchema);
type MockRound = z.infer<typeof roundSchema>;
export interface MockGeneration {
  roundNo: number;
  room: RoomDto;
  criteria: CriteriaInput[];
}

function inputOf(c: MyCriteriaDto): CriteriaInput {
  return {
    radiusKm: c.radiusKm,
    budget: c.budget,
    cuisines: c.cuisines,
    dietary: c.dietary,
    allergies: c.allergies,
  };
}
function fingerprint(round: MockRound) {
  return JSON.stringify(
    round.members
      .filter((id) => round.criteria[id]?.status === 'SUBMITTED')
      .sort()
      .map((id) => {
        const c = round.criteria[id]!;
        return [
          id,
          c.radiusKm,
          c.budget,
          [...c.cuisines].sort(),
          [...c.dietary].sort(),
          [...c.allergies].sort(),
        ];
      }),
  );
}
function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** All calls run inside the existing MockRoomStore lock, shared by join/start/generate. */
export class MockContextStore {
  private rounds: Record<string, MockRound> = {};
  constructor(
    private rooms: MockRoomStore = mockRoomStore,
    private storage: Storage | null = browserStorage(),
  ) {}
  reset() {
    this.rounds = {};
    this.storage?.removeItem(MOCK_CONTEXT_STORAGE_KEY);
  }
  async run<T>(action: () => T | Promise<T>): Promise<T> {
    if (this.storage) {
      const raw = this.storage.getItem(MOCK_CONTEXT_STORAGE_KEY);
      try {
        this.rounds = raw ? snapshotSchema.parse(JSON.parse(raw) as unknown) : {};
      } catch {
        this.rounds = {};
      }
    }
    const before = JSON.stringify(this.rounds);
    try {
      const result = await action();
      const after = JSON.stringify(this.rounds);
      if (after !== before) {
        this.storage?.setItem(MOCK_CONTEXT_STORAGE_KEY, after);
        // No private values in a room-wide invalidation event.
        window.dispatchEvent(new Event(MOCK_CONTEXT_EVENT));
      }
      return result;
    } catch (error) {
      this.rounds = JSON.parse(before) as Record<string, MockRound>;
      throw error;
    }
  }
  // Host actions require a round but do not require the Host to be included in it.
  access(
    input: string,
    token: string | null,
    member = false,
    host = false,
    editable = false,
    needsRound = member,
  ) {
    const parsed = roomCodeSchema.safeParse(input);
    if (!parsed.success) throw new MockApiError('INVALID_ROOM_CODE', 400);
    const code = parsed.data;
    const lobby = this.rooms.lobby(code, token);
    const me = this.rooms.participantFor(code, token);
    if (this.rounds[code]?.roomCreatedAt !== lobby.room.createdAt) delete this.rounds[code];
    const stored = this.rounds[code];
    const round = stored?.phase !== 'CANCELLED' ? stored : undefined;
    if (round) {
      const ids = new Set(lobby.participants.map((p) => p.participantId));
      // After the lock a departed Included submission stays in the snapshot (BR-37, §8.3);
      // a departed record that is back in DRAFT has no valid submission and is dropped.
      const kept = (id: string) =>
        ids.has(id) ||
        (round.includedLocked === true && round.criteria[id]?.status === 'SUBMITTED');
      round.members = round.members.filter(kept);
      for (const id of Object.keys(round.criteria)) if (!kept(id)) delete round.criteria[id];
    }
    if (needsRound && !round) throw new MockApiError('CONTEXT_NOT_STARTED', 409);
    if (member && !round!.members.includes(me.participantId))
      throw new MockApiError('NOT_IN_CURRENT_ROUND', 403);
    if (host && me.role !== 'HOST') throw new MockApiError('NOT_HOST', 403);
    if (editable && round && ['GENERATING', 'DECK_READY'].includes(round.phase))
      throw new MockApiError('CRITERIA_LOCKED', 409);
    return { code, lobby, me, round };
  }
  private statusOf(round: MockRound, lobby: ReturnType<MockRoomStore['lobby']>): ContextStatusDto {
    const participants = lobby.participants
      .filter((p) => round.members.includes(p.participantId))
      .map((p) => ({
        participantId: p.participantId,
        nickname: p.nickname,
        role: p.role,
        connectionStatus: p.connectionStatus,
        criteriaStatus: round.criteria[p.participantId]?.status ?? ('NOT_STARTED' as const),
      }));
    // Counts use `members`, so a departed Included submission still counts (§8.3).
    const totalCount = round.members.length;
    const submittedCount = round.members.filter(
      (id) => round.criteria[id]?.status === 'SUBMITTED',
    ).length;
    const pendingCount = totalCount - submittedCount;
    const sameInput = round.phase === 'NO_MATCH' || fingerprint(round) === round.noMatchFingerprint;
    const blockingReason =
      totalCount < 3
        ? 'TOO_FEW_PARTICIPANTS'
        : submittedCount < 3 || (round.includedLocked && pendingCount > 0)
          ? 'NOT_ENOUGH_SUBMISSIONS'
          : sameInput
            ? 'NO_MATCH_UNCHANGED'
            : null;
    const canGenerate = round.phase === 'COLLECTING' && blockingReason === null;
    return {
      round: { roundNo: round.roundNo, phase: round.phase, startedAt: round.startedAt },
      participants,
      totalCount,
      submittedCount,
      pendingCount,
      canGenerate,
      requiresConfirmation: canGenerate && pendingCount > 0,
      blockingReason,
    };
  }
  state(code: string, token: string | null): ContextStateDto {
    const { round, lobby, me } = this.access(code, token);
    const inRound = round?.members.includes(me.participantId) ?? false;
    return {
      round: round
        ? { roundNo: round.roundNo, phase: round.phase, startedAt: round.startedAt }
        : null,
      me: {
        participantId: me.participantId,
        role: me.role,
        inRound,
        participation: !round
          ? null
          : inRound
            ? round.includedLocked
              ? 'INCLUDED'
              : 'ROSTER'
            : round.excluded.includes(me.participantId)
              ? 'EXCLUDED'
              : 'WAITING',
        waitingReason:
          !round || inRound
            ? null
            : round.excluded.includes(me.participantId)
              ? 'NOT_SUBMITTED_WHEN_PROCEEDED'
              : 'JOINED_DURING_ROUND',
      },
      status: round ? this.statusOf(round, lobby) : null,
      myCriteria: inRound ? (round!.criteria[me.participantId] ?? null) : null,
      deck: inRound && round?.phase === 'DECK_READY' ? round.deck : null,
    };
  }
  start(code: string, token: string | null) {
    const { code: normalized, round, lobby } = this.access(code, token, false, true);
    if (round?.phase === 'DECK_READY') throw new MockApiError('DECK_ALREADY_FINALIZED', 409);
    if (round) return { created: false, state: this.state(code, token) };
    if (lobby.participants.length < 3) throw new MockApiError('NOT_ENOUGH_PARTICIPANTS', 409);
    this.rounds[normalized] = {
      roundNo: (this.rounds[normalized]?.roundNo ?? 0) + 1,
      phase: 'COLLECTING',
      startedAt: new Date().toISOString(),
      roomCreatedAt: lobby.room.createdAt,
      members: lobby.participants.map((p) => p.participantId),
      excluded: [],
      criteria: {},
      deck: null,
      noMatchFingerprint: null,
    };
    return { created: true, state: this.state(code, token) };
  }
  cancel(code: string, token: string | null) {
    const { round } = this.access(code, token, false, true, true, true);
    if (!round) throw new MockApiError('CONTEXT_NOT_STARTED', 409);
    round.phase = 'CANCELLED';
    round.criteria = {};
    round.members = [];
    round.excluded = [];
  }
  criteria(code: string, token: string | null) {
    const { round, me } = this.access(code, token, true);
    return round!.criteria[me.participantId] ?? null;
  }
  save(code: string, token: string | null, input: unknown, submit: boolean) {
    const { round, me } = this.access(code, token, true, false, true);
    const result = (submit ? criteriaSubmitSchema : criteriaDraftSchema).safeParse(input);
    if (!result.success)
      throw new MockApiError('VALIDATION_ERROR', 400, criteriaDetails(result.error));
    const previous = round!.criteria[me.participantId];
    const changed = !previous || JSON.stringify(inputOf(previous)) !== JSON.stringify(result.data);
    if (round!.phase === 'NO_MATCH' && (!submit || changed)) round!.phase = 'COLLECTING';
    const now = new Date().toISOString();
    const criteria: MyCriteriaDto = {
      ...result.data,
      status: submit ? 'SUBMITTED' : 'DRAFT',
      version: (previous?.version ?? 0) + 1,
      submittedAt: submit ? now : null,
      updatedAt: now,
    };
    round!.criteria[me.participantId] = criteria;
    return criteria;
  }
  status(code: string, token: string | null) {
    const { round, lobby } = this.access(code, token);
    if (!round) throw new MockApiError('CONTEXT_NOT_STARTED', 409);
    return this.statusOf(round, lobby);
  }
  async beginGenerate(
    code: string,
    token: string | null,
    body: unknown,
    readRequest?: () => Promise<unknown>,
  ): Promise<{ existing: MasterDeck } | MockGeneration> {
    const { round, lobby } = this.access(code, token, false, true, false, true);
    if (!round) throw new MockApiError('CONTEXT_NOT_STARTED', 409);
    if (round.phase === 'DECK_READY') return { existing: round.deck! };
    if (round.phase === 'GENERATING') throw new MockApiError('GENERATION_IN_PROGRESS', 409);
    if (round.phase === 'NO_MATCH' || fingerprint(round) === round.noMatchFingerprint)
      throw new MockApiError('CRITERIA_UNCHANGED', 409);
    const status = this.statusOf(round, lobby);
    if (status.totalCount < 3) throw new MockApiError('NOT_ENOUGH_PARTICIPANTS', 409);
    // No second Proceed: once locked, every Included Participant must be submitted (BR-08, BR-34).
    if (status.blockingReason === 'NOT_ENOUGH_SUBMISSIONS')
      throw new MockApiError('NOT_ENOUGH_SUBMISSIONS', 409);
    const parsed = z
      .strictObject({ proceedWithSubmittedOnly: z.boolean().optional() })
      .safeParse((readRequest ? await readRequest() : body) ?? {});
    if (!parsed.success) throw new MockApiError('VALIDATION_ERROR', 400);
    if (status.pendingCount && parsed.data.proceedWithSubmittedOnly !== true)
      throw new MockApiError('CONFIRMATION_REQUIRED', 409);
    if (!round.includedLocked) {
      const pending = round.members.filter((id) => round.criteria[id]?.status !== 'SUBMITTED');
      round.excluded.push(...pending);
      round.members = round.members.filter((id) => !pending.includes(id));
      round.includedLocked = true;
    }
    round.phase = 'GENERATING';
    round.lastFailure = null;
    return {
      roundNo: round.roundNo,
      room: lobby.room,
      criteria: structuredClone(round.members.map((id) => inputOf(round.criteria[id]!))),
    };
  }
  finishGenerate(
    code: string,
    job: MockGeneration,
    failure?: 'GENERATION_FAILED' | 'NO_MATCHING_PLACES',
  ) {
    const normalized = roomCodeSchema.parse(code);
    this.rooms.availableForContext(normalized);
    const round = this.rounds[normalized];
    if (!round || round.roundNo !== job.roundNo || round.phase !== 'GENERATING')
      throw new MockApiError('CONTEXT_NOT_STARTED', 409);
    if (failure === 'GENERATION_FAILED') {
      round.phase = 'COLLECTING';
      round.lastFailure = 'GENERATION_FAILED';
      return { error: failure, status: 503 };
    }
    const deck =
      failure === 'NO_MATCHING_PLACES' ? null : buildMockDeck(job.room, job.roundNo, job.criteria);
    if (!deck) {
      round.phase = 'NO_MATCH';
      round.noMatchFingerprint = fingerprint(round);
      return { error: 'NO_MATCHING_PLACES' as const, status: 422 };
    }
    round.phase = 'DECK_READY';
    round.deck = deck;
    return { deck };
  }
  deck(code: string, token: string | null) {
    const { round } = this.access(code, token, true);
    if (!round!.deck) throw new MockApiError('DECK_NOT_FOUND', 404);
    return round!.deck;
  }
}
type MasterDeck = z.infer<typeof masterDeckSchema>;
export const mockContextStore = new MockContextStore();
