import { contextRoute } from '../lib/context-routing';
import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';

import { TieRoulette } from '../components/TieRoulette';
import { PlaceCard } from '../components/PlaceCard';
import { RematchControls } from '../components/RematchControls';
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
  const navigate = useNavigate();
  const [session] = useState(() => getSession(roomCode));
  const transport = useRoomTransport();
  const [pageScope] = useState(() => ({}));
  const [revealedResult, setRevealedResult] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [terminal, setTerminal] = useState<string | null>(null);
  const observer = useRef<ReturnType<typeof watchResult> | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusedResult = useRef<string | null>(null);
  const { scope, result, epic4, role, version, deckSize, inRound, error } = useResultStore();

  useEffect(() => {
    if (!session) return;
    const watcher = watchResult(
      roomCode,
      session.participantToken,
      transport?.socketFor(session.participantToken),
      (result, context) => {
        if (!['RESOLVED', 'NO_POSITIVE', 'FINALIZING', 'TIE_ROULETTE'].includes(result.phase))
          navigate(contextRoute(roomCode, context), { replace: true });
      },
      pageScope,
    );
    observer.current = watcher;
    return () => {
      observer.current = null;
      watcher.stop();
    };
  }, [roomCode, session, transport, pageScope, retry, navigate]);

  // Move keyboard and screen-reader focus to the outcome once per committed result (NFR-07).
  const committedId =
    pageScope === scope && result && 'resultId' in result ? result.resultId : null;
  useEffect(() => {
    if (!committedId || focusedResult.current === committedId) return;
    focusedResult.current = committedId;
    heading.current?.focus();
  }, [committedId]);

  if (!session) return <Navigate to="/" replace />;
  if (terminal) return <RoomErrorState code={terminal} />;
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
    return (
      <Navigate
        to={`/room/${roomCode}${current.phase === 'COLLECTING' && inRound ? '/criteria' : ''}`}
        replace
      />
    );
  if (!current || !('resultId' in current))
    return (
      <h1 role="status" className="mx-auto w-full max-w-lg py-6 text-xl font-extrabold text-ink">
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
      className="mx-auto flex w-full min-w-0 max-w-lg flex-col gap-5 py-6"
      aria-labelledby="result-title"
    >
      <p role="status" className="sr-only">
        Result ready
      </p>
      <header className="space-y-3">
        <h1
          id="result-title"
          ref={heading}
          tabIndex={-1}
          className="text-2xl font-extrabold text-ink focus:outline-none sm:text-3xl"
        >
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
          onReveal={() => setRevealedResult(current.resultId)}
          onRecover={() => void observer.current?.refresh()}
        />
      )}
      {(current.method !== 'ROULETTE' || revealedResult === current.resultId) && role && (
        <RematchControls
          key={current.roundId}
          roomCode={roomCode}
          token={session.participantToken}
          participantId={session.participantId}
          role={role}
          roundId={current.roundId}
          version={version}
          request={epic4?.rematchRequest ?? null}
          deckSize={deckSize}
          onRefresh={() => void observer.current?.refresh()}
          onTerminal={setTerminal}
        />
      )}
    </section>
  );
}
