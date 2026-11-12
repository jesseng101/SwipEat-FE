import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { ApiError } from '../api/client';
import { getVotingStatus } from '../api/voting';
import type { ParticipantVoteStatusDto, VotingTerminatedPayload } from '../api/types';
import { VotingErrorState, type VotingErrorKind } from '../components/VotingErrorState';
import { VotingSubmittedView } from '../components/VotingSubmittedView';
import { clearBallotDraft } from '../lib/ballot-draft';
import { useRoomTransport } from '../lib/room-transport';
import { getSession } from '../lib/session';
import { connectLobby, type LobbySocket } from '../lib/socket';
import { watchVoteStatus } from '../lib/voting-realtime';

// TODO (T09/T10 / #40): Resolve schema/version/phase alignment for the persisted ballot draft
// shape and voting routes after a shared route/data-layer decision.

export function VotingSubmittedPage() {
  const { roomCode } = useParams<{ roomCode: string }>();

  // Key by roomCode so route changes tear down state and avoid stale session credentials
  return <VotingSubmittedInner key={roomCode ?? ''} roomCode={roomCode} />;
}

function VotingSubmittedInner({ roomCode }: { roomCode?: string }) {
  const navigate = useNavigate();
  const transport = useRoomTransport();

  // Hold session in state to avoid re-reading storage every render (fixing infinite loop)
  const [session, setSession] = useState(() => (roomCode ? getSession(roomCode) : null));

  const [roster, setRoster] = useState<ParticipantVoteStatusDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [errorState, setErrorState] = useState<{
    kind: VotingErrorKind;
    errorCode?: string;
  } | null>(null);

  // Track if current participant has authoritatively reached SUBMITTED state (BR-14, BR-17)
  const hasSubmittedRef = useRef(false);
  const activeRoundIdRef = useRef<string | null>(null);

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
    let onVotingTerminated: ((payload: VotingTerminatedPayload) => void) | null = null;

    const handleError = (err: unknown) => {
      if (isCancelled) return;
      setLoading(false);

      if (err instanceof ApiError) {
        // Inspect server error codes before broad HTTP statuses (Requirement 3)
        // Terminal room or session errors:
        // Contract note: SESSION_EXPIRED handling is retained alongside INVALID_SESSION
        // until contract certainty confirms if SESSION_EXPIRED is formally distinct or legacy.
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

        // Eligibility errors (terminal for this participant in this round):
        if (err.code === 'NOT_A_PARTICIPANT' || err.code === 'NOT_ROUND_PARTICIPANT') {
          if (roomCode) {
            clearBallotDraft(roomCode);
          }
          setErrorState({ kind: 'late-joiner', errorCode: err.code });
          return;
        }

        // Round transition / not ready handling:
        if (err.code === 'ROUND_NOT_READY') {
          if (!hasSubmittedRef.current) {
            // Direct navigation before voting is ready or before authoritative acceptance:
            // Do not set hasSubmittedRef, do not render VotingSubmittedView, and do not subscribe as an accepted voter.
            navigate(`/room/${roomCode}`, { replace: true });
            return;
          }
          // Participant was already authoritatively SUBMITTED in this round.
          // During round transition to results/tallying, avoid falsely claiming pending or failed.
          return;
        }

        // Upstream deck errors on initial load:
        if (err.code === 'DECK_INVALID' || err.code === 'DECK_NOT_FOUND') {
          if (!hasSubmittedRef.current) {
            setErrorState({ kind: 'upstream-deck', errorCode: err.code });
          }
          return;
        }

        // Once authoritative submission is known (hasSubmittedRef.current === true),
        // background reconcile/network errors must never replace the Submitted screen
        // with generic Submission Failed (BR-14, FR-24: submitted ballot is immutable).
        // Only terminal room/session/eligibility errors above can change the screen.
        // Preserve silent/quiet retry or waiting behavior otherwise.
        if (hasSubmittedRef.current) {
          return;
        }

        setErrorState({ kind: 'rejected', errorCode: err.code });
      } else {
        // Non-ApiError (e.g. network drop / connection error)
        if (hasSubmittedRef.current) {
          // Reconcile/network error in background: preserve Submitted screen silently
          return;
        }
        setErrorState({ kind: 'rejected', errorCode: 'NETWORK_ERROR' });
      }
    };

    async function initialize() {
      try {
        const status = await getVotingStatus(roomCode!, session!.participantToken);
        if (isCancelled) return;

        // Check authoritative acceptance: Fail closed. If participant is absent or not SUBMITTED,
        // redirect to the safest existing Lobby route (BR-14, BR-17, NFR-06)
        // TODO (T09): Route non-submitted users to the Swipe/Review route when T09 provides it;
        // current Lobby fallback is acceptable meanwhile.
        const me = status.roster.find((p) => p.participantId === session!.participantId);
        if (me?.status !== 'SUBMITTED') {
          navigate(`/room/${roomCode}`, { replace: true });
          return;
        }

        hasSubmittedRef.current = true;
        setHasSubmitted(true);
        activeRoundIdRef.current = status.roundId;
        setRoster(status.roster);
        setLoading(false);

        // Reuse shared RoomConnectionBoundary transport; fallback to connectLobby only if standalone
        socket = transport
          ? transport.socketFor(session!.participantToken)
          : connectLobby(session!.participantToken);

        cleanupWatcher = watchVoteStatus({
          socket,
          roomCode: roomCode!,
          token: session!.participantToken,
          roundId: status.roundId,
          initial: status,
          skipInitialConnect: false,
          onRoster: (updatedRoster) => {
            if (isCancelled) return;
            const myStatus = updatedRoster.find(
              (p) => p.participantId === session!.participantId,
            );
            if (myStatus?.status !== 'SUBMITTED') {
              // TODO (T09): Route non-submitted users to the Swipe/Review route when T09 provides it;
              // current Lobby fallback is acceptable meanwhile.
              navigate(`/room/${roomCode}`, { replace: true });
              return;
            }
            setRoster(updatedRoster);
          },
          onError: (err) => {
            handleError(err);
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
        onVotingTerminated = (payload: VotingTerminatedPayload) => {
          if (isCancelled) return;
          if (
            !payload ||
            !activeRoundIdRef.current ||
            payload.roundId !== activeRoundIdRef.current
          ) {
            return;
          }

          if (payload.reason === 'ROUND_CANCELLED') {
            if (roomCode) {
              clearBallotDraft(roomCode);
            }
            navigate(`/room/${roomCode}`, { replace: true });
            return;
          }

          if (payload.reason === 'ROUND_ADVANCED') {
            // Accepted ballots remain accepted on the server (BR-14, BR-18). Keep the Submitted/Waiting view
            // (until Epic 4 routing exists); do not display an error or redirect.
            // Per BA VE-22, BR-24, and FR-35, erase device-local draft and temporary vote content on round change.
            if (roomCode) {
              clearBallotDraft(roomCode);
            }
            return;
          }

          if (payload.reason === 'ELIGIBILITY_LOST') {
            if (roomCode) {
              clearBallotDraft(roomCode);
            }
            setErrorState({ kind: 'eligibility-lost', errorCode: payload.reason });
            return;
          }
        };

        // Terminal socket events: immediately clear draft and transition to terminal view (BR-18, FR-34)
        socket.on('room:closed', onRoomClosed);
        socket.on('room:expired', onRoomExpired);
        socket.on('session:ended', onSessionEnded);
        socket.on('voting:terminated', onVotingTerminated);

        if (!socket.connected) {
          socket.connect();
        }
      } catch (err) {
        handleError(err);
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
        if (onVotingTerminated) socket.off('voting:terminated', onVotingTerminated);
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
          const freshSession = roomCode ? getSession(roomCode) : null;
          setSession(freshSession);
          setLoading(true);
          setHasSubmitted(false);
          hasSubmittedRef.current = false;
          setErrorState(null);
          setRetryCount((c) => c + 1);
        }}
        onBackToLobby={() => navigate(`/room/${roomCode}`)}
      />
    );
  }

  if (loading || !hasSubmitted) {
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
