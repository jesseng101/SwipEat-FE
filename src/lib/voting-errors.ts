import { getErrorMessage } from './errors';

export const votingErrorMessages: Record<string, string> = {
  ELIGIBILITY_LOST: 'You are no longer eligible for this voting round. Return to the lobby.',
  ROUND_CANCELLED: 'This voting round was cancelled. Return to the lobby.',
  ROUND_ADVANCED: 'This voting round has ended. Return to the lobby.',
  NOT_ROUND_PARTICIPANT: 'You are waiting for the next round. Return to the lobby.',
  ROUND_NOT_VOTING: 'This voting round has ended. Check the current round status.',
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
  // T13 must recover/validate the original own ballot before calling accept().
  // A code alone is not an accepted-ballot response.
  return 'ERROR' as const;
}

export function isTransientVotingError(code: string, httpStatus?: number) {
  if (
    [
      'DECK_INVALID',
      'DECK_MISMATCH',
      'ROUND_NOT_READY',
      'ROUND_NOT_VOTING',
      'INVALID_RESPONSE',
      'INVALID_BALLOT',
      'ALREADY_SUBMITTED_CONFLICT',
    ].includes(code)
  )
    return false;
  return (
    ['NETWORK_ERROR', 'INTERNAL_ERROR', 'SUBMISSION_UNCONFIRMED', 'TIMEOUT'].includes(code) ||
    // Proxy/rate-limit answers say nothing about the deck, so retry later.
    httpStatus === 408 ||
    httpStatus === 429 ||
    (httpStatus !== undefined && httpStatus >= 500 && httpStatus <= 599)
  );
}
