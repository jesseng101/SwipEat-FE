import { ApiError } from '../api/client';
import { BallotConflictError, getMyBallot, submitBallot } from '../api/voting';
import type { SubmitBallotBody } from '../api/types';
import type { VotingScope, VotingStore } from '../stores/voting';
import { getSession, type StoredSession } from './session';
import { isCompleteBallot } from './voting-ballot';
import { isTransientVotingError, votingErrorState } from './voting-errors';

/** One submission coordinator per route scope. No socket or second recovery watcher. */
export function watchVotingSubmission(
  store: VotingStore,
  scope: VotingScope,
  session: StoredSession,
  onRoundEnded?: () => void,
) {
  let stopped = false;
  let busy = false;
  let controller: AbortController | undefined;
  let body: SubmitBallotBody | undefined;
  let identity: string | undefined;
  let lastRound: string | undefined;
  let lastChecked: string | undefined;
  const key = (roundId: string) => `swipeat:vote-submit:${scope.participantId}:${roundId}`;
  const own = () => {
    const current = getSession(scope.roomCode);
    return (
      !stopped &&
      store.getState().scope === scope &&
      current?.participantId === session.participantId &&
      current.participantToken === session.participantToken
    );
  };
  const matches = (input: SubmitBallotBody) => {
    const entry = store.getState().entry;
    return (
      own() &&
      entry?.roundId === input.roundId &&
      entry.deckId === input.deckId &&
      entry.deckVersion === input.deckVersion &&
      !['SUBMITTED', 'TERMINATED', 'ROUND_RECONCILING', 'ROUND_ENDED'].includes(
        store.getState().phase,
      )
    );
  };
  function marker(input: SubmitBallotBody, remove = false) {
    try {
      if (remove) localStorage.removeItem(key(input.roundId));
      else
        localStorage.setItem(
          key(input.roundId),
          JSON.stringify({
            deckId: input.deckId,
            deckVersion: input.deckVersion,
            conflict: store.getState().submissionConflict,
          }),
        );
    } catch {
      if (own()) store.setState({ draftStorageUnavailable: true });
    }
  }
  function capture(): SubmitBallotBody | undefined {
    const s = store.getState();
    if (
      !s.entry ||
      s.cursor !== s.entry.places.length ||
      !isCompleteBallot(s.entry, s.choices, s.superLikePlaceId)
    )
      return;
    return {
      roundId: s.entry.roundId,
      deckId: s.entry.deckId,
      deckVersion: s.entry.deckVersion,
      choices: s.entry.places.map((p) => ({ placeId: p.placeId, decision: s.choices[p.placeId]! })),
      superLikePlaceId: s.superLikePlaceId,
      submissionIdentity: globalThis.crypto?.randomUUID?.() ?? undefined,
    };
  }
  // The marker contains identity only, never choices. It prevents refresh from
  // making an uncertain POST editable; the existing T10 draft owns the ballot.
  const sync = () => {
    if (!own()) return;
    const s = store.getState();
    if (!s.entry) {
      controller?.abort();
      if (s.phase === 'TERMINATED' && lastRound) {
        try {
          localStorage.removeItem(key(lastRound));
        } catch {
          /* unavailable */
        }
      }
      return;
    }
    lastRound = s.entry.roundId;
    const id = JSON.stringify([s.entry.roundId, s.entry.deckId, s.entry.deckVersion]);
    if (identity !== id) {
      controller?.abort();
      identity = id;
      body = undefined;
    }
    if (s.phase === 'ROUND_RECONCILING') {
      controller?.abort();
      return;
    }
    if (['SUBMITTED', 'TERMINATED', 'ROUND_ENDED'].includes(s.phase)) {
      try {
        localStorage.removeItem(key(s.entry.roundId));
      } catch {
        /* storage may be unavailable */
      }
      controller?.abort();
      return;
    }
    if (!['SWIPE', 'REVIEW', 'READ_ONLY', 'CONFIRM'].includes(s.phase)) return;
    // The marker only matters when the phase or the deck changes, not on every swipe.
    const checked = `${id}|${s.phase}`;
    if (checked === lastChecked) return;
    lastChecked = checked;
    try {
      const raw = localStorage.getItem(key(s.entry.roundId));
      if (!raw) return;
      const saved: unknown = JSON.parse(raw);
      if (
        typeof saved === 'object' &&
        saved !== null &&
        'deckId' in saved &&
        'deckVersion' in saved &&
        saved.deckId === s.entry.deckId &&
        saved.deckVersion === s.entry.deckVersion
      ) {
        body = capture();
        store.setState({
          phase: 'UNCONFIRMED',
          submissionConflict: 'conflict' in saved && saved.conflict === true,
          error:
            'conflict' in saved && saved.conflict === true
              ? 'ALREADY_SUBMITTED_CONFLICT'
              : 'SUBMISSION_UNCONFIRMED',
        });
      } else localStorage.removeItem(key(s.entry.roundId));
    } catch {
      /* malformed marker cannot become a ballot or acceptance */
    }
  };
  const unsubscribe = store.subscribe(sync);
  sync();
  function error(input: SubmitBallotBody, err: unknown, isPost: boolean) {
    if (!matches(input)) return;
    const code = err instanceof ApiError ? err.code : 'NETWORK_ERROR';
    if (code === 'ROUND_NOT_VOTING' && onRoundEnded) {
      store.setState({ phase: 'ROUND_RECONCILING' });
      onRoundEnded();
      return;
    }
    if (votingErrorState(code) === 'TERMINATED') {
      marker(input, true);
      store.getState().terminate(scope, code);
    } else if (isPost) {
      if (code === 'ALREADY_SUBMITTED_CONFLICT') {
        store.setState({ submissionConflict: true });
        marker(input);
      }
      // A validated 4xx rejection permits correction. An ambiguous response does not.
      if (
        ![
          'NETWORK_ERROR',
          'SUBMISSION_UNCONFIRMED',
          'INVALID_RESPONSE',
          'ALREADY_SUBMITTED_CONFLICT',
        ].includes(code) &&
        err instanceof ApiError &&
        err.status >= 400 &&
        err.status < 500 &&
        ![408, 429].includes(err.status)
      )
        marker(input, true);
      store.getState().submitFailed(scope, code, err instanceof ApiError ? err.status : undefined);
    } else if (
      isTransientVotingError(code, err instanceof ApiError ? err.status : undefined) ||
      code === 'INVALID_RESPONSE'
    ) {
      store.setState({ error: code });
    } else {
      store.getState().fail(scope, code, err instanceof ApiError ? err.status : undefined);
    }
  }
  async function post(input: SubmitBallotBody, signal: AbortSignal) {
    try {
      const response = await submitBallot(scope.roomCode, session.participantToken, input, signal);
      if (!signal.aborted && matches(input)) {
        store.getState().accept(scope, response.ballot);
        if (store.getState().phase === 'SUBMITTED') marker(input, true);
      }
    } catch (err) {
      if (signal.aborted || !matches(input)) return;
      if (err instanceof BallotConflictError && err.acceptedBallot) {
        store.setState({ submissionConflict: true });
        marker(input);
        store.getState().accept(scope, err.acceptedBallot);
        if (store.getState().phase === 'SUBMITTED') marker(input, true);
      } else error(input, err, true);
    }
  }
  async function run(retry: boolean, initial = false) {
    if (!own() || busy) return;
    const s = store.getState();
    if (s.recovering || s.reconnecting || (retry && s.readOnly)) return;
    if (initial) {
      if (s.phase !== 'CONFIRM' || s.readOnly) return;
      body = capture();
      if (!body) return;
      s.submitting();
      if (store.getState().phase !== 'SUBMITTING') return;
      marker(body);
    } else if (s.phase !== 'UNCONFIRMED') return;
    const input = body ?? capture();
    // Even if a draft was unavailable, status recovery remains possible.
    const entry = s.entry;
    if (!entry) return;
    const target = input ?? {
      roundId: entry.roundId,
      deckId: entry.deckId,
      deckVersion: entry.deckVersion,
      choices: [],
      superLikePlaceId: null,
    };
    busy = true;
    const request = new AbortController();
    controller = request;
    if (!initial) store.setState({ checkingSubmission: true });
    try {
      if (initial) await post(target, request.signal);
      else {
        const status = await getMyBallot(scope.roomCode, session.participantToken, request.signal);
        if (request.signal.aborted || !matches(target)) return;
        if (status.roundId !== target.roundId)
          throw new ApiError('INVALID_RESPONSE', 'The round has changed.', 0);
        if (status.myStatus === 'SUBMITTED') {
          if (
            status.ballot.deckId !== target.deckId ||
            status.ballot.deckVersion !== target.deckVersion
          )
            throw new ApiError('INVALID_RESPONSE', 'The ballot belongs to another deck.', 0);
          store.getState().accept(scope, status.ballot);
          if (store.getState().phase === 'SUBMITTED') marker(target, true);
        } else if (
          retry &&
          input &&
          !store.getState().submissionConflict &&
          !store.getState().readOnly &&
          !store.getState().recovering &&
          !store.getState().reconnecting &&
          store.getState().phase === 'UNCONFIRMED'
        ) {
          // Retry sends the same frozen ballot only, after an authoritative Pending.
          store.setState({ phase: 'SUBMITTING', error: null });
          await post(input, request.signal);
        } else
          store.setState({
            error: store.getState().submissionConflict
              ? 'ALREADY_SUBMITTED_CONFLICT'
              : 'SUBMISSION_UNCONFIRMED',
          });
      }
    } catch (err) {
      if (!request.signal.aborted) error(target, err, false);
    } finally {
      busy = false;
      if (controller === request) {
        controller = undefined;
        if (own()) store.setState({ checkingSubmission: false });
      }
    }
  }
  return {
    confirm: () => run(false, true),
    check: () => run(false),
    retry: () => run(true),
    stop() {
      if (
        store.getState().scope === scope &&
        getSession(scope.roomCode)?.participantToken !== session.participantToken &&
        lastRound
      ) {
        try {
          localStorage.removeItem(key(lastRound));
        } catch {
          /* unavailable */
        }
      }
      stopped = true;
      controller?.abort();
      unsubscribe();
    },
  };
}
