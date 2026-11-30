import type { useResultStore } from '../stores/result';
import { ForceFinishControls } from './ForceFinishControls';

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
  if (!state || state.result?.phase !== 'VOTING' || state.role !== 'HOST') return null;
  const { hostActions, votingProgress } = state.epic4 ?? {};
  if (!hostActions || !votingProgress) return null;
  return (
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
    />
  );
}
