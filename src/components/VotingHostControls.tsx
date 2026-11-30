import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { useResultStore } from '../stores/result';
import { ForceFinishControls } from './ForceFinishControls';
import { AbandonVotingControls } from './AbandonVotingControls';

interface Props {
  roomCode: string;
  token: string;
  snapshot: ReturnType<typeof useResultStore.getState> | null;
  onRefresh: () => void;
  onTerminal: (code: string) => void;
}
export function VotingHostControls({
  roomCode,
  token,
  snapshot: state,
  onRefresh,
  onTerminal,
}: Props) {
  const navigate = useNavigate();
  const [notice, setNotice] = useState<string | null>(null);
  if (!state || state.result?.phase !== 'VOTING' || state.role !== 'HOST') return null;
  const { hostActions, votingProgress } = state.epic4 ?? {};
  if (!hostActions || !votingProgress) return null;
  return (
    <>
      {notice && <p role="status">{notice}</p>}
      <ForceFinishControls
        key={state.result.roundId}
        roomCode={roomCode}
        token={token}
        roundId={state.result.roundId}
        progress={votingProgress}
        {...hostActions}
        onRefresh={onRefresh}
        onResult={onRefresh}
        onTerminal={onTerminal}
        abandonAction={
          <AbandonVotingControls
            roomCode={roomCode}
            token={token}
            roundId={state.result.roundId}
            progress={votingProgress}
            canAbandon={hostActions.canAbandon}
            onRefresh={onRefresh}
            onNotice={setNotice}
            onTerminal={onTerminal}
            onResult={() => navigate(`/room/${roomCode}/result`, { replace: true })}
          />
        }
      />
    </>
  );
}
