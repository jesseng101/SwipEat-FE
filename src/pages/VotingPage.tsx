import { useEffect, useRef, useId } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { env } from '../config/env';
import { PlaceCard } from '../components/PlaceCard';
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
/** Read-only T03 shells. T09/T12/T13 provide the interactive screens. */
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
      termination: s.termination,
      error: s.error,
      recovering: s.recovering,
      reconnecting: s.reconnecting,
      roster: s.roster,
    })),
  );
  const lease = useVoteLease();
  const ownsScope = state.scope?.roomCode === code && state.scope.id === scopeId;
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
      <h1 className="text-2xl font-bold">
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
      <p className="text-sm text-muted">
        {state.phase === 'SUBMITTED'
          ? 'Your vote is locked. Waiting for the group result.'
          : 'Your choices stay private until you confirm your final vote.'}
      </p>
      {state.phase === 'SWIPE' && place && (
        <PlaceCard
          place={place}
          currentIndex={state.cursor}
          totalCards={state.entry!.places.length}
          nextPlace={state.entry!.places[state.cursor + 1]}
        />
      )}
      {/* Public-only roster shell; the interactive panel is Huy's T15. */}
      <ul aria-label="Voting status" className="space-y-2">
        {state.roster.map((p) => (
          <li
            key={p.participantId}
            className="flex justify-between gap-3 rounded-xl border border-line p-3"
          >
            <span>
              {p.displayName}
              {p.isHost ? ' · Host' : ''}
            </span>
            <span>{p.status === 'SUBMITTED' ? 'Submitted' : 'Pending'}</span>
          </li>
        ))}
      </ul>
      <RoundLeaveControl roomCode={code} inRound={true} />
    </section>
  );
}
