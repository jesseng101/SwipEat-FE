import { ApiError } from '../api/client';
import { getMyBallot } from '../api/voting';
import type { ContextStateDto } from '../api/types';
import type { RoundResultDto } from '../api/result-schemas';
import type { VotingScope, VotingStore } from '../stores/voting';
import { contextRoute } from './context-routing';
import { deleteVoteDraft } from './vote-draft';
import { getSession, type StoredSession } from './session';

/** Owns only the old participant/round. A REST ballot read resolves even a lost POST response. */
export function reconcileRound(
  store: VotingStore,
  scope: VotingScope,
  session: StoredSession,
  navigate: (path: string, options?: { replace: boolean; state?: unknown }) => void,
  suspend: () => void,
  resume: () => void,
) {
  let generation = 0;
  let controller: AbortController | undefined;
  let previous: ReturnType<VotingStore['getState']>['phase'] | undefined;
  const own = () =>
    store.getState().scope === scope &&
    getSession(scope.roomCode)?.participantToken === session.participantToken &&
    getSession(scope.roomCode)?.participantId === scope.participantId;
  function lock() {
    if (!own() || store.getState().phase === 'TERMINATED') return;
    const phase = store.getState().phase;
    if (!['ROUND_RECONCILING', 'ROUND_ENDED'].includes(phase)) previous = phase;
    generation++;
    controller?.abort();
    suspend();
    store.setState({ phase: 'ROUND_RECONCILING', recovering: false });
  }
  function clean(roundId: string) {
    deleteVoteDraft(scope.participantId, roundId);
    try {
      localStorage.removeItem(`swipeat:vote-submit:${scope.participantId}:${roundId}`);
    } catch {
      /* memory remains locked even without storage */
    }
  }
  async function apply(result: RoundResultDto, context: ContextStateDto) {
    if (!own() || store.getState().phase === 'TERMINATED') return;
    const entry = store.getState().entry;
    if (entry && result.roundId !== entry.roundId) {
      lock();
      clean(entry.roundId);
      navigate(contextRoute(scope.roomCode, context), { replace: true });
      return;
    }
    if (result.phase === 'VOTING' || result.phase === 'DECK_READY') {
      if (store.getState().phase === 'ROUND_RECONCILING') {
        store.setState({
          phase:
            previous === 'SUBMITTING'
              ? 'UNCONFIRMED'
              : previous === 'CONFIRM'
                ? 'REVIEW'
                : (previous ?? 'LOADING'),
        });
        resume();
      }
      return;
    }
    lock();
    if (result.phase === 'CANCELLED') {
      clean(entry?.roundId ?? result.roundId);
      navigate(`/room/${scope.roomCode}`, { replace: true, state: { roundCancelled: true } });
      return;
    }
    if (!['RESOLVED', 'NO_POSITIVE', 'FINALIZING', 'TIE_ROULETTE'].includes(result.phase)) {
      navigate(contextRoute(scope.roomCode, context), { replace: true });
      return;
    }
    const stamp = generation;
    const request = new AbortController();
    controller = request;
    try {
      const mine = await getMyBallot(scope.roomCode, session.participantToken, request.signal);
      if (request.signal.aborted || stamp !== generation || !own()) return;
      if (mine.roundId !== result.roundId || (entry && entry.roundId !== mine.roundId))
        throw new Error('Round changed');
      if (mine.myStatus === 'SUBMITTED') {
        if (
          (entry &&
            (mine.ballot.deckId !== entry.deckId ||
              mine.ballot.deckVersion !== entry.deckVersion)) ||
          (!entry && (!('deckId' in result) || mine.ballot.deckId !== result.deckId))
        )
          throw new Error('Deck changed');
        clean(result.roundId);
        store.setState({
          phase: 'SUBMITTED',
          acceptedBallot: mine.ballot,
          choices: {},
          superLikePlaceId: null,
        });
        navigate(`/room/${scope.roomCode}/result`, { replace: true });
      } else {
        clean(result.roundId);
        store.setState({
          phase: 'ROUND_ENDED',
          choices: {},
          superLikePlaceId: null,
          lastAction: null,
          error: null,
        });
      }
    } catch (cause) {
      if (request.signal.aborted || stamp !== generation || !own()) return;
      if (
        cause instanceof ApiError &&
        ['ROOM_CLOSED', 'ROOM_EXPIRED', 'INVALID_SESSION', 'NOT_A_PARTICIPANT'].includes(cause.code)
      ) {
        store.getState().terminate(scope, cause.code);
        return;
      }
      store.setState({ phase: 'ROUND_RECONCILING', error: 'NETWORK_ERROR' });
    }
  }
  return {
    lock,
    apply,
    stop() {
      generation++;
      controller?.abort();
    },
  };
}
