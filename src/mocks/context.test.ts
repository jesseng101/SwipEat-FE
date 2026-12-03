import { getVoting } from '../api/voting';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  cancelContext,
  generateDeck,
  getContextOptions,
  getContextState,
  getContextStatus,
  getDeck,
  getMyCriteria,
  saveCriteriaDraft,
  startContext,
  submitCriteria,
} from '../api/context';
import { forceFinishVoting, getRoundResult } from '../api/result';
import { watchResult } from '../lib/result-realtime';
import { useResultStore } from '../stores/result';
import { waitFor } from '@testing-library/react';
import { setMockResult } from './result-store';
import { createRoom, getLobby, joinRoom, leaveRoom } from '../api/rooms';
import { env } from '../config/env';
import { criteriaInput } from '../test/context-fixtures';
import { MockContextStore, mockContextStore } from './context-store';
import { mockRoomStore } from './room-store';

const code = 'FIVE00';
const token = (n: number) => `mock-token-${code}-${n}`;
const host = token(1);
beforeEach(() => {
  localStorage.clear();
  mockRoomStore.reset();
  mockContextStore.reset();
});

async function ready(allergy = false, roomCode = code) {
  await startContext(roomCode, `mock-token-${roomCode}-1`);
  await Promise.all(
    [1, 2, 3].map((n) =>
      submitCriteria(roomCode, `mock-token-${roomCode}-${n}`, {
        ...criteriaInput,
        allergies: allergy && n === 1 ? ['SESAME'] : [],
      }),
    ),
  );
}

describe('Epic 4 result recovery', () => {
  it('uses one round identity across context, voting and result recovery snapshots', async () => {
    await ready();
    await generateDeck(code, host, { proceedWithSubmittedOnly: true });
    const [context, voting, result] = await Promise.all([
      getContextState(code, host),
      getVoting(code, host),
      getRoundResult(code, host),
    ]);
    expect(context.round?.roundId).toBe(voting.roundId);
    expect(result.roundId).toBe(voting.roundId);
    expect(result.phase).toBe(context.round?.phase);
  });

  it('checks Host authority and ballot minimum, then returns the same committed result on retry', async () => {
    await ready();
    await generateDeck(code, host, { proceedWithSubmittedOnly: true });
    try {
      setMockResult(code, 'voting', 1);
      expect((await getContextState(code, host)).epic4?.hostActions).toEqual({
        canForceFinish: false,
        canAbandon: true,
      });
      expect((await getContextState(code, token(2))).epic4?.hostActions).toBeNull();
      await expect(forceFinishVoting(code, token(2))).rejects.toMatchObject({ code: 'NOT_HOST' });
      await expect(forceFinishVoting(code, host)).rejects.toMatchObject({
        code: 'INSUFFICIENT_ACCEPTED_BALLOTS',
      });
      setMockResult(code, 'voting', 2);
      const result = await forceFinishVoting(code, host);
      expect(result).toMatchObject({ trigger: 'HOST_FORCE_FINISH', acceptedVoterCount: 2 });
      expect(await getRoundResult(code, token(2))).toEqual(result);
      expect(await forceFinishVoting(code, host)).toEqual(result);
    } finally {
      setMockResult(code, null);
    }
  });

  it('loads a mock result after the room notification', async () => {
    await ready();
    await generateDeck(code, host, { proceedWithSubmittedOnly: true });
    const previousMock = env.useMock;
    env.useMock = true;
    const watcher = watchResult(code, host);
    try {
      await waitFor(() => expect(useResultStore.getState().result?.phase).toBe('DECK_READY'));
      setMockResult(code, 'forced');
      await waitFor(() =>
        expect(useResultStore.getState().result).toMatchObject({
          phase: 'RESOLVED',
          trigger: 'HOST_FORCE_FINISH',
          acceptedVoterCount: 2,
        }),
      );
      expect(await getRoundResult(code, token(2))).toEqual(useResultStore.getState().result);
      expect(useResultStore.getState().epic4?.resultPresentation?.winnerPlace).toBeTruthy();
    } finally {
      watcher.stop();
      env.useMock = previousMock;
      setMockResult(code, null);
    }
  });
});

