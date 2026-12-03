import { useRef } from 'react';
import { useRoundResult } from '../lib/use-round-result';
import { RoundEndedView } from '../components/RoundEndedView';
import { useCallback, useEffect, useId, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';

import { RoomErrorState } from '../components/RoomErrorState';
import { VotingErrorState, type VotingErrorKind } from '../components/VotingErrorState';
import { VotingSubmittedView } from '../components/VotingSubmittedView';
import { useRoomTransport } from '../lib/room-transport';
import { VotingHostControls } from '../components/VotingHostControls';
import { getSession } from '../lib/session';
import { deleteVoteDraft } from '../lib/vote-draft';
import { watchVoting } from '../lib/voting-realtime';
import { useVotingStore, type VotingPhase } from '../stores/voting';

/** Phases that mean "this participant has not been accepted": fail closed to the Lobby. */
const NOT_SUBMITTED: readonly VotingPhase[] = [
  'SWIPE',
  'REVIEW',
  'CONFIRM',
  'SUBMITTING',
  'READ_ONLY',
];

export function VotingSubmittedPage() {
  const { roomCode } = useParams<{ roomCode: string }>();

  // Key by roomCode so route changes tear down state and avoid stale session credentials
  return <VotingSubmittedInner key={roomCode ?? ''} roomCode={roomCode} />;
}

function terminationKind(reason: string): VotingErrorKind {
  if (reason === 'NOT_ROUND_PARTICIPANT' || reason === 'NOT_A_PARTICIPANT') return 'late-joiner';
  if (reason === 'ELIGIBILITY_LOST') return 'eligibility-lost';
  return 'terminal';
}

/**
 * T14 Submitted/Waiting screen. It has no fetch or socket lifecycle of its own: it reads the
 * shared voting store through the same route observer as the voting page (watchVoting), so the
 * roster ordering, absorbing Submitted status and terminal handling have one implementation.
 * Success is shown only after authoritative acceptance (BR-14, BR-17, NFR-06).
 */
function VotingSubmittedInner({ roomCode }: { roomCode?: string }) {
  const navigate = useNavigate();
  const observer = useRef<ReturnType<typeof watchVoting> | null>(null);
  const resultRefresh = useRef<(() => void) | null>(null);
  const transport = useRoomTransport();
  const scopeId = useId();

  // Hold the session in state: getSession re-reads storage and returns a new object every call.
  const [session, setSession] = useState(() => (roomCode ? getSession(roomCode) : null));
  const [retryCount, setRetryCount] = useState(0);
  const [forceFinishTerminal, setForceFinishTerminal] = useState<string | null>(null);

  const state = useVotingStore(
    useShallow((s) => ({
      scope: s.scope,
      phase: s.phase,
      roster: s.roster,
      error: s.error,
      termination: s.termination,
    })),
  );
  const ownsScope = state.scope?.roomCode === roomCode && state.scope?.id === scopeId;
  const participantId = session?.participantId;
  const lastRound = useRef<string | undefined>(undefined);

  const clearDraft = useCallback(() => {
    if (participantId && lastRound.current) deleteVoteDraft(participantId, lastRound.current);
  }, [participantId]);

  useEffect(() => {
    if (!roomCode || !session) {
      navigate('/');
      return;
    }
    const connection = watchVoting({
      scopeId,
      roomCode,
      session,
      socket: transport?.socketFor(session.participantToken),
      onRoundEnded: () => {
        useVotingStore.setState({ phase: 'ROUND_RECONCILING' });
        resultRefresh.current?.();
      },
      onWaiting: () => navigate(`/room/${roomCode}`, { replace: true }),
      // Accepted ballots stay accepted when the round advances, but the device draft goes (VE-22).
      onTerminated: (reason) => {
        if (reason === 'ROUND_ADVANCED') clearDraft();
      },
    });
    observer.current = connection;
    const unsubscribe = useVotingStore.subscribe((current) => {
      if (current.scope === connection.scope && current.entry)
        lastRound.current = current.entry.roundId;
    });
    return () => {
      unsubscribe();
      observer.current = null;
      connection.stop();
    };
  }, [roomCode, session, navigate, transport, scopeId, retryCount, clearDraft]);

  const result = useRoundResult(roomCode ?? '', session, observer, Boolean(session), retryCount);
  useEffect(() => {
    resultRefresh.current = result.refresh;
    return () => {
      resultRefresh.current = null;
    };
  }, [result.refresh]);

  // Terminal states erase the local draft (BR-18, FR-34).
  useEffect(() => {
    if (ownsScope && state.phase === 'TERMINATED') clearDraft();
  }, [ownsScope, state.phase, clearDraft]);

  // Not accepted, or the round is not ready yet: back to the Lobby (T09 will route to Swipe).
  const notAccepted =
    ownsScope &&
    (NOT_SUBMITTED.includes(state.phase) ||
      (state.phase === 'ERROR' && state.error === 'ROUND_NOT_READY'));
  useEffect(() => {
    if (notAccepted && roomCode) navigate(`/room/${roomCode}`, { replace: true });
  }, [notAccepted, roomCode, navigate]);

  if (!roomCode || !session) return null;

  const retry = () => {
    setSession(getSession(roomCode));
    setRetryCount((c) => c + 1);
  };
  const toLobby = () => navigate(`/room/${roomCode}`);

  if (ownsScope && state.phase === 'TERMINATED') {
    const reason = state.termination ?? 'INVALID_SESSION';
    if (forceFinishTerminal) return <RoomErrorState code={forceFinishTerminal} />;
    return (
      <VotingErrorState
        kind={terminationKind(reason)}
        roomCode={roomCode}
        errorCode={reason}
        onRetry={retry}
        onBackToLobby={toLobby}
      />
    );
  }

  if (ownsScope && ['ROUND_RECONCILING', 'ROUND_ENDED'].includes(state.phase))
    return (
      <RoundEndedView
        roomCode={roomCode}
        ended={state.phase === 'ROUND_ENDED'}
        onCheck={result.refresh}
      />
    );

  if (ownsScope && state.phase === 'ERROR' && state.error !== 'ROUND_NOT_READY') {
    const upstream = state.error === 'DECK_INVALID' || state.error === 'DECK_NOT_FOUND';
    return (
      <VotingErrorState
        kind={upstream ? 'upstream-deck' : 'rejected'}
        roomCode={roomCode}
        errorCode={state.error ?? 'INTERNAL_ERROR'}
        onRetry={retry}
        onBackToLobby={toLobby}
      />
    );
  }

  if (!ownsScope || state.phase !== 'SUBMITTED') {
    return (
      <div
        data-testid="voting-submitted-loading"
        className="flex min-h-[50dvh] items-center justify-center text-sm font-semibold text-muted"
      >
        Loading voting status…
      </div>
    );
  }

  return (
    <>
      <VotingSubmittedView
        roster={state.roster}
        myParticipantId={session.participantId}
        onBackToLobby={toLobby}
      />
      <VotingHostControls
        roomCode={roomCode}
        snapshot={result.snapshot}
        onRefresh={result.refresh}
        token={session.participantToken}
        onTerminal={(code) => {
          if (code === 'ROOM_EXPIRED' || code === 'ROOM_CLOSED') setForceFinishTerminal(code);
          if (state.scope) useVotingStore.getState().terminate(state.scope, code);
        }}
      />
    </>
  );
}
