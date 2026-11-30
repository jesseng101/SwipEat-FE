import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { watchResult } from '../lib/result-realtime';
import { useRoomTransport } from '../lib/room-transport';
import { clearVoteDrafts } from '../lib/vote-draft';
import { useResultStore } from '../stores/result';
import { ForceFinishControls } from './ForceFinishControls';

interface Props {
  roomCode: string;
  participantId: string;
  token: string;
  followResult?: boolean;
  onTerminal: (code: string) => void;
}

export function VotingHostControls({
  roomCode,
  participantId,
  token,
  followResult,
  onTerminal,
}: Props) {
  const navigate = useNavigate();
  const transport = useRoomTransport();
  const [scope] = useState(() => ({}));
  const observer = useRef<ReturnType<typeof watchResult> | null>(null);
  const state = useResultStore();
  const url = `/room/${encodeURIComponent(roomCode)}`;

  useEffect(() => {
    const watcher = watchResult(
      roomCode,
      token,
      transport?.socketFor(token),
      (result) => {
        if (
          followResult &&
          ['FINALIZING', 'TIE_ROULETTE', 'RESOLVED', 'NO_POSITIVE'].includes(result.phase)
        )
          navigate(`${url}/result`, { replace: true });
        if (followResult && result.phase === 'CANCELLED') {
          clearVoteDrafts(participantId);
          navigate(url, { replace: true });
        }
      },
      scope,
      false,
    );
    observer.current = watcher;
    return () => {
      observer.current = null;
      watcher.stop();
    };
  }, [roomCode, token, participantId, transport, navigate, url, followResult, scope]);

  if (state.scope !== scope || state.result?.phase !== 'VOTING') return null;
  const { hostActions, votingProgress } = state.epic4 ?? {};
  // The server includes hostActions only for the current Host, even outside the roster.
  if (!hostActions || !votingProgress) return null;

  return (
    <ForceFinishControls
      key={state.result.roundId}
      roomCode={roomCode}
      token={token}
      roundId={state.result.roundId}
      progress={votingProgress}
      {...hostActions}
      onRefresh={() => void observer.current?.refresh()}
      onResult={() => navigate(`${url}/result`, { replace: true })}
      onTerminal={onTerminal}
    />
  );
}
