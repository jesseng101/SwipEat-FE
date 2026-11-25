import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useResultStore } from '../stores/result';
import { useVotingStore } from '../stores/voting';
import { watchResult } from './result-realtime';
import { reconcileRound } from './round-reconciliation';
import { useRoomTransport } from './room-transport';
import { getSession, type StoredSession } from './session';
import { contextRoute } from './context-routing';
import type { watchVoting } from './voting-realtime';

/** Route owns the sole result observer; host controls consume its verified snapshot. */
export function useRoundResult(
  roomCode: string,
  credentials: StoredSession | null,
  voting?: React.RefObject<ReturnType<typeof watchVoting> | null>,
  enabled = true,
  generation = 0,
) {
  const navigate = useNavigate();
  const transport = useRoomTransport();
  const participantId = credentials?.participantId;
  const participantToken = credentials?.participantToken;
  const scope = useMemo(
    () => ({ roomCode, participantId, participantToken, generation }),
    [roomCode, participantId, participantToken, generation],
  );
  const watcher = useRef<ReturnType<typeof watchResult> | null>(null);
  const snapshot = useResultStore();
  useEffect(() => {
    if (!enabled || !participantId || !participantToken) return;
    const session = { participantId, participantToken };
    const connection = voting?.current;
    if (connection && connection.scope.participantId !== participantId) return;
    const reconciliation = connection
      ? reconcileRound(
          useVotingStore,
          connection.scope,
          session,
          navigate,
          connection.suspend,
          () => void connection.refresh(),
        )
      : null;
    const observer = watchResult(
      roomCode,
      session.participantToken,
      transport?.socketFor(session.participantToken),
      (result, context) => {
        const current = getSession(roomCode);
        if (
          context.me.participantId !== session.participantId ||
          current?.participantId !== participantId ||
          current.participantToken !== participantToken
        )
          return;
        if (reconciliation) void reconciliation.apply(result, context);
        else if (result.phase === 'CANCELLED') {
          // Context recovery restores the normal Epic 2 Start action.
          navigate(`/room/${roomCode}`, { replace: true, state: { roundCancelled: true } });
        } else if (
          ['RESOLVED', 'NO_POSITIVE', 'FINALIZING', 'TIE_ROULETTE'].includes(result.phase)
        ) {
          navigate(contextRoute(roomCode, context), { replace: true });
        }
      },
      scope,
      false,
      () => reconciliation?.lock(),
      (code) => {
        reconciliation?.stop();
        if (connection) useVotingStore.getState().terminate(connection.scope, code);
      },
    );
    watcher.current = observer;
    return () => {
      watcher.current = null;
      reconciliation?.stop();
      observer.stop();
    };
  }, [roomCode, voting, enabled, navigate, transport, scope, participantId, participantToken]);
  useEffect(() => {
    if (snapshot.scope !== scope || !snapshot.error || !voting?.current) return;
    const code = snapshot.error;
    if (['ROOM_CLOSED', 'ROOM_EXPIRED', 'INVALID_SESSION', 'NOT_A_PARTICIPANT'].includes(code))
      useVotingStore.getState().terminate(voting.current.scope, code);
  }, [snapshot, scope, voting]);
  // Exposed to submission and voting observers without creating another subscription.
  const refresh = useCallback(() => void watcher.current?.refresh(), []);
  return { snapshot: snapshot.scope === scope ? snapshot : null, refresh };
}
