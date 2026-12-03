import { useRoundResult } from '../lib/use-round-result';
import { RoundEndedView } from '../components/RoundEndedView';
import { useEffect, useRef, useId, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { env } from '../config/env';
import { SwipeDeck } from '../components/SwipeDeck';
import { ConfirmVoteDialog } from '../components/ConfirmVoteDialog';
import { watchVotingSubmission } from '../lib/voting-submission';
import { isCompleteBallot } from '../lib/voting-ballot';
import { BallotReview } from '../components/BallotReview';
import { VotingHostControls } from '../components/VotingHostControls';
import { VoteStatusPanel } from '../components/VoteStatusPanel';
import { RoomErrorState } from '../components/RoomErrorState';
import { RoundLeaveControl } from '../components/RoundLeaveControl';
import { VoteLeaseNotice } from '../components/VoteLeaseNotice';
import { getVotingErrorMessage } from '../lib/voting-errors';
import { watchVoting } from '../lib/voting-realtime';
import { useRoomTransport } from '../lib/room-transport';
import { useVoteLease } from '../lib/use-vote-lease';
import { getSession } from '../lib/session';
import { roomCodeSchema } from '../lib/validation';
import { useVotingStore } from '../stores/voting';

export function VotingPage() {
  const { roomCode } = useParams();
  const parsed = roomCodeSchema.safeParse(roomCode);
  if (!parsed.success) return <RoomErrorState code="INVALID_ROOM_CODE" />;
  if (!env.enableEpic3Voting) return <Navigate to={`/room/${parsed.data}/deck`} replace />;
  return <VotingConnection key={parsed.data} code={parsed.data} />;
}
/** T09 Swipe, T12 Review and the explicit T13 confirmation/submission flow. */
function VotingConnection({ code }: { code: string }) {
  const navigate = useNavigate();
  const transport = useRoomTransport();
  const scopeId = useId();
  const [session] = useState(() => getSession(code));
  const state = useVotingStore(
    useShallow((s) => ({
      scope: s.scope,
      phase: s.phase,
      entry: s.entry,
      cursor: s.cursor,
      lastAction: s.lastAction,
      choices: s.choices,
      superLikePlaceId: s.superLikePlaceId,
      readOnly: s.readOnly,
      checkingSubmission: s.checkingSubmission,
      submissionConflict: s.submissionConflict,
      termination: s.termination,
      error: s.error,
      recovering: s.recovering,
      reconnecting: s.reconnecting,
      roster: s.roster,
      draftStorageUnavailable: s.draftStorageUnavailable,
    })),
  );
  const ownsScope = state.scope?.roomCode === code && state.scope.id === scopeId;
  const lease = useVoteLease(ownsScope);
  const [announcement, setAnnouncement] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const submission = useRef<ReturnType<typeof watchVotingSubmission> | null>(null);
  const resultRefresh = useRef<(() => void) | null>(null);
  const observer = useRef<ReturnType<typeof watchVoting> | null>(null);
  useEffect(() => {
    const session = getSession(code);
    if (!session) {
      navigate(`/join/${code}`, { replace: true });
      return;
    }
    const connection = watchVoting({
      scopeId,
      roomCode: code,
      session,
      socket: transport?.socketFor(session.participantToken),
      onRoundEnded: () => {
        useVotingStore.setState({ phase: 'ROUND_RECONCILING' });
        void resultRefresh.current?.();
      },
      onWaiting: () => navigate(`/room/${code}`, { replace: true }),
      onSessionEnded: () => {
        transport?.disconnect();
        navigate('/', { replace: true });
      },
    });
    observer.current = connection;
    const sender = watchVotingSubmission(useVotingStore, connection.scope, session, () =>
      resultRefresh.current?.(),
    );
    submission.current = sender;
    return () => {
      sender.stop();
      submission.current = null;
      connection.stop();
      observer.current = null;
    };
  }, [code, navigate, transport, scopeId]);
  const result = useRoundResult(code, session, observer);
  useEffect(() => {
    resultRefresh.current = result.refresh;
    return () => {
      resultRefresh.current = null;
    };
  }, [result.refresh]);
  useEffect(() => {
    if (
      ownsScope &&
      state.phase === 'TERMINATED' &&
      ['ROOM_CLOSED', 'ROOM_EXPIRED', 'INVALID_SESSION', 'NOT_A_PARTICIPANT'].includes(
        state.termination ?? '',
      )
    )
      transport?.disconnect();
  }, [ownsScope, state.phase, state.termination, transport]);
  const previousPhase = useRef(state.phase);
  useEffect(() => {
    if (ownsScope && state.phase === 'REVIEW' && previousPhase.current === 'CONFIRM') {
      document
        .querySelector<HTMLButtonElement>(
          '[data-testid="ballot-review"] button[data-review-submit]',
        )
        ?.focus();
    } else if (
      ownsScope &&
      ['REVIEW', 'UNCONFIRMED', 'SUBMITTED', 'SUBMITTING', 'ERROR', 'TERMINATED'].includes(
        state.phase,
      )
    )
      heading.current?.focus();
    previousPhase.current = state.phase;
  }, [ownsScope, state.phase]);
  if (!ownsScope || state.phase === 'LOADING') return <p role="status">Loading your places…</p>;
  if (state.phase === 'TERMINATED')
    return ['ROOM_CLOSED', 'ROOM_EXPIRED'].includes(state.termination ?? '') ? (
      <RoomErrorState code={state.termination!} />
    ) : (
      <section data-testid="voting-terminal">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold">
          Voting has ended
        </h1>
        <p role="alert">{getVotingErrorMessage(state.termination ?? 'CONTEXT_NOT_STARTED')}</p>
        <Link to={`/room/${code}`}>Return to Lobby</Link>
      </section>
    );
  if (['ROUND_RECONCILING', 'ROUND_ENDED'].includes(state.phase))
    return (
      <RoundEndedView
        roomCode={code}
        ended={state.phase === 'ROUND_ENDED'}
        onCheck={result.refresh}
      />
    );
  if (state.phase === 'ERROR')
    return (
      <section>
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold">
          Unable to load voting
        </h1>
        <p role="alert">{getVotingErrorMessage(state.error ?? 'INTERNAL_ERROR')}</p>
        <button
          type="button"
          disabled={state.recovering}
          onClick={() => void observer.current?.refresh()}
          className="min-h-12 rounded-xl border border-line px-4"
        >
          Try again
        </button>
        <Link className="ml-4" to={`/room/${code}`}>
          Return to Lobby
        </Link>
      </section>
    );
  const place = state.entry?.places[state.cursor];
  const reviewState = () => {
    const current = useVotingStore.getState();
    return current.scope === state.scope &&
      current.entry?.roundId === state.entry?.roundId &&
      current.entry?.deckId === state.entry?.deckId &&
      current.entry?.deckVersion === state.entry?.deckVersion &&
      current.phase === 'REVIEW' &&
      !current.readOnly &&
      !current.recovering &&
      !current.reconnecting &&
      current.error !== 'SUBMISSION_UNCONFIRMED'
      ? current
      : null;
  };
  const hostSession =
    ownsScope &&
    state.roster.some(
      (member) => member.participantId === state.scope?.participantId && member.isHost,
    )
      ? getSession(code)
      : null;
  return (
    <section className="space-y-5" data-testid="voting-page">
      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="vote-announcement"
      >
        {announcement}
      </p>
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold">
        {state.phase === 'SUBMITTED'
          ? 'Vote submitted'
          : state.phase === 'READ_ONLY'
            ? 'Voting is open in another tab'
            : state.phase === 'SWIPE'
              ? 'Evaluate places'
              : state.phase === 'UNCONFIRMED'
                ? 'Submission not confirmed'
                : state.phase === 'SUBMITTING'
                  ? 'Submitting your vote…'
                  : 'Review your choices'}
      </h1>
      {state.phase === 'READ_ONLY' && !lease.locked && (
        <VoteLeaseNotice onTakeOver={lease.takeOver} />
      )}
      {(state.reconnecting || state.recovering) && (
        <p role="status">{state.reconnecting ? 'Reconnecting…' : 'Syncing your round…'}</p>
      )}
      {state.error && (
        <p role="status">
          {getVotingErrorMessage(state.error)}
          {Object.keys(state.choices).length > 0 ? ' Your current vote is preserved.' : ''}
        </p>
      )}
      {state.draftStorageUnavailable && (
        <p role="alert" className="rounded-xl border border-line bg-brand-50 p-3 text-sm">
          Your browser could not save your choices; refreshing may lose unsent choices.
        </p>
      )}
      {state.phase === 'SUBMITTED' && state.submissionConflict && (
        <p role="status">
          Your previously submitted vote remains locked. No choices were replaced.
        </p>
      )}
      <p className="text-sm text-muted">
        {state.phase === 'SUBMITTED'
          ? 'Your vote is locked. Waiting for the group result.'
          : 'Your choices stay private until you confirm your final vote.'}
      </p>
      {state.phase === 'SWIPE' && place && (
        <SwipeDeck
          announceProgress={false}
          place={place}
          index={state.cursor}
          total={state.entry!.places.length}
          nextPlace={state.entry!.places[state.cursor + 1]}
          disabled={state.recovering || state.reconnecting}
          canUndo={Boolean(state.lastAction?.undoable)}
          onChoose={(decision) => {
            const before = useVotingStore.getState();
            before.choose(place.placeId, decision);
            const after = useVotingStore.getState();
            if (after.scope !== before.scope || after.cursor !== before.cursor + 1) return false;
            setAnnouncement(
              `${decision === 'LIKE' ? 'Liked' : 'Passed'} ${place.name}. ${after.phase === 'REVIEW' ? 'All places evaluated. Review your choices.' : `Card ${after.cursor + 1} of ${after.entry!.places.length}: ${after.entry!.places[after.cursor]!.name}.`}`,
            );
            return true;
          }}
          onUndo={() => {
            const before = useVotingStore.getState();
            before.undo();
            const after = useVotingStore.getState();
            if (after.scope !== before.scope || after.cursor !== before.cursor - 1) return false;
            setAnnouncement(
              `Previous choice undone. Card ${after.cursor + 1} of ${after.entry!.places.length}.`,
            );
            return true;
          }}
        />
      )}
      {state.phase === 'UNCONFIRMED' && (
        <section
          aria-label="Submission recovery"
          className="space-y-3 rounded-2xl border border-line bg-brand-50 p-4"
        >
          <h2 className="font-bold">Check your submission</h2>
          {state.checkingSubmission && <p role="status">Checking submission status...</p>}
          <p>
            Your choices are kept unchanged until the server confirms your submission. Retry checks
            status first and only resends this same vote if it is still pending.
          </p>
          {state.entry && !isCompleteBallot(state.entry, state.choices, state.superLikePlaceId) && (
            <p role="alert">
              Your complete draft is unavailable. Check Status to find out whether your vote was
              accepted.
            </p>
          )}
          <button
            type="button"
            disabled={state.checkingSubmission || state.recovering || state.reconnecting}
            className="min-h-12 rounded-xl border border-line px-4 font-semibold disabled:opacity-50"
            onClick={() => void submission.current?.check()}
          >
            Check Status
          </button>
          {!state.submissionConflict && (
            <button
              type="button"
              disabled={
                state.checkingSubmission ||
                state.readOnly ||
                state.recovering ||
                state.reconnecting ||
                !state.entry ||
                !isCompleteBallot(state.entry, state.choices, state.superLikePlaceId)
              }
              className="ml-3 min-h-12 rounded-xl bg-brand-800 px-4 font-semibold text-white disabled:opacity-50"
              onClick={() => void submission.current?.retry()}
            >
              Retry
            </button>
          )}
        </section>
      )}
      {state.entry &&
        (['REVIEW', 'CONFIRM', 'UNCONFIRMED'].includes(state.phase) ||
          (state.phase === 'READ_ONLY' && state.cursor === state.entry.places.length)) && (
          <BallotReview
            entry={state.entry}
            choices={state.choices}
            superLikePlaceId={state.superLikePlaceId}
            disabled={
              state.phase !== 'REVIEW' ||
              state.readOnly ||
              state.recovering ||
              state.reconnecting ||
              state.error === 'SUBMISSION_UNCONFIRMED'
            }
            showSubmit={state.phase !== 'UNCONFIRMED'}
            onToggle={(placeId) => {
              const before = reviewState();
              if (!before) return false;
              before.toggle(placeId);
              const after = useVotingStore.getState();
              if (after.choices === before.choices) return false;
              const name = after.entry!.places.find((p) => p.placeId === placeId)!.name;
              setAnnouncement(
                `${name} moved to ${after.choices[placeId] === 'LIKE' ? 'Liked' : 'Passed'}.${before.superLikePlaceId === placeId && after.superLikePlaceId === null ? ' Super Like cleared.' : ''}`,
              );
              return true;
            }}
            onSuperLike={(placeId) => {
              const before = reviewState();
              if (!before) return false;
              before.superLike(placeId);
              const after = useVotingStore.getState();
              if (after.superLikePlaceId === before.superLikePlaceId) return false;
              setAnnouncement(
                placeId === null
                  ? 'Super Like cleared.'
                  : `Super Like assigned to ${after.entry!.places.find((p) => p.placeId === placeId)!.name}.`,
              );
              return true;
            }}
            onSubmit={() => {
              const current = reviewState();
              if (current) current.confirm();
            }}
          />
        )}
      {state.phase === 'CONFIRM' && state.entry && (
        <ConfirmVoteDialog
          liked={Object.values(state.choices).filter((v) => v === 'LIKE').length}
          passed={Object.values(state.choices).filter((v) => v === 'PASS').length}
          superLikeName={
            state.entry.places.find((p) => p.placeId === state.superLikePlaceId)?.name ?? null
          }
          disabled={state.readOnly || state.recovering || state.reconnecting}
          onCancel={() => {
            const current = useVotingStore.getState();
            if (
              current.scope === state.scope &&
              current.entry?.roundId === state.entry?.roundId &&
              current.entry?.deckId === state.entry?.deckId &&
              current.entry?.deckVersion === state.entry?.deckVersion
            )
              current.cancelConfirm();
          }}
          onConfirm={() => void submission.current?.confirm()}
        />
      )}
      {/* Public-only roster (name, Host, Pending/Submitted) read from the store. */}
      <VoteStatusPanel roster={state.roster} myParticipantId={state.scope?.participantId} />
      {hostSession && (
        <VotingHostControls
          roomCode={code}
          token={hostSession.participantToken}
          snapshot={result.snapshot}
          onRefresh={result.refresh}
          onTerminal={(reason) => {
            if (state.scope) useVotingStore.getState().terminate(state.scope, reason);
          }}
        />
      )}
      <RoundLeaveControl roomCode={code} inRound={true} />
    </section>
  );
}
