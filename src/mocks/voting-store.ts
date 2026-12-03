import { z } from 'zod';
import type {
  AcceptedBallotDto,
  SubmitBallotBody,
  VotingEntryDto,
  VotingStatusDto,
} from '../api/types';
import { acceptedBallotSchema, submitBallotBodySchema } from '../api/voting-schemas';
import { mockContextStore } from './context-store';
import { MockApiError } from './room-store';

const key = 'swipeat:mock:ballots:v1';
export const MOCK_VOTING_EVENT = 'swipeat:mock:voting-changed';
/** Synthetic, deterministic IDs only; never used for real ballot hashing/security. */
export function mockVotingId(value: string) {
  let hash = 2166136261;
  for (const c of value) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  const hex = hash.toString(16).padStart(8, '0');
  return `${hex}-0000-4000-8000-${hex}0000`;
}
export function mockVotingRoundId(
  code: string,
  createdAt: string,
  roundNo: number,
  startedAt: string,
) {
  return mockVotingId(`${code.toUpperCase()}:${createdAt}:${roundNo}:${startedAt}`);
}
function read() {
  const parsed = z
    .record(z.string(), acceptedBallotSchema)
    .safeParse(JSON.parse(localStorage.getItem(key) ?? '{}'));
  if (!parsed.success) throw new MockApiError('INTERNAL_ERROR', 500);
  return parsed.data;
}
export type MockVotingScenario = {
  size?: 1 | 12 | 20;
  error?: string;
  timeout?: boolean;
  loseResponse?: boolean;
};
const scenarios = new Map<string, MockVotingScenario>();
function access(code: string, token: string | null) {
  const context = mockContextStore.access(code, token);
  if (!context.round) throw new MockApiError('CONTEXT_NOT_STARTED', 409);
  if (context.round.phase !== 'DECK_READY') throw new MockApiError('ROUND_NOT_READY', 409);
  if (!context.round.members.includes(context.me.participantId))
    throw new MockApiError('NOT_ROUND_PARTICIPANT', 403);
  const deck = context.round.deck;
  if (
    !deck ||
    deck.places.length < 1 ||
    deck.places.length > 20 ||
    deck.size !== deck.places.length ||
    new Set(deck.places.map((p) => p.placeId)).size !== deck.size
  )
    throw new MockApiError('DECK_INVALID', 409);
  const roundId = mockVotingRoundId(
    context.code,
    context.lobby.room.createdAt,
    context.round.roundNo,
    context.round.startedAt,
  );
  const deckId = mockVotingId(`${roundId}:deck`);
  const scenario = scenarios.get(context.code) ?? {};
  const places = deck.places.slice(0, scenario.size ?? deck.size).map((p) => ({
    placeId: p.placeId,
    rank: p.rank,
    name: p.name,
    photoUrl: p.photoUrl,
    menuPreview: p.menuPreview,
    address: p.address,
    priceLevel: p.priceLevel,
    rating: p.rating,
    distanceKm: p.distanceKm,
  }));
  return { ...context, roundId, deckId, places, scenario };
}
function statusOf(
  ctx: ReturnType<typeof access>,
  ballots: ReturnType<typeof read>,
): VotingStatusDto {
  const roster = ctx.lobby.participants
    .filter((p) => ctx.round!.members.includes(p.participantId))
    .sort(
      (a, b) =>
        Number(b.role === 'HOST') - Number(a.role === 'HOST') ||
        Date.parse(a.joinedAt) - Date.parse(b.joinedAt),
    )
    .map((p) => ({
      participantId: p.participantId,
      displayName: p.nickname,
      isHost: p.role === 'HOST',
      status: ballots[`${ctx.roundId}:${p.participantId}`]
        ? ('SUBMITTED' as const)
        : ('PENDING' as const),
    }));
  const times = Object.values(ballots)
    .filter((b) => b.roundId === ctx.roundId)
    .map((b) => b.acceptedAt)
    .sort();
  return { roundId: ctx.roundId, roster, updatedAt: times.at(-1) ?? ctx.round!.startedAt };
}
const normalized = (body: SubmitBallotBody) =>
  JSON.stringify([
    body.deckId,
    body.deckVersion,
    body.superLikePlaceId,
    [...body.choices]
      .sort((a, b) => a.placeId.localeCompare(b.placeId))
      .map((c) => [c.placeId, c.decision]),
  ]);
