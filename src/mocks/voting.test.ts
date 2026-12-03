import { beforeEach, describe, expect, it } from 'vitest';
import { getVoting, getVotingStatus, getMyBallot, submitBallot } from '../api/voting';
import { startContext, submitCriteria, generateDeck } from '../api/context';
import { joinRoom } from '../api/rooms';
import { criteriaInput } from '../test/context-fixtures';
import { ballotBody } from '../test/voting-fixtures';
import { mockRoomStore } from './room-store';
import { mockContextStore } from './context-store';
import { mockVotingStore } from './voting-store';
import { env } from '../config/env';

const code = 'FIVE00',
  token = 'mock-token-FIVE00-1';
beforeEach(async () => {
  localStorage.clear();
  mockRoomStore.reset();
  mockContextStore.reset();
  mockVotingStore.reset();
  await startContext(code, token);
  await Promise.all(
    [1, 2, 3].map((n) => submitCriteria(code, `mock-token-FIVE00-${n}`, criteriaInput)),
  );
  await generateDeck(code, token, { proceedWithSubmittedOnly: true });
});
describe('T03 contract-shaped MSW voting', () => {
  it.each([1, 12, 20] as const)(
    'serves %i cards, accepts all-Pass once, retries normalized and locks a conflicting ballot',
    async (size) => {
      mockVotingStore.configure(code, { size });
      const entry = await getVoting(code, token);
      expect(entry.places).toHaveLength(size);
      const body = ballotBody(entry);
      const first = await submitBallot(code, token, body);
      expect(first.outcome).toBe('ACCEPTED');
      const retry = await submitBallot(code, token, {
        ...body,
        choices: [...body.choices].reverse(),
        submissionIdentity: 'another-token',
      });
      expect(retry.outcome).toBe('ALREADY_ACCEPTED');
      expect(retry.ballot).toEqual(first.ballot);
      await expect(
        submitBallot(code, token, {
          ...body,
          choices: body.choices.map((p, i) => ({ ...p, decision: i === 0 ? 'LIKE' : 'PASS' })),
        }),
      ).rejects.toMatchObject({ code: 'ALREADY_SUBMITTED_CONFLICT', acceptedBallot: first.ballot });
      expect((await getMyBallot(code, token)).myStatus).toBe('SUBMITTED');
      const status = await getVotingStatus(code, token);
      expect(JSON.stringify(status)).not.toMatch(/choices|superLike|cursor|progress|ballotId/);
      expect((await getMyBallot(code, 'mock-token-FIVE00-2')).myStatus).toBe('PENDING');
    },
  );
  it.each(['INCOMPLETE', 'DUPLICATE_PLACE', 'EXTRA_PLACE', 'INVALID_SUPER_LIKE'] as const)(
    'rejects %s without partial acceptance',
    async (rule) => {
      const entry = await getVoting(code, token),
        body = ballotBody(entry);
      if (rule === 'INCOMPLETE') body.choices.pop();
      if (rule === 'DUPLICATE_PLACE') body.choices[1] = { ...body.choices[0]! };
      if (rule === 'EXTRA_PLACE') body.choices[0]!.placeId = 'extra';
      if (rule === 'INVALID_SUPER_LIKE') body.superLikePlaceId = body.choices[0]!.placeId;
      await expect(submitBallot(code, token, body)).rejects.toMatchObject({
        code: 'INVALID_BALLOT',
        details: expect.arrayContaining([
          { field: rule === 'INVALID_SUPER_LIKE' ? 'superLikePlaceId' : 'choices', rule },
        ]),
      });
      expect((await getMyBallot(code, token)).myStatus).toBe('PENDING');
    },
  );
  it('forbids every endpoint to a late joiner and an excluded member', async () => {
    const late = await joinRoom(code, { nickname: 'Late voter' });
    for (const outsider of [late.participantToken, 'mock-token-FIVE00-4']) {
      await expect(getVoting(code, outsider)).rejects.toMatchObject({
        code: 'NOT_ROUND_PARTICIPANT',
      });
      await expect(getVotingStatus(code, outsider)).rejects.toMatchObject({
        code: 'NOT_ROUND_PARTICIPANT',
      });
      await expect(getMyBallot(code, outsider)).rejects.toMatchObject({
        code: 'NOT_ROUND_PARTICIPANT',
      });
      await expect(
        submitBallot(code, outsider, ballotBody(await getVoting(code, token))),
      ).rejects.toMatchObject({ code: 'NOT_ROUND_PARTICIPANT' });
    }
  });
  it('rejects wrong deck identity and recovers persisted acceptance after a mock store reset of scenarios', async () => {
    const body = ballotBody(await getVoting(code, token));
    await expect(submitBallot(code, token, { ...body, deckVersion: 2 })).rejects.toMatchObject({
      code: 'DECK_MISMATCH',
    });
    await submitBallot(code, token, body);
    expect((await getVoting(code, token)).myStatus).toBe('SUBMITTED');
    expect(localStorage.getItem('swipeat:mock:ballots:v1')).toContain('acceptedAt');
  });
  it.each(['DECK_INVALID', 'ROOM_CLOSED', 'ROOM_EXPIRED', 'INTERNAL_ERROR'])(
    'supports scenario %s',
    async (error) => {
      mockVotingStore.configure(code, { error });
      await expect(getVoting(code, token)).rejects.toMatchObject({ code: error });
    },
  );
  it('preserves custom field errors for forced invalid ballots', async () => {
    const response = await fetch(`${env.apiUrl}/api/v1/rooms/${code}/voting`, {
      headers: { Authorization: `Bearer ${token}`, 'x-swipeat-mock-error': 'DECK_INVALID' },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'DECK_INVALID' } });
  });
});
