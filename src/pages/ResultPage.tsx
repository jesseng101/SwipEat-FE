import { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';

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
  const { scope, result, error } = useResultStore();

  useEffect(() => {
    if (!session) return;
    const watcher = watchResult(
      roomCode,
      session.participantToken,
      transport?.socketFor(session.participantToken),
      undefined,
      pageScope,
    );
    return watcher.stop;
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
  const ready = current && 'resultId' in current;
  return <h1 aria-live="polite">{ready ? 'Result ready' : 'Resolving…'}</h1>;
}
