import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { ApiError } from '../api/client';
import { getVotingStatus } from '../api/voting';
import type { ParticipantVoteStatusDto } from '../api/types';
import { VotingErrorState, type VotingErrorKind } from '../components/VotingErrorState';
import { VotingSubmittedView } from '../components/VotingSubmittedView';
import { clearBallotDraft } from '../lib/ballot-draft';
import { useRoomTransport } from '../lib/room-transport';
import { getSession } from '../lib/session';
import { connectLobby, type LobbySocket } from '../lib/socket';
import { watchVoteStatus } from '../lib/voting-realtime';

export function VotingSubmittedPage() {
  const { roomCode } = useParams<{ roomCode: string }>();
  const navigate = useNavigate();
  const transport = useRoomTransport();

  // Hold session in state to avoid re-reading storage every render (fixing infinite loop)
  const [session] = useState(() => (roomCode ? getSession(roomCode) : null));

  const [roster, setRoster] = useState<ParticipantVoteStatusDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  const [errorState, setErrorState] = useState<{
    kind: VotingErrorKind;
    errorCode?: string;
  } | null>(null);

  // Track if current participant has authoritatively reached SUBMITTED state (BR-14, BR-17)
  const hasSubmittedRef = useRef(false);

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

    let onRoomClosed: (() => void) | null = null;
    let onRoomExpired: (() => void) | null = null;
    let onSessionEnded: (() => void) | null = null;

    async function initialize() {
      try {
        const initialRoster = await getVotingStatus(roomCode!, session!.participantToken);
        if (isCancelled) return;

        // Check authoritative acceptance: Fail closed. If participant is absent or not SUBMITTED,
        // redirect to the safest existing Lobby route (BR-14, BR-17, NFR-06)
        const me = initialRoster.find((p) => p.participantId === session!.participantId);
        if (me?.status !== 'SUBMITTED') {
          navigate(`/room/${roomCode}`, { replace: true });
          return;
        }

        hasSubmittedRef.current = true;
        setRoster(initialRoster);
        setLoading(false);

        // Reuse shared RoomConnectionBoundary transport; fallback to connectLobby only if standalone
        socket = transport
          ? transport.socketFor(session!.participantToken)
          : connectLobby(session!.participantToken);

        cleanupWatcher = watchVoteStatus({
          socket,
          roomCode: roomCode!,
          token: session!.participantToken,
          skipInitialConnect: false,
          onRoster: (updatedRoster) => {
            if (isCancelled) return;
            const myStatus = updatedRoster.find((p) => p.participantId === session!.participantId);
            if (myStatus?.status !== 'SUBMITTED') {
              navigate(`/room/${roomCode}`, { replace: true });
              return;
            }
            setRoster(updatedRoster);
          },
          onError: (err) => {
            if (isCancelled) return;
            // If already submitted and 409 ROUND_NOT_READY occurs as Epic 4 begins, keep waiting screen
            if (
              err instanceof ApiError &&
              (err.code === 'ROUND_NOT_READY' || err.status === 409) &&
              hasSubmittedRef.current
            ) {
              return;
            }
          },
        });

        onRoomClosed = () => {
          if (!isCancelled) handleTerminal('ROOM_CLOSED');
        };
        onRoomExpired = () => {
          if (!isCancelled) handleTerminal('ROOM_EXPIRED');
        };
        onSessionEnded = () => {
          if (!isCancelled) handleTerminal('INVALID_SESSION');
        };

        // Terminal socket events: immediately clear draft and transition to terminal view (BR-18, FR-34)
        socket.on('room:closed', onRoomClosed);
        socket.on('room:expired', onRoomExpired);
        socket.on('session:ended', onSessionEnded);

        if (!socket.connected) {
          socket.connect();
        }
      } catch (err) {
        if (isCancelled) return;
        setLoading(false);
        if (err instanceof ApiError) {
          // Inspect server error codes before broad HTTP statuses (Requirement 3)
          if (
            err.code === 'ROOM_CLOSED' ||
            err.code === 'ROOM_EXPIRED' ||
            err.code === 'INVALID_SESSION' ||
            err.code === 'SESSION_EXPIRED' ||
            err.status === 401
          ) {
            handleTerminal(err.code || 'INVALID_SESSION');
            return;
          }
          if (err.code === 'NOT_A_PARTICIPANT' || err.code === 'NOT_ROUND_PARTICIPANT') {
            setErrorState({ kind: 'late-joiner', errorCode: err.code });
            return;
          }
          if (
            (err.code === 'ROUND_NOT_READY' || err.status === 409) &&
            hasSubmittedRef.current
          ) {
            // Participant already reached Submitted and Epic 4 is beginning.
            // Keep truthful waiting/results transition; do not show Submission Failed/Retry.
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
      if (socket) {
        if (onRoomClosed) socket.off('room:closed', onRoomClosed);
        if (onRoomExpired) socket.off('room:expired', onRoomExpired);
        if (onSessionEnded) socket.off('session:ended', onSessionEnded);
      }
      if (!transport && socket) {
        socket.disconnect();
      }
    };
  }, [roomCode, session, navigate, handleTerminal, retryCount, transport]);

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
      roster={roster}
      myParticipantId={session.participantId}
      onBackToLobby={() => navigate(`/room/${roomCode}`)}
    />
  );
}
