import type * as VotingApi from '../api/voting';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { BallotConflictError, getMyBallot, submitBallot } from '../api/voting';
import { createVotingStore } from '../stores/voting';
import { acceptedBallot, votingEntry, votingStatus } from '../test/voting-fixtures';
import { saveSession } from './session';
import { watchVotingSubmission } from './voting-submission';
import { watchVotingDraft } from './voting-draft-sync';
import { voteDraftKey } from './vote-draft';
import { http, HttpResponse } from 'msw';
import { server } from '../mocks/server';
import { env } from '../config/env';

vi.mock('../api/voting', async (original) => ({
  ...(await original<typeof VotingApi>()),
  getMyBallot: vi.fn(),
  submitBallot: vi.fn(),
}));
const entry = votingEntry(1);
const scope = { roomCode: 'FIVE00', participantId: entry.me.participantId };
const session = { participantId: scope.participantId, participantToken: 'mock-token-FIVE00-1' };
const submit = vi.mocked(submitBallot),
  status = vi.mocked(getMyBallot);
let store = createVotingStore();
let sender: ReturnType<typeof watchVotingSubmission>;
let stopDraft: () => void;
const markerKey = `swipeat:vote-submit:${scope.participantId}:${entry.roundId}`;
const pending = { roundId: entry.roundId, myStatus: 'PENDING' as const, ballot: null };
const accepted = {
  outcome: 'ACCEPTED' as const,
  myStatus: 'SUBMITTED' as const,
  ballot: acceptedBallot(entry),
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  saveSession(scope.roomCode, session);
  store = createVotingStore();
  store.getState().activate(scope);
  stopDraft = watchVotingDraft(store, scope, () => true);
  sender = watchVotingSubmission(store, scope, session);
  store.getState().recover(scope, entry);
  store.getState().choose('place-1', 'PASS');
  status.mockResolvedValue(pending);
  submit.mockResolvedValue(accepted);
});
afterEach(() => {
  sender.stop();
  stopDraft();
  vi.useRealTimers();
});
async function uncertain() {
  submit.mockRejectedValueOnce(new ApiError('SUBMISSION_UNCONFIRMED', 'Not confirmed', 0));
  store.getState().confirm();
  await sender.confirm();
  expect(store.getState().phase).toBe('UNCONFIRMED');
}
describe('T13 scoped submission coordinator', () => {
  it('the real API timeout changes Submitting to locked Unconfirmed at 10 seconds', async () => {
    const api = await vi.importActual<typeof VotingApi>('../api/voting');
    submit.mockImplementation(api.submitBallot);
    server.use(
      http.post(`${env.apiUrl}/api/v1/rooms/FIVE00/voting/ballot`, async ({ request }) => {
        await new Promise<void>((resolve) =>
          request.signal.addEventListener('abort', () => resolve(), { once: true }),
        );
        return HttpResponse.error();
      }),
    );
    vi.useFakeTimers();
    store.getState().confirm();
    const send = sender.confirm();
    await vi.advanceTimersByTimeAsync(9999);
    expect(store.getState().phase).toBe('SUBMITTING');
    await vi.advanceTimersByTimeAsync(1);
    await send;
    expect(store.getState()).toMatchObject({
      phase: 'UNCONFIRMED',
      choices: { 'place-1': 'PASS' },
    });
    expect(localStorage.getItem(voteDraftKey(scope.participantId, entry.roundId))).not.toBeNull();
  });
  it('a replacement session cannot send or consume an old result', async () => {
    store.getState().confirm();
    saveSession(scope.roomCode, { ...session, participantToken: 'mock-token-FIVE00-other' });
    await sender.confirm();
    expect(submit).not.toHaveBeenCalled();
  });
  it('storage unavailable never blocks an in-memory submit or claims local acceptance', async () => {
    const set = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key.startsWith('swipeat:vote-submit:')) throw new Error('quota');
      set(key, value);
    });
    try {
      store.getState().confirm();
      await sender.confirm();
      expect(store.getState().phase).toBe('SUBMITTED');
    } finally {
      spy.mockRestore();
    }
  });
  it('opening and cancelling Confirm sends nothing; duplicate Confirm sends one request', async () => {
    await sender.confirm();
    expect(submit).not.toHaveBeenCalled();
    store.getState().confirm();
    store.getState().cancelConfirm();
    expect(submit).not.toHaveBeenCalled();
    store.getState().confirm();
    const gate = deferred<typeof accepted>();
    submit.mockReturnValueOnce(gate.promise);
    const send = sender.confirm();
    await sender.confirm();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(store.getState().phase).toBe('SUBMITTING');
    gate.resolve(accepted);
    await send;
    expect(store.getState().phase).toBe('SUBMITTED');
    expect(localStorage.getItem(voteDraftKey(scope.participantId, entry.roundId))).toBeNull();
    expect(localStorage.getItem(markerKey)).toBeNull();
  });
  it('keeps the complete draft locked across background recovery and ownership changes', async () => {
    await uncertain();
    const choices = store.getState().choices;
    store.getState().recover(scope, entry, votingStatus(entry));
    store.getState().fail(scope, 'NETWORK_ERROR');
    store.getState().setReadOnly(true);
    store.getState().setReadOnly(false);
    store.getState().toggle('place-1');
    store.getState().confirm();
    expect(store.getState()).toMatchObject({ phase: 'UNCONFIRMED', choices });
    expect(localStorage.getItem(voteDraftKey(scope.participantId, entry.roundId))).not.toBeNull();
  });
  it('checks Pending before resending the exact same ballot, once', async () => {
    await uncertain();
    const first = submit.mock.calls[0]![2];
    const order: string[] = [];
    status.mockImplementationOnce(async () => {
      order.push('GET');
      return pending;
    });
    submit.mockImplementationOnce(async (_c, _t, body) => {
      order.push('POST');
      expect(body).toEqual(first);
      return { ...accepted, outcome: 'ALREADY_ACCEPTED' };
    });
    await sender.retry();
    expect(order).toEqual(['GET', 'POST']);
    expect(store.getState().phase).toBe('SUBMITTED');
  });
  it('lost response followed by Submitted status never resends', async () => {
    await uncertain();
    status.mockResolvedValue({
      roundId: entry.roundId,
      myStatus: 'SUBMITTED',
      ballot: accepted.ballot,
    });
    await sender.retry();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(store.getState().phase).toBe('SUBMITTED');
  });
  it('Check Status Pending never sends, and failed status checks never permit resending', async () => {
    await uncertain();
    await sender.check();
    expect(submit).toHaveBeenCalledTimes(1);
    status.mockRejectedValue(new ApiError('NETWORK_ERROR', 'Offline', 0));
    await sender.retry();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(store.getState().phase).toBe('UNCONFIRMED');
  });
  it('deduplicates Retry/Check Status and blocks POST if ownership is lost during GET', async () => {
    await uncertain();
    const gate = deferred<typeof pending>();
    status.mockReturnValueOnce(gate.promise);
    const retry = sender.retry();
    await sender.retry();
    await sender.check();
    expect(status).toHaveBeenCalledTimes(1);
    store.getState().setReadOnly(true);
    gate.resolve(pending);
    await retry;
    expect(submit).toHaveBeenCalledTimes(1);
  });
  it('conflict locks the original accepted ballot instead of overwriting it', async () => {
    submit.mockRejectedValueOnce(new BallotConflictError(accepted.ballot));
    store.getState().confirm();
    await sender.confirm();
    expect(store.getState().acceptedBallot).toEqual(accepted.ballot);
    expect(store.getState().phase).toBe('SUBMITTED');
    await sender.retry();
    expect(submit).toHaveBeenCalledTimes(1);
  });
  it('conflict without a valid original ballot is status-only, even after recovery', async () => {
    submit.mockRejectedValueOnce(new BallotConflictError(null));
    store.getState().confirm();
    await sender.confirm();
    store.getState().recover(scope, entry);
    await sender.retry();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(store.getState().phase).toBe('UNCONFIRMED');
    expect(store.getState().submissionConflict).toBe(true);
  });
  it.each(['INVALID_BALLOT', 'DECK_MISMATCH', 'ROOM_EXPIRED'])(
    'handles definitive %s without a stale marker',
    async (code) => {
      submit.mockRejectedValueOnce(
        new ApiError(
          code,
          'Rejected',
          code === 'INVALID_BALLOT' ? 422 : code === 'ROOM_EXPIRED' ? 410 : 409,
        ),
      );
      store.getState().confirm();
      await sender.confirm();
      expect(store.getState().phase).toBe(
        code === 'INVALID_BALLOT' ? 'REVIEW' : code === 'ROOM_EXPIRED' ? 'TERMINATED' : 'ERROR',
      );
      expect(localStorage.getItem(markerKey)).toBeNull();
    },
  );
  it('ignores a late POST after room termination or scope replacement', async () => {
    const gate = deferred<typeof accepted>();
    submit.mockReturnValueOnce(gate.promise);
    store.getState().confirm();
    const send = sender.confirm();
    store.getState().terminate(scope, 'ROOM_CLOSED');
    gate.resolve(accepted);
    await send;
    expect(store.getState().phase).toBe('TERMINATED');
    expect(localStorage.getItem(markerKey)).toBeNull();
  });
  it('ignores an old accepted result after switching scope', async () => {
    const gate = deferred<typeof accepted>();
    submit.mockReturnValueOnce(gate.promise);
    store.getState().confirm();
    const send = sender.confirm();
    const next = { ...scope };
    store.getState().activate(next);
    store.getState().recover(next, entry);
    gate.resolve(accepted);
    await send;
    expect(store.getState().phase).toBe('SWIPE');
    expect(store.getState().scope).toBe(next);
  });
  it('refresh restores the draft locked by its identity-only marker', async () => {
    await uncertain();
    sender.stop();
    stopDraft();
    store.getState().reset();
    store.getState().activate(scope);
    stopDraft = watchVotingDraft(store, scope, () => true);
    sender = watchVotingSubmission(store, scope, session);
    store.getState().recover(scope, entry);
    expect(store.getState()).toMatchObject({
      phase: 'UNCONFIRMED',
      choices: { 'place-1': 'PASS' },
    });
    expect(localStorage.getItem(markerKey)).not.toContain('choices');
    await sender.retry();
    expect(store.getState().phase).toBe('SUBMITTED');
  });
  it('rejects a status response for another round and keeps the draft', async () => {
    await uncertain();
    status.mockResolvedValue({ ...pending, roundId: 'another-round' });
    await sender.retry();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(store.getState()).toMatchObject({ phase: 'UNCONFIRMED', error: 'INVALID_RESPONSE' });
  });
  it('a Submitted status for another deck never locks this deck or resends', async () => {
    await uncertain();
    status.mockResolvedValue({
      roundId: entry.roundId,
      myStatus: 'SUBMITTED',
      ballot: { ...accepted.ballot, deckVersion: 2 },
    });
    await sender.retry();
    expect(store.getState()).toMatchObject({
      phase: 'UNCONFIRMED',
      error: 'INVALID_RESPONSE',
      acceptedBallot: null,
    });
    expect(submit).toHaveBeenCalledTimes(1);
  });
  it('a deck rejection during Check Status blocks Retry instead of becoming editable', async () => {
    await uncertain();
    status.mockRejectedValue(new ApiError('DECK_MISMATCH', 'Stale deck', 409));
    await sender.retry();
    expect(store.getState().phase).toBe('ERROR');
    expect(submit).toHaveBeenCalledTimes(1);
  });
});
