import { useEffect, useRef, useId, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { env } from '../config/env';
import { SwipeDeck } from '../components/SwipeDeck';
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
/** T09 Swipe; Review/Confirm remain the T12/T13 handoff. */
function VotingConnection({ code }: { code: string }) {
  const navigate = useNavigate();
  const transport = useRoomTransport();
  const scopeId = useId();
  const state = useVotingStore(
    useShallow((s) => ({
      scope: s.scope,
      phase: s.phase,
      entry: s.entry,
      cursor: s.cursor,
      lastAction: s.lastAction,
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
      onWaiting: () => navigate(`/room/${code}`, { replace: true }),
      onSessionEnded: () => {
        transport?.disconnect();
        navigate('/', { replace: true });
      },
    });
    observer.current = connection;
    return () => {
      connection.stop();
      observer.current = null;
    };
  }, [code, navigate, transport, scopeId]);
  useEffect(() => {
    if (ownsScope && state.phase === 'TERMINATED') transport?.disconnect();
  }, [ownsScope, state.phase, transport]);
  useEffect(() => {
    if (ownsScope && state.phase === 'REVIEW') heading.current?.focus();
  }, [ownsScope, state.phase]);
  if (!ownsScope || state.phase === 'LOADING') return <p role="status">Loading your places…</p>;
  if (state.phase === 'TERMINATED')
    return ['ROOM_CLOSED', 'ROOM_EXPIRED'].includes(state.termination ?? '') ? (
      <RoomErrorState code={state.termination!} />
    ) : (
      <section data-testid="voting-terminal">
        <h1 className="text-2xl font-bold">Voting has ended</h1>
        <p>{getVotingErrorMessage(state.termination ?? 'CONTEXT_NOT_STARTED')}</p>
        <Link to={`/room/${code}`}>Return to Lobby</Link>
      </section>
    );
  if (state.phase === 'ERROR')
    return (
      <section>
        <h1 className="text-2xl font-bold">Unable to load voting</h1>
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
        <p role="status">{getVotingErrorMessage(state.error)} Your current vote is preserved.</p>
      )}
      {state.draftStorageUnavailable && (
        <p role="alert" className="rounded-xl border border-line bg-brand-50 p-3 text-sm">
          Your browser could not save your choices; refreshing may lose unsent choices.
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
      {/* Public-only roster (name, Host, Pending/Submitted) read from the store. */}
      <VoteStatusPanel roster={state.roster} myParticipantId={state.scope?.participantId} />
      <RoundLeaveControl roomCode={code} inRound={true} />
    </section>
  );
}
