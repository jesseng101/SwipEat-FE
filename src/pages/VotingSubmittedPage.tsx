import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { getVotingStatus } from '../api/voting';
import type { ParticipantVoteStatusDto } from '../api/types';
import { VotingSubmittedView } from '../components/VotingSubmittedView';
import { getSession } from '../lib/session';
import { connectLobby, type LobbySocket } from '../lib/socket';
import { watchVoteStatus } from '../lib/voting-realtime';

export function VotingSubmittedPage() {
  const { roomCode } = useParams<{ roomCode: string }>();
  const navigate = useNavigate();

  const [roster, setRoster] = useState<ParticipantVoteStatusDto[]>([]);
  const [loading, setLoading] = useState(true);

  const session = roomCode ? getSession(roomCode) : null;

  useEffect(() => {
    if (!roomCode || !session) {
      navigate('/');
      return;
    }

    let socket: LobbySocket | null = null;
    let cleanupWatcher: (() => void) | null = null;

    // Load initial roster status
    getVotingStatus(roomCode, session.participantToken)
      .then((initialRoster) => {
        setRoster(initialRoster);
        setLoading(false);

        // Connect socket and listen to live updates
        socket = connectLobby(session.participantToken);
        socket.connect();

        cleanupWatcher = watchVoteStatus({
          socket,
          roomCode,
          token: session.participantToken,
          onRoster: setRoster,
        });
      })
      .catch(() => {
        setLoading(false);
      });

    return () => {
      cleanupWatcher?.();
      socket?.disconnect();
    };
  }, [roomCode, session, navigate]);

  if (!roomCode || !session) return null;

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
