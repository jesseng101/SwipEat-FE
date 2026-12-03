import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../api/voting';
import { createVotingStore } from '../stores/voting';
import { acceptedBallot, votingEntry } from '../test/voting-fixtures';
import { stateFixture } from '../test/context-fixtures';
import { saveSession } from './session';
import { reconcileRound } from './round-reconciliation';
import type { RoundResultDto } from '../api/result-schemas';
const session = { participantId: votingEntry().me.participantId, participantToken: 'token_test' };
function setup() {
  const store = createVotingStore();
  const scope = { roomCode: 'ABC123', participantId: session.participantId };
  saveSession(scope.roomCode, session);
  store.getState().activate(scope);
  store.getState().recover(scope, votingEntry());
  const navigate = vi.fn();
  const suspend = vi.fn();
  const resume = vi.fn();
  const coordinator = reconcileRound(store, scope, session, navigate, suspend, resume);
  const result: RoundResultDto = {
    roundId: votingEntry().roundId,
    roomStateVersion: 4,
    phase: 'RESOLVED',
    deckId: votingEntry().deckId,
    resultId: 'r1',
    trigger: 'HOST_FORCE_FINISH',
    method: 'DIRECT_SCORE',
    includedVoterCount: 3,
    acceptedVoterCount: 2,
    winnerPlaceId: 'place-1',
    winnerPlaceSnapshotRef: `${votingEntry().deckId}/place-1`,
    tiedTopPlaceIds: [],
  };
  return { store, scope, navigate, suspend, resume, coordinator, result, context: stateFixture() };
}
beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());
describe('round cutoff reconciliation', () => {
  it('keeps a verified DECK_READY handoff editable instead of locking the vote route', async () => {
    const { store, coordinator, result, context, suspend, navigate } = setup();
    await coordinator.apply(
      { roundId: result.roundId, roomStateVersion: 4, phase: 'DECK_READY' },
      context,
    );
    expect(store.getState().phase).toBe('SWIPE');
    expect(suspend).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
  it('restores an interrupted POST as unconfirmed without resending', async () => {
    const { store, coordinator, result, context, resume } = setup();
    store.setState({ phase: 'SUBMITTING' });
    coordinator.lock();
    await coordinator.apply(
      { roundId: result.roundId, roomStateVersion: 4, phase: 'VOTING' },
      context,
    );
    expect(store.getState().phase).toBe('UNCONFIRMED');
    expect(resume).toHaveBeenCalledOnce();
  });

  it.each(['SWIPE', 'REVIEW', 'CONFIRM', 'SUBMITTING', 'UNCONFIRMED'] as const)(
    'locks %s and prevents recovery or late acceptance from unlocking',
    (phase) => {
      const { store, scope, coordinator } = setup();
      store.setState({ phase });
      coordinator.lock();
      store.getState().recover(scope, votingEntry());
      store.getState().setReadOnly(false);
      store.getState().accept(scope, acceptedBallot());
      expect(store.getState().phase).toBe('ROUND_RECONCILING');
    },
  );
  it('shows accepted when the POST response was lost', async () => {
    const { store, coordinator, result, context, navigate } = setup();
    store.setState({ phase: 'SUBMITTING' });
    vi.spyOn(api, 'getMyBallot').mockResolvedValue({
      roundId: result.roundId,
      myStatus: 'SUBMITTED',
      ballot: acceptedBallot(),
    });
    await coordinator.apply(result, context);
    expect(store.getState().phase).toBe('SUBMITTED');
    expect(navigate).toHaveBeenCalledWith('/room/ABC123/result', { replace: true });
  });
  it('shows WF-06 only after authoritative Pending', async () => {
    const { store, coordinator, result, context } = setup();
    vi.spyOn(api, 'getMyBallot').mockResolvedValue({
      roundId: result.roundId,
      myStatus: 'PENDING',
      ballot: null,
    });
    await coordinator.apply(result, context);
    expect(store.getState().phase).toBe('ROUND_ENDED');
    expect(store.getState().choices).toEqual({});
  });
  it('keeps uncertain status locked when the ballot GET fails', async () => {
    const { store, coordinator, result, context } = setup();
    vi.spyOn(api, 'getMyBallot').mockRejectedValue(Error('offline'));
    await coordinator.apply(result, context);
    expect(store.getState().phase).toBe('ROUND_RECONCILING');
  });
  it('ignores an old ballot response after scope changes', async () => {
    const { store, coordinator, result, context, navigate } = setup();
    let resolve!: (value: Awaited<ReturnType<typeof api.getMyBallot>>) => void;
    vi.spyOn(api, 'getMyBallot').mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const pending = coordinator.apply(result, context);
    store.getState().activate({ roomCode: 'ABC123', participantId: 'new-member' });
    resolve({ roundId: result.roundId, myStatus: 'SUBMITTED', ballot: acceptedBallot() });
    await pending;
    expect(navigate).not.toHaveBeenCalled();
    expect(store.getState().phase).toBe('LOADING');
  });
  it('restores Review instead of reopening confirmation when REST still says Voting', async () => {
    const { store, coordinator, result, context, resume } = setup();
    store.setState({ phase: 'CONFIRM' });
    coordinator.lock();
    await coordinator.apply(
      { roundId: result.roundId, roomStateVersion: 4, phase: 'VOTING' },
      context,
    );
    expect(store.getState().phase).toBe('REVIEW');
    expect(resume).toHaveBeenCalled();
  });
});
