import type { ErrorDetail } from '../api/types';
import { NICKNAME_MAX_LENGTH, NICKNAME_MIN_LENGTH } from './validation';

const fallbackMessage = 'Something went wrong. Please try again.';

// Match the English wireframes. Never use the server's message as a UI fallback.
const errorMessages = {
  VALIDATION_ERROR: 'Please check the highlighted fields and try again.',
  INVALID_ROOM_CODE: 'Enter a 6-character room code using letters A–Z and numbers 0–9.',
  INVALID_SESSION: 'Your room session has ended. Please join again.',
  NOT_A_PARTICIPANT: 'Please join this room to continue.',
  NOT_FOUND: 'The requested page or action could not be found.',
  ROOM_NOT_FOUND: 'The room could not be found. Please check the code or invite link.',
  ROOM_FULL: 'This room has reached its participant limit.',
  NICKNAME_TAKEN: 'This nickname is already in use. Please choose another one.',
  ROOM_CLOSED: 'This room has been closed.',
  ROOM_EXPIRED: 'This room has expired. Please create a new room to continue.',
  NEW_HOST_REQUIRED: 'Choose a new host before leaving the room.',
  INVALID_NEW_HOST: 'Choose a participant who is still connected to this room.',
  RATE_LIMITED: 'Too many attempts. Please wait a moment and try again.',
  INTERNAL_ERROR: fallbackMessage,
  ROOM_CODE_UNAVAILABLE: 'Could not create a room right now. Please try again.',
  NETWORK_ERROR: 'Could not connect. Please check your internet connection and try again.',
  HTTP_ERROR: 'Could not complete the request. Please try again.',
  ROUND_CHANGED: 'The round changed while loading. Check the current round and try again.',
  INSUFFICIENT_ACCEPTED_BALLOTS: 'At least two submitted votes are needed to finish early.',
  ABANDON_NOT_ALLOWED: 'Voting can no longer be abandoned.',
  INVALID_PHASE: 'This action is unavailable in the current round.',
  ROUND_ALREADY_TERMINAL: 'This round has already ended.',
  REMATCH_REQUIRED: 'Start a rematch from the result screen.',
  REMATCH_ALREADY_DECLINED: 'The host declined the rematch request.',
  NO_OPEN_REMATCH_REQUEST: 'There is no open rematch request.',
  NO_PREVIOUS_CRITERIA: 'There are no previous submitted criteria to copy.',
  INVALID_RESPONSE: 'Could not load the room information. Please try again.',
  SESSION_STORAGE_UNAVAILABLE:
    'Your browser could not save your room session. Please allow site storage and try again.',
  NOT_HOST: 'Only the current host can perform this action.',
  NOT_IN_CURRENT_ROUND: 'A round is in progress. You will join the next one.',
  DECK_NOT_FOUND: 'The group’s places are not ready yet.',
  CONTEXT_NOT_STARTED: 'This round is no longer active. Return to the lobby.',
  NOT_ENOUGH_PARTICIPANTS: 'At least 3 participants are required.',
  NOT_ENOUGH_SUBMISSIONS:
    'At least 3 participants must submit, and everyone included in this round must resubmit.',
  CONFIRMATION_REQUIRED:
    'Confirm that participants who have not submitted will wait for the next round.',
  DECK_ALREADY_FINALIZED: 'The group’s places are already ready.',
  CRITERIA_LOCKED: 'Criteria are locked because generation has started.',
  CRITERIA_ALREADY_SUBMITTED: 'Your criteria are already submitted, so a copy cannot replace them.',
  CRITERIA_UNCHANGED: 'Review and change your criteria before trying again.',
  GENERATION_IN_PROGRESS: 'The group’s places are being prepared. Please wait.',
  NO_MATCHING_PLACES: 'No places match the group’s mandatory constraints.',
  GENERATION_FAILED: 'Could not prepare the group’s places. Please try again.',
  CATALOG_UNAVAILABLE: 'Place data is not available right now. Please try again later.',
  DECK_INVALID: 'The group’s places could not be loaded. No votes were recorded.',
  NOT_ROUND_PARTICIPANT: 'A round is in progress. You will join the next one.',
  ROUND_NOT_READY: 'The voting round is not ready yet. Please wait.',
  VOTING_TERMINATED: 'This voting round has ended.',
  ELIGIBILITY_LOST: 'You are no longer eligible to participate in this voting round.',
  VOTING_TIMED_OUT:
    'Submission timed out without server confirmation. Your choices are saved. Please check status or retry.',
  ALREADY_SUBMITTED_CONFLICT: 'Your vote has already been submitted and recorded for this round.',
  VOTE_CONFLICT: 'Your vote has already been submitted and recorded for this round.',
};

/** Supports server codes and local client/storage codes; unknown values get a safe fallback. */
export function getErrorMessage(code: unknown): string {
  if (typeof code !== 'string' || !Object.hasOwn(errorMessages, code)) return fallbackMessage;
  return errorMessages[code as keyof typeof errorMessages];
}

/** Map details[].field/rule to inline feedback without displaying server text. */
export function getValidationMessage({ field, rule }: ErrorDetail): string {
  const criteriaLabels: Record<string, string> = {
    radiusKm: 'maximum travel distance',
    budget: 'budget preference',
    cuisines: 'cuisine preference',
    dietary: 'dietary requirements',
    allergies: 'allergies',
  };
  if (Object.hasOwn(criteriaLabels, field)) {
    if (rule === 'contradictory') return 'Choose No Preference or specific cuisines, not both.';
    if (rule === 'duplicate') return 'Select each option only once.';
    if (rule === 'required') return `Choose your ${criteriaLabels[field]}.`;
    return `Choose supported options for ${criteriaLabels[field]}.`;
  }
  if (field === 'nickname') {
    switch (rule) {
      case 'required':
      case 'invalid_type':
        return 'Enter a nickname.';
      case 'min_length':
        return `Nickname must contain at least ${NICKNAME_MIN_LENGTH} characters.`;
      case 'max_length':
        return `Nickname must contain at most ${NICKNAME_MAX_LENGTH} characters.`;
      case 'charset':
        return 'Use letters, numbers and spaces only.';
      case 'unique':
        return getErrorMessage('NICKNAME_TAKEN');
      default:
        return 'Enter a valid nickname.';
    }
  }

  if (field === 'roomCode') return getErrorMessage('INVALID_ROOM_CODE');

  if (
    field === 'referencePoint' ||
    field === 'referencePoint.lat' ||
    field === 'referencePoint.lng' ||
    field === 'referencePoint.label'
  ) {
    // Users select a place instead of entering coordinates directly.
    return 'Please select a valid place from the suggestions or preset list.';
  }

  if (field === 'newHostParticipantId') {
    return getErrorMessage(rule === 'required' ? 'NEW_HOST_REQUIRED' : 'INVALID_NEW_HOST');
  }

  return 'Please check this value and try again.';
}

/** Both end in the retryable WF-05 "could not generate" state; CATALOG_UNAVAILABLE = empty catalog. */
export const GENERATION_FAILURE_CODES = ['GENERATION_FAILED', 'CATALOG_UNAVAILABLE'] as const;
export type GenerationFailureCode = (typeof GENERATION_FAILURE_CODES)[number];
export function isGenerationFailure(
  code: string | null | undefined,
): code is GenerationFailureCode {
  return (
    code !== null &&
    code !== undefined &&
    (GENERATION_FAILURE_CODES as readonly string[]).includes(code)
  );
}
