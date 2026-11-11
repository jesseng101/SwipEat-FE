import { getErrorMessage } from './errors';

export const votingErrorMessages: Record<string, string> = {
  NOT_ROUND_PARTICIPANT: 'You are waiting for the next round. Return to the lobby.',
  ROUND_NOT_READY: 'Voting is not available yet. Return to the lobby.',
  DECK_INVALID: 'The group’s places could not be loaded. Return to the lobby.',
  DECK_MISMATCH: 'These choices belong to an earlier set of places. Reload the current round.',
  INVALID_BALLOT: 'Check that every place has one choice and your Super Like is on a liked place.',
  ALREADY_SUBMITTED_CONFLICT: 'Your vote was already submitted and cannot be changed.',
  SUBMISSION_UNCONFIRMED:
    'Your submission has not been confirmed. Check its status before trying again.',
};
export function getVotingErrorMessage(code: string) {
  return votingErrorMessages[code] ?? getErrorMessage(code);
}
export function votingErrorState(code: string) {
  if (
    [
      'INVALID_SESSION',
      'NOT_A_PARTICIPANT',
      'ROOM_CLOSED',
      'ROOM_EXPIRED',
      'NOT_ROUND_PARTICIPANT',
    ].includes(code)
  )
    return 'TERMINATED' as const;
  if (code === 'ALREADY_SUBMITTED_CONFLICT') return 'SUBMITTED' as const;
  return 'ERROR' as const;
}
