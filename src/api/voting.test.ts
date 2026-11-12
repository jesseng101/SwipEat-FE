import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { env } from '../config/env';
import { server } from '../mocks/server';
import { acceptedBallot, ballotBody, votingEntry, votingStatus } from '../test/voting-fixtures';
import {
  BallotConflictError,
  getMyBallot,
  getVoting,
  getVotingEntry,
  getVotingStatus,
  submitBallot,
} from './voting';
import {
  acceptedBallotSchema,
  myBallotSchema,
  votingEntrySchema,
  votingStatusSchema,
} from './voting-schemas';

const base = `${env.apiUrl}/api/v1/rooms/FIVE00/voting`;
const token = 'mock-token-FIVE00-1';
afterEach(() => vi.useRealTimers());
describe('T03 voting schemas and API', () => {
  it('normalizes surrounding whitespace and keeps the existing entry API alias', async () => {
    server.use(http.get(base, () => HttpResponse.json(votingEntry())));
    expect(getVotingEntry).toBe(getVoting);
    expect((await getVotingEntry(' five00 ', token)).roundId).toBe(votingEntry().roundId);
  });
  it('forwards caller cancellation without AbortSignal.any and removes its listener', async () => {
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    const any = vi.spyOn(AbortSignal, 'any').mockImplementation(() => {
      throw new Error('unsupported');
    });
    server.use(http.get(base, () => new Promise(() => {})));
    try {
      const request = getVoting('FIVE00', token, controller.signal);
      const assertion = expect(request).rejects.toMatchObject({ name: 'AbortError' });
      controller.abort();
      await assertion;
      expect(any).not.toHaveBeenCalled();
      expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    } finally {
      any.mockRestore();
      remove.mockRestore();
    }
  });
  it.each([1, 12, 20])('accepts a valid immutable %i-place deck', (size) =>
    expect(votingEntrySchema.safeParse(votingEntry(size)).success).toBe(true),
  );
  it.each([
    'empty',
    'oversized',
    'duplicate',
    'order',
    'missing identity',
    'missing null',
    'own status',
  ] as const)('rejects invalid entry: %s', (kind) => {
    const entry = votingEntry();
    if (kind === 'empty') entry.places = [];
    if (kind === 'oversized') entry.places = votingEntry(21).places;
    if (kind === 'duplicate') entry.places[1]!.placeId = entry.places[0]!.placeId;
    if (kind === 'order') entry.places.reverse();
    if (kind === 'missing identity') Reflect.deleteProperty(entry, 'me');
    if (kind === 'missing null') Reflect.deleteProperty(entry.places[0]!, 'rating');
    if (kind === 'own status') entry.myStatus = 'SUBMITTED';
    expect(votingEntrySchema.safeParse(entry).success).toBe(false);
  });
  it('rejects duplicate public roster identities and inconsistent own ballots', () => {
    const status = votingStatus();
    status.roster.push(status.roster[0]!);
    expect(votingStatusSchema.safeParse(status).success).toBe(false);
    const ballot = acceptedBallot();
    ballot.superLikePlaceId = 'place-1';
    expect(acceptedBallotSchema.safeParse(ballot).success).toBe(false);
    expect(
      myBallotSchema.safeParse({
        roundId: '44444444-4444-4444-8444-444444444444',
        myStatus: 'SUBMITTED',
        ballot: acceptedBallot(),
      }).success,
    ).toBe(false);
  });
  it('uses four authenticated endpoints and validates the accepted response', async () => {
    const seen: string[] = [];
    const handler = (suffix: string, result: unknown) =>
      http.get(`${base}${suffix}`, ({ request }) => {
        expect(request.headers.get('Authorization')).toBe(`Bearer ${token}`);
        seen.push(new URL(request.url).pathname);
        return HttpResponse.json(result as object);
      });
    server.use(
      handler('', votingEntry()),
      handler('/status', votingStatus()),
      handler('/ballot/me', { roundId: votingEntry().roundId, myStatus: 'PENDING', ballot: null }),
      http.post(`${base}/ballot`, async ({ request }) => {
        expect(await request.json()).toEqual(ballotBody());
        return HttpResponse.json(
          { outcome: 'ACCEPTED', myStatus: 'SUBMITTED', ballot: acceptedBallot() },
          { status: 201 },
        );
      }),
    );
    expect((await getVoting('five00', token)).places).toHaveLength(12);
    expect((await getVotingStatus('FIVE00', token)).roster).toHaveLength(1);
    expect((await getMyBallot('FIVE00', token)).myStatus).toBe('PENDING');
    expect((await submitBallot('FIVE00', token, ballotBody())).outcome).toBe('ACCEPTED');
    expect(seen).toHaveLength(3);
  });
  it('retains only a schema-validated own accepted ballot from a conflict', async () => {
    server.use(
      http.post(`${base}/ballot`, () =>
        HttpResponse.json(
          {
            error: {
              code: 'ALREADY_SUBMITTED_CONFLICT',
              message: 'secret SQL',
              acceptedBallot: acceptedBallot(),
            },
          },
          { status: 409 },
        ),
      ),
    );
    await expect(submitBallot('FIVE00', token, ballotBody())).rejects.toMatchObject({
      code: 'ALREADY_SUBMITTED_CONFLICT',
      acceptedBallot: acceptedBallot(),
    });
    server.use(
      http.post(`${base}/ballot`, () =>
        HttpResponse.json(
          {
            error: {
              code: 'ALREADY_SUBMITTED_CONFLICT',
              message: 'secret SQL',
              acceptedBallot: { secret: 'unsafe' },
            },
          },
          { status: 409 },
        ),
      ),
    );
    await expect(submitBallot('FIVE00', token, ballotBody())).rejects.toBeInstanceOf(
      BallotConflictError,
    );
    await expect(submitBallot('FIVE00', token, ballotBody())).rejects.toMatchObject({
      acceptedBallot: null,
    });
  });
  it('rejects a successful response for a different deck', async () => {
    server.use(
      http.post(`${base}/ballot`, () =>
        HttpResponse.json(
          {
            outcome: 'ACCEPTED',
            myStatus: 'SUBMITTED',
            ballot: { ...acceptedBallot(), deckVersion: 2 },
          },
          { status: 201 },
        ),
      ),
    );
    await expect(submitBallot('FIVE00', token, ballotBody())).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });
  it('rejects invalid room/body without a network request', async () => {
    await expect(getVoting('INVALID', token)).rejects.toMatchObject({ code: 'INVALID_ROOM_CODE' });
    await expect(
      submitBallot('FIVE00', token, { ...ballotBody(), deckVersion: 0 }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
  it('bounds an unacknowledged submit at 10 seconds without claiming acceptance', async () => {
    vi.useFakeTimers();
    server.use(
      http.post(`${base}/ballot`, async ({ request }) => {
        await new Promise<void>((resolve) =>
          request.signal.addEventListener('abort', () => resolve(), { once: true }),
        );
        return HttpResponse.error();
      }),
    );
    const result = submitBallot('FIVE00', token, ballotBody());
    const assertion = expect(result).rejects.toMatchObject({ code: 'SUBMISSION_UNCONFIRMED' });
    await vi.advanceTimersByTimeAsync(10_000);
    await assertion;
  });
});
