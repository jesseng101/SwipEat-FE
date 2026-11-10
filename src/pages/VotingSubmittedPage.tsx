import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { ApiError } from '../api/client';
import { getVotingStatus } from '../api/voting';
import type { ParticipantVoteStatusDto } from '../api/types';
import { VotingErrorState, type VotingErrorKind } from '../components/VotingErrorState';
import { VotingSubmittedView } from '../components/VotingSubmittedView';
import { clearBallotDraft } from '../lib/ballot-draft';
import { getSession } from '../lib/session';
import { connectLobby, type LobbySocket } from '../lib/socket';
import { watchVoteStatus } from '../lib/voting-realtime';

export function VotingSubmittedPage() {
  const { roomCode } = useParams<{ roomCode: string }>();
  const navigate = useNavigate();

  // Hold session in state to avoid re-reading storage every render (fixing infinite loop)
  const [session] = useState(() => (roomCode ? getSession(roomCode) : null));

  const [roster, setRoster] = useState<ParticipantVoteStatusDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  const [errorState, setErrorState] = useState<{
    kind: VotingErrorKind;
    errorCode?: string;
  } | null>(null);

  const handleTerminal = useCallback(
    (code: string) => {
      if (roomCode) {
        clearBallotDraft(roomCode);
      }
      setErrorState({ kind: 'terminal', errorCode: code });
    },
    [roomCode],
  );

  useEffect(() => {
    if (!roomCode || !session) {
      navigate('/');
      return;
    }

    let isCancelled = false;
    let socket: LobbySocket | null = null;
    let cleanupWatcher: (() => void) | null = null;

    async function initialize() {
      try {
        const initialRoster = await getVotingStatus(roomCode!, session!.participantToken);
        if (isCancelled) return;

        // Check authoritative acceptance: If current participant is not SUBMITTED,
        // redirect back to swipe/voting screen (BR-14, BR-17, NFR-06)
        const me = initialRoster.find((p) => p.participantId === session!.participantId);
        if (me && me.status !== 'SUBMITTED') {
          navigate(`/room/${roomCode}/voting`, { replace: true });
          return;
        }

        setRoster(initialRoster);
        setLoading(false);

        // Connect socket and listen to live updates
        socket = connectLobby(session!.participantToken);
        socket.connect();

        cleanupWatcher = watchVoteStatus({
          socket,
          roomCode: roomCode!,
          token: session!.participantToken,
          onRoster: (updatedRoster) => {
            if (isCancelled) return;
            const myStatus = updatedRoster.find((p) => p.participantId === session!.participantId);
            if (myStatus && myStatus.status !== 'SUBMITTED') {
              navigate(`/room/${roomCode}/voting`, { replace: true });
              return;
            }
            setRoster(updatedRoster);
          },
        });

        // Terminal socket events: immediately clear draft and transition to terminal view (BR-18, FR-34)
        socket.on('room:closed', () => {
          if (!isCancelled) handleTerminal('ROOM_CLOSED');
        });
        socket.on('room:expired', () => {
          if (!isCancelled) handleTerminal('ROOM_EXPIRED');
        });
        socket.on('session:ended', () => {
          if (!isCancelled) handleTerminal('INVALID_SESSION');
        });
      } catch (err) {
        if (isCancelled) return;
        setLoading(false);
        if (err instanceof ApiError) {
          if (
            err.status === 401 ||
            err.status === 403 ||
            err.code === 'NOT_A_PARTICIPANT' ||
            err.code === 'NOT_ROUND_PARTICIPANT'
          ) {
            setErrorState({ kind: 'late-joiner', errorCode: err.code });
            return;
          }
          if (
            err.code === 'ROOM_CLOSED' ||
            err.code === 'ROOM_EXPIRED' ||
            err.code === 'INVALID_SESSION'
          ) {
            handleTerminal(err.code);
            return;
          }
          if (err.code === 'DECK_INVALID' || err.code === 'DECK_NOT_FOUND') {
            setErrorState({ kind: 'upstream-deck', errorCode: err.code });
            return;
          }
          setErrorState({ kind: 'rejected', errorCode: err.code });
        } else {
          setErrorState({ kind: 'rejected', errorCode: 'NETWORK_ERROR' });
        }
      }
    }

    void initialize();

    return () => {
      isCancelled = true;
      cleanupWatcher?.();
      socket?.disconnect();
    };
  }, [roomCode, session, navigate, handleTerminal, retryCount]);

  if (!roomCode || !session) return null;

  if (errorState) {
    return (
      <VotingErrorState
        kind={errorState.kind}
        roomCode={roomCode}
        errorCode={errorState.errorCode}
        onRetry={() => {
          setLoading(true);
          setErrorState(null);
          setRetryCount((c) => c + 1);
        }}
        onBackToLobby={() => navigate(`/room/${roomCode}`)}
      />
    );
  }

  if (loading) {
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
    <VotingSubmittedView
      roomCode={roomCode}
      roster={roster}
      myParticipantId={session.participantId}
      onBackToLobby={() => navigate(`/room/${roomCode}`)}
    />
  );
}
