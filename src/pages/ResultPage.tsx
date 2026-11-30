import { useEffect, useRef, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';

import { TieRoulette } from '../components/TieRoulette';
import { PlaceCard } from '../components/PlaceCard';
import { RoomErrorState } from '../components/RoomErrorState';
import { watchResult } from '../lib/result-realtime';
import { useRoomTransport } from '../lib/room-transport';
import { getSession } from '../lib/session';
import { useResultStore } from '../stores/result';

export function ResultPage() {
  const { roomCode = '' } = useParams();
  return <RoomResult key={roomCode} roomCode={roomCode} />;
}

function RoomResult({ roomCode }: { roomCode: string }) {
  const [session] = useState(() => getSession(roomCode));
  const transport = useRoomTransport();
  const [pageScope] = useState(() => ({}));
  const [retry, setRetry] = useState(0);
  const observer = useRef<ReturnType<typeof watchResult> | null>(null);
  const { scope, result, epic4, role, error } = useResultStore();

  useEffect(() => {
    if (!session) return;
    const watcher = watchResult(
      roomCode,
      session.participantToken,
      transport?.socketFor(session.participantToken),
      undefined,
      pageScope,
    );
    observer.current = watcher;
    return () => {
      observer.current = null;
      watcher.stop();
    };
  }, [roomCode, session, transport, pageScope, retry]);

  if (!session) return <Navigate to="/" replace />;
  if (pageScope === scope && error)
    return (
      <RoomErrorState
        code={error}
        fallbackTitle="Unable to load result"
        onRetry={() => setRetry((value) => value + 1)}
      />
    );
  const current = pageScope === scope ? result : null;
  if (current?.phase === 'CANCELLED' || current?.phase === 'COLLECTING')
    return <Navigate to={`/room/${roomCode}`} replace />;
  if (!current || !('resultId' in current))
    return (
      <h1 role="status">
        {current?.phase === 'VOTING' ? 'Voting is still in progress' : 'Resolving…'}
      </h1>
    );

  const forced = current.trigger === 'HOST_FORCE_FINISH';
  const methodLabel = {
    DIRECT_SCORE: 'Top score',
    ROULETTE: 'Tie roulette',
    NONE: 'No winner',
  }[current.method];
  const noPositive = current.phase === 'NO_POSITIVE';
  const winner = epic4?.resultPresentation?.winnerPlace;
  const directWinner = current.method === 'DIRECT_SCORE';
  if (directWinner && (!winner || winner.placeId !== current.winnerPlaceId))
    return (
      <RoomErrorState
        code="INVALID_RESPONSE"
        fallbackTitle="Unable to load the winning place"
        onRetry={() => setRetry((value) => value + 1)}
      />
    );

  return (
    <section
      className="mx-auto flex w-full max-w-lg flex-col gap-5 py-6"
      aria-labelledby="result-title"
    >
      <header className="space-y-3">
        <h1 id="result-title" className="text-2xl font-extrabold text-ink sm:text-3xl">
          {noPositive ? 'No venue received a Like' : directWinner ? 'Winning venue' : 'Tied result'}
        </h1>
        <div className="flex flex-wrap gap-2">
          <span className="rounded-full bg-brand-50 px-3 py-1 text-sm font-semibold text-brand-800">
            {forced ? 'Host finished early' : 'Everyone voted'}
          </span>
          <span className="rounded-full border border-line bg-surface px-3 py-1 text-sm font-semibold text-ink">
            {methodLabel}
          </span>
        </div>
        <p className="text-sm text-muted">
          Counted {current.acceptedVoterCount} of {current.includedVoterCount} votes
        </p>
        {forced && <p className="text-sm text-muted">Only submitted votes were counted.</p>}
      </header>
      {directWinner && winner && (
        <PlaceCard place={winner} currentIndex={0} totalCards={1} showProgress={false} />
      )}
      {current.method === 'ROULETTE' && (
        <TieRoulette
          roomCode={roomCode}
          resultId={current.resultId}
          tiedTopPlaceIds={current.tiedTopPlaceIds}
          candidates={epic4?.resultPresentation?.tiedPlaces ?? []}
          winnerPlaceId={current.winnerPlaceId!}
          onReveal={() => {}}
          onRecover={() => void observer.current?.refresh()}
        />
      )}
      {noPositive && role && (
        <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
          <p className="text-sm text-muted">A new round can offer different venues.</p>
          <button
            type="button"
            disabled
            aria-describedby="rematch-unavailable"
            className="min-h-12 rounded-xl border border-line px-4 py-2 text-sm font-semibold text-muted"
          >
            {role === 'HOST' ? 'Start New Round' : 'Request Rematch'}
          </button>
          <p id="rematch-unavailable" className="text-sm text-muted">
            Rematch is not available yet.
          </p>
        </div>
      )}
    </section>
  );
}