describe('Epic 2 mock HTTP flows', () => {
  it('checks missing round before Host authority for Cancel and Generate (review #13)', async () => {
    await expect(cancelContext(code, token(2))).rejects.toMatchObject({
      code: 'CONTEXT_NOT_STARTED',
    });
    await expect(generateDeck(code, token(2))).rejects.toMatchObject({
      code: 'CONTEXT_NOT_STARTED',
    });
    await startContext(code, host);
    await expect(cancelContext(code, token(2))).rejects.toMatchObject({ code: 'NOT_HOST' });
    await expect(generateDeck(code, token(2))).rejects.toMatchObject({ code: 'NOT_HOST' });
  });
  it('keeps phase checks ahead of body parsing and rolls back oversized Start requests', async () => {
    const oversized = await fetch(`${env.apiUrl}/api/v1/rooms/${code}/context/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${host}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ignored: 'x'.repeat(11_000) }),
    });
    expect(oversized.status).toBe(413);
    expect((await getContextState(code, host)).round).toBeNull();
    await ready();
    const job = await mockRoomStore.run(() =>
      mockContextStore.run(() =>
        mockContextStore.beginGenerate(code, host, { proceedWithSubmittedOnly: true }),
      ),
    );
    const locked = await fetch(`${env.apiUrl}/api/v1/rooms/${code}/deck/generate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${host}`, 'Content-Type': 'application/json' },
      body: '{',
    });
    expect(locked.status).toBe(409);
    expect(await locked.json()).toMatchObject({ error: { code: 'GENERATION_IN_PROGRESS' } });
    if ('existing' in job) throw new Error('Expected a new job');
    await mockRoomStore.run(() =>
      mockContextStore.run(() => mockContextStore.finishGenerate(code, job)),
    );
  });
  it('returns all supported options and a recoverable Lobby before Start', async () => {
    const options = await getContextOptions();
    expect(options.radiusKm.map((o) => o.value)).toEqual([1, 3, 5, 10, 15]);
    expect(options.cuisines).toHaveLength(12);
    expect(options.dietary).toHaveLength(4);
    expect(options.allergies).toHaveLength(9);
    expect((await getContextState(code, host)).round).toBeNull();
  });
  it('serializes concurrent Start and starts a fresh round after Cancel', async () => {
    const [a, b] = await Promise.all([startContext(code, host), startContext(code, host)]);
    expect(a.round?.roundNo).toBe(1);
    expect(b.round).toEqual(a.round);
    await saveCriteriaDraft(code, host, criteriaInput);
    await cancelContext(code, host);
    expect((await getContextState(code, host)).myCriteria).toBeNull();
    const next = await startContext(code, host);
    expect(next.round?.roundNo).toBe(2);
    expect(next.myCriteria).toBeNull();
  });
  it('enforces auth, Host authority, minimum membership and expiry', async () => {
    await expect(startContext(code, token(2))).rejects.toMatchObject({ code: 'NOT_HOST' });
    await expect(startContext('AB12CD', 'mock-token-AB12CD-1')).rejects.toMatchObject({
      code: 'NOT_ENOUGH_PARTICIPANTS',
    });
    await expect(getContextState(code, 'unknown-token')).rejects.toMatchObject({
      code: 'INVALID_SESSION',
    });
    await expect(getContextState('AB12CD', host)).rejects.toMatchObject({
      code: 'NOT_A_PARTICIPANT',
    });
    await expect(getContextState('EXPIRE', 'mock-token-EXPIRE-1')).rejects.toMatchObject({
      code: 'ROOM_EXPIRED',
    });
  });
  it('persists one own record, including partial drafts, across store recreation', async () => {
    await startContext(code, host);
    const saved = await saveCriteriaDraft(code, host, {
      ...criteriaInput,
      radiusKm: null,
      budget: null,
      cuisines: [],
    });
    expect(saved.status).toBe('DRAFT');
    const recreated = new MockContextStore(mockRoomStore, localStorage);
    const recovered = await mockRoomStore.run(() =>
      recreated.run(() => recreated.state(code, host)),
    );
    expect(recovered.myCriteria).toEqual(saved);
    const [a, b] = await Promise.all([
      submitCriteria(code, host, criteriaInput),
      submitCriteria(code, host, criteriaInput),
    ]);
    expect([a.version, b.version].sort()).toEqual([2, 3]);
    expect((await getMyCriteria(code, host))?.version).toBe(3);
    expect((await saveCriteriaDraft(code, host, criteriaInput)).status).toBe('DRAFT');
  });
  it('exposes status only to other participants and permits late room joins', async () => {
    await startContext(code, host);
    await submitCriteria(code, host, { ...criteriaInput, allergies: ['PEANUTS'] });
    const late = await joinRoom(code, { nickname: 'Late guest' });
    const state = await getContextState(code, late.participantToken);
    expect(state.me.waitingReason).toBe('JOINED_DURING_ROUND');
    expect(state.myCriteria).toBeNull();
    expect(state.deck).toBeNull();
    expect(JSON.stringify(state.status)).not.toMatch(
      /radiusKm|budget|cuisines|allergies|participantToken/,
    );
    await expect(submitCriteria(code, late.participantToken, criteriaInput)).rejects.toMatchObject({
      code: 'NOT_IN_CURRENT_ROUND',
    });
    expect((await getLobby(code, host)).participants).toHaveLength(6);
  });
  it('requires Proceed confirmation, excludes pending members and returns one shared deck', async () => {
    await ready();
    expect(await getContextStatus(code, host)).toMatchObject({
      submittedCount: 3,
      canGenerate: true,
      requiresConfirmation: true,
    });
    await expect(generateDeck(code, host)).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    const deck = await generateDeck(code, host, { proceedWithSubmittedOnly: true });
    expect(deck?.size).toBe(20);
    expect(await getDeck(code, token(2))).toEqual(deck);
    expect(await generateDeck(code, host)).toEqual(deck);
    expect((await getContextState(code, token(4))).me.waitingReason).toBe(
      'NOT_SUBMITTED_WHEN_PROCEEDED',
    );
    await expect(getDeck(code, token(4))).rejects.toMatchObject({ code: 'NOT_IN_CURRENT_ROUND' });
    expect((await getLobby(code, host)).participants).toHaveLength(5);
    await expect(saveCriteriaDraft(code, host, criteriaInput)).rejects.toMatchObject({
      code: 'CRITERIA_LOCKED',
    });
  });
  it('does not reject generation just because the room is full', async () => {
    await ready(false, 'FULL00');
    expect(
      (await generateDeck('FULL00', 'mock-token-FULL00-1', { proceedWithSubmittedOnly: true }))
        ?.size,
    ).toBe(20);
    expect((await getLobby('FULL00', 'mock-token-FULL00-1')).participants).toHaveLength(10);
  });
  it.each(['excluded', 'late'] as const)(
    'redacts both new and existing Generate responses for a %s Host (v0.4.2)',
    async (kind) => {
      await startContext(code, host);
      await Promise.all([2, 3, 4].map((n) => submitCriteria(code, token(n), criteriaInput)));
      let caller = host;
      if (kind === 'late') {
        const late = await joinRoom(code, { nickname: 'New Host' });
        await leaveRoom(code, host, late.participant.participantId);
        caller = late.participantToken;
      }
      for (const status of [201, 200]) {
        const response = await fetch(`${env.apiUrl}/api/v1/rooms/${code}/deck/generate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${caller}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ proceedWithSubmittedOnly: true }),
        });
        expect(response.status).toBe(status);
        expect(await response.json()).toEqual({ deck: null });
      }
      const recovered = await getContextState(code, caller);
      expect(recovered.me).toMatchObject({ role: 'HOST', inRound: false });
      expect(recovered.round?.phase).toBe('DECK_READY');
      expect(recovered.deck).toBeNull();
      await expect(getDeck(code, caller)).rejects.toMatchObject({ code: 'NOT_IN_CURRENT_ROUND' });
      expect((await getDeck(code, token(2))).size).toBe(20);
      await expect(generateDeck(code, token(2))).rejects.toMatchObject({ code: 'NOT_HOST' });
    },
  );
  it('allows at most one concurrent generation job', async () => {
    await ready();
    const results = await Promise.allSettled([
      generateDeck(code, host, { proceedWithSubmittedOnly: true }),
      generateDeck(code, host, { proceedWithSubmittedOnly: true }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(rejected).toMatchObject({
      status: 'rejected',
      reason: { code: 'GENERATION_IN_PROGRESS' },
    });
  });
  it('keeps No Match submissions and blocks an unchanged retry after resubmission', async () => {
    await ready(true);
    await expect(
      generateDeck(code, host, { proceedWithSubmittedOnly: true }),
    ).rejects.toMatchObject({ code: 'NO_MATCHING_PLACES' });
    expect((await getContextState(code, host)).round?.phase).toBe('NO_MATCH');
    expect((await getMyCriteria(code, host))?.status).toBe('SUBMITTED');
    await saveCriteriaDraft(code, host, { ...criteriaInput, allergies: ['SESAME'] });
    await submitCriteria(code, host, { ...criteriaInput, allergies: ['SESAME'] });
    await expect(generateDeck(code, host)).rejects.toMatchObject({ code: 'CRITERIA_UNCHANGED' });
    await submitCriteria(code, host, criteriaInput);
    expect((await generateDeck(code, host))?.size).toBe(20);
  });
  it('distinguishes technical failure, preserving submissions and exclusions for retry', async () => {
    await ready();
    const response = await fetch(`${env.apiUrl}/api/v1/rooms/${code}/deck/generate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${host}`,
        'Content-Type': 'application/json',
        'x-swipeat-mock-error': 'GENERATION_FAILED',
      },
      body: JSON.stringify({ proceedWithSubmittedOnly: true }),
    });
    expect(response.status).toBe(503);
    const state = await getContextState(code, host);
    expect(state.round?.phase).toBe('COLLECTING');
    expect(state.deck).toBeNull();
    expect(state.status?.submittedCount).toBe(3);
    expect((await getContextState(code, token(4))).me.inRound).toBe(false);
    expect((await generateDeck(code, host))?.size).toBe(20);
  });
  it('locks the Included set on the first generate and reports participation (v0.5.0)', async () => {
    await startContext(code, host);
    expect((await getContextState(code, host)).me.participation).toBe('ROSTER');
    await Promise.all(
      [1, 2, 3].map((n) =>
        submitCriteria(code, token(n), {
          ...criteriaInput,
          allergies: n === 1 ? ['SESAME'] : [],
        }),
      ),
    );
    await expect(
      generateDeck(code, host, { proceedWithSubmittedOnly: true }),
    ).rejects.toMatchObject({ code: 'NO_MATCHING_PLACES' });
    expect((await getContextState(code, host)).me.participation).toBe('INCLUDED');
    expect((await getContextState(code, token(4))).me.participation).toBe('EXCLUDED');
    await saveCriteriaDraft(code, token(2), criteriaInput);
    expect(await getContextStatus(code, host)).toMatchObject({
      totalCount: 3,
      submittedCount: 2,
      canGenerate: false,
      requiresConfirmation: false,
      blockingReason: 'NOT_ENOUGH_SUBMISSIONS',
    });
    // No second Proceed: the pending Included Participant cannot be excluded now.
    await expect(
      generateDeck(code, host, { proceedWithSubmittedOnly: true }),
    ).rejects.toMatchObject({ code: 'NOT_ENOUGH_SUBMISSIONS' });
    await submitCriteria(code, token(2), { ...criteriaInput, radiusKm: 15 });
    await submitCriteria(code, host, criteriaInput);
    // A departed Included submission stays in the snapshot and still counts (§8.3).
    await leaveRoom(code, token(3));
    expect(await getContextStatus(code, host)).toMatchObject({
      totalCount: 3,
      submittedCount: 3,
      canGenerate: true,
      requiresConfirmation: false,
    });
    expect((await getContextStatus(code, host)).participants).toHaveLength(2);
    expect((await generateDeck(code, host))?.size).toBeGreaterThan(0);
  });
  it('recalculates readiness and Host role after Epic 1 membership changes', async () => {
    await ready();
    await leaveRoom(code, token(2));
    expect(await getContextStatus(code, host)).toMatchObject({
      totalCount: 4,
      submittedCount: 2,
      canGenerate: false,
    });
    const successor = (await getLobby(code, host)).participants.find((p) => p.nickname === 'Huy')!;
    await leaveRoom(code, host, successor.participantId);
    expect((await getContextState(code, token(4))).me.role).toBe('HOST');
  });
  it('does not finalize a job after the room closes', async () => {
    const session = await createRoom({
      nickname: 'Host',
      referencePoint: { lat: 10.77, lng: 106.66, label: 'Demo' },
    });
    const c = session.room.roomCode;
    const a = await joinRoom(c, { nickname: 'Guest A' });
    const b = await joinRoom(c, { nickname: 'Guest B' });
    await startContext(c, session.participantToken);
    await Promise.all(
      [session, a, b].map((s) => submitCriteria(c, s.participantToken, criteriaInput)),
    );
    const job = await mockRoomStore.run(() =>
      mockContextStore.run(() => mockContextStore.beginGenerate(c, session.participantToken, {})),
    );
    if ('existing' in job) throw new Error('Expected a new job');
    await leaveRoom(c, session.participantToken, a.participant.participantId);
    await leaveRoom(c, b.participantToken);
    await leaveRoom(c, a.participantToken);
    await expect(
      mockRoomStore.run(() => mockContextStore.run(() => mockContextStore.finishGenerate(c, job))),
    ).rejects.toMatchObject({ code: 'ROOM_CLOSED' });
  });
  it('returns field errors before saving invalid criteria', async () => {
    await startContext(code, host);
    const response = await fetch(`${env.apiUrl}/api/v1/rooms/${code}/context/criteria/me/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${host}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...criteriaInput, radiusKm: 8, cuisines: ['NO_PREFERENCE', 'THAI'] }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        details: expect.arrayContaining([{ field: 'radiusKm', rule: 'unsupported_value' }]),
      },
    });
    expect(await getMyCriteria(code, host)).toBeNull();
  });
  it.each([
    ['NOT_HOST', 403],
    ['NOT_IN_CURRENT_ROUND', 403],
    ['DECK_NOT_FOUND', 404],
    ['CONTEXT_NOT_STARTED', 409],
    ['NOT_ENOUGH_PARTICIPANTS', 409],
    ['NOT_ENOUGH_SUBMISSIONS', 409],
    ['CONFIRMATION_REQUIRED', 409],
    ['DECK_ALREADY_FINALIZED', 409],
    ['CRITERIA_LOCKED', 409],
    ['CRITERIA_UNCHANGED', 409],
    ['GENERATION_IN_PROGRESS', 409],
    ['NO_MATCHING_PLACES', 422],
    ['GENERATION_FAILED', 503],
  ] as const)('can force %s without changing app request shapes', async (error, status) => {
    const response = await fetch(`${env.apiUrl}/api/v1/rooms/${code}/context/state`, {
      headers: { Authorization: `Bearer ${host}`, 'x-swipeat-mock-error': error },
    });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code: error } });
  });
});