export const mockVotingStore = {
  configure(code: string, scenario: MockVotingScenario) {
    scenarios.set(code.toUpperCase(), scenario);
  },
  reset() {
    scenarios.clear();
    localStorage.removeItem(key);
  },
  access,
  entry(code: string, token: string | null): VotingEntryDto {
    const ctx = access(code, token);
    const snapshot = statusOf(ctx, read());
    return {
      roundId: ctx.roundId,
      deckId: ctx.deckId,
      deckVersion: 1,
      me: { participantId: ctx.me.participantId },
      places: ctx.places,
      myStatus: snapshot.roster.find((p) => p.participantId === ctx.me.participantId)!.status,
      roster: snapshot.roster,
    };
  },
  status(code: string, token: string | null) {
    return statusOf(access(code, token), read());
  },
  mine(code: string, token: string | null) {
    const ctx = access(code, token);
    const ballot = read()[`${ctx.roundId}:${ctx.me.participantId}`] ?? null;
    return { roundId: ctx.roundId, myStatus: ballot ? 'SUBMITTED' : 'PENDING', ballot };
  },
  submit(code: string, token: string | null, input: unknown) {
    const ctx = access(code, token);
    const parsed = submitBallotBodySchema.safeParse(input);
    if (!parsed.success)
      throw new MockApiError('VALIDATION_ERROR', 400, [
        { field: String(parsed.error.issues[0]?.path[0] ?? 'body'), rule: 'invalid_type' },
      ]);
    const body = parsed.data;
    for (const field of ['roundId', 'deckId', 'deckVersion'] as const) {
      const expected = field === 'deckVersion' ? 1 : ctx[field];
      if (body[field] !== expected)
        throw new MockApiError('DECK_MISMATCH', 409, [{ field, rule: 'mismatch' }]);
    }
    const ballots = read();
    const scope = `${ctx.roundId}:${ctx.me.participantId}`;
    const existing = ballots[scope];
    if (existing)
      return normalized(body) === normalized(existing)
        ? {
            status: 200,
            result: {
              outcome: 'ALREADY_ACCEPTED' as const,
              myStatus: 'SUBMITTED' as const,
              ballot: existing,
            },
          }
        : {
            status: 409,
            result: {
              error: {
                code: 'ALREADY_SUBMITTED_CONFLICT',
                message: 'Your vote is locked.',
                details: [{ field: 'ballot', rule: 'ALREADY_ACCEPTED' }],
                acceptedBallot: existing,
              },
            },
          };
    const ids = new Set(ctx.places.map((p) => p.placeId));
    const details: { field: string; rule: string }[] = [];
    if (ctx.places.some((p) => !body.choices.some((c) => c.placeId === p.placeId)))
      details.push({ field: 'choices', rule: 'INCOMPLETE' });
    if (new Set(body.choices.map((c) => c.placeId)).size !== body.choices.length)
      details.push({ field: 'choices', rule: 'DUPLICATE_PLACE' });
    if (body.choices.some((c) => !ids.has(c.placeId)))
      details.push({ field: 'choices', rule: 'EXTRA_PLACE' });
    if (
      body.superLikePlaceId !== null &&
      (!ids.has(body.superLikePlaceId) ||
        !body.choices.some((c) => c.placeId === body.superLikePlaceId && c.decision === 'LIKE'))
    )
      details.push({ field: 'superLikePlaceId', rule: 'INVALID_SUPER_LIKE' });
    if (details.length) throw new MockApiError('INVALID_BALLOT', 422, details);
    const ballot: AcceptedBallotDto = {
      ballotId: crypto.randomUUID(),
      roundId: ctx.roundId,
      deckId: ctx.deckId,
      deckVersion: 1,
      choices: ctx.places.map((p) => body.choices.find((c) => c.placeId === p.placeId)!),
      superLikePlaceId: body.superLikePlaceId,
      acceptedAt: new Date().toISOString(),
    };
    localStorage.setItem(key, JSON.stringify({ ...ballots, [scope]: ballot }));
    window.dispatchEvent(new Event(MOCK_VOTING_EVENT));
    return {
      status: 201,
      result: { outcome: 'ACCEPTED' as const, myStatus: 'SUBMITTED' as const, ballot },
    };
  },
};
