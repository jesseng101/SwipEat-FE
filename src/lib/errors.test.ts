import { describe, expect, it } from 'vitest';

import { ApiError } from '../api/client';
import { getErrorMessage, getValidationMessage } from './errors';
import { SessionStorageError } from './session';
import { createRoomBodySchema } from './validation';

describe('getErrorMessage', () => {
  it.each([
    ['VALIDATION_ERROR', 'Please check the highlighted fields and try again.'],
    ['INVALID_ROOM_CODE', 'Enter a 6-character room code using letters A–Z and numbers 0–9.'],
    ['INVALID_SESSION', 'Your room session has ended. Please join again.'],
    ['NOT_A_PARTICIPANT', 'Please join this room to continue.'],
    ['NOT_FOUND', 'The requested page or action could not be found.'],
    ['ROOM_NOT_FOUND', 'The room could not be found. Please check the code or invite link.'],
    ['ROOM_FULL', 'This room has reached its participant limit.'],
    ['NICKNAME_TAKEN', 'This nickname is already in use. Please choose another one.'],
    ['ROOM_CLOSED', 'This room has been closed.'],
    ['ROOM_EXPIRED', 'This room has expired. Please create a new room to continue.'],
    ['NEW_HOST_REQUIRED', 'Choose a new host before leaving the room.'],
    ['INVALID_NEW_HOST', 'Choose a participant who is still connected to this room.'],
    ['RATE_LIMITED', 'Too many attempts. Please wait a moment and try again.'],
    ['INTERNAL_ERROR', 'Something went wrong. Please try again.'],
    ['ROOM_CODE_UNAVAILABLE', 'Could not create a room right now. Please try again.'],
    ['NETWORK_ERROR', 'Could not connect. Please check your internet connection and try again.'],
    ['HTTP_ERROR', 'Could not complete the request. Please try again.'],
    ['INVALID_RESPONSE', 'Could not load the room information. Please try again.'],
    [
      'SESSION_STORAGE_UNAVAILABLE',
      'Your browser could not save your room session. Please allow site storage and try again.',
    ],
    ['ELIGIBILITY_LOST', 'You are no longer eligible to participate in this voting round.'],
  ])('maps %s to corrective user feedback', (code, message) => {
    expect(getErrorMessage(code)).toBe(message);
  });

  it.each(['FUTURE_ERROR', '', 'constructor', 'toString', '__proto__', undefined, null, 500])(
    'uses a safe string fallback for unrecognized input: %j',
    (code) => {
      expect(getErrorMessage(code)).toBe('Something went wrong. Please try again.');
    },
  );

  it('does not expose raw API messages, stacks or database details', () => {
    const error = new ApiError(
      'INTERNAL_ERROR',
      'Prisma P2002: SELECT session_token_hash FROM participants',
      500,
    );

    expect(getErrorMessage(error.code)).toBe('Something went wrong. Please try again.');
    expect(getErrorMessage(error.message)).toBe('Something went wrong. Please try again.');
  });

  it('recognizes the session storage error used by saveSession', () => {
    expect(getErrorMessage(new SessionStorageError().code)).toContain('allow site storage');
  });
});

describe('getValidationMessage', () => {
  it.each([
    ['required', 'Enter a nickname.'],
    ['invalid_type', 'Enter a nickname.'],
    ['min_length', 'Nickname must contain at least 2 characters.'],
    ['max_length', 'Nickname must contain at most 20 characters.'],
    ['charset', 'Use letters, numbers and spaces only.'],
    ['unique', 'This nickname is already in use. Please choose another one.'],
    ['unknown-rule', 'Enter a valid nickname.'],
  ])('explains the nickname rule %s', (rule, message) => {
    expect(getValidationMessage({ field: 'nickname', rule })).toBe(message);
  });

  it.each(['referencePoint', 'referencePoint.lat', 'referencePoint.lng', 'referencePoint.label'])(
    'asks for a place selection when %s is invalid',
    (field) => {
      expect(getValidationMessage({ field, rule: 'invalid_type' })).toBe(
        'Please select a valid place from the suggestions or preset list.',
      );
    },
  );

  it('explains an invalid room code', () => {
    expect(getValidationMessage({ field: 'roomCode', rule: 'format' })).toBe(
      getErrorMessage('INVALID_ROOM_CODE'),
    );
  });

  it.each([
    ['required', 'NEW_HOST_REQUIRED'],
    ['connected_member', 'INVALID_NEW_HOST'],
    ['invalid_format', 'INVALID_NEW_HOST'],
  ])('explains the host selection rule %s', (rule, code) => {
    expect(getValidationMessage({ field: 'newHostParticipantId', rule })).toBe(
      getErrorMessage(code),
    );
  });

  it('does not expose unknown field names or rule contents', () => {
    expect(getValidationMessage({ field: 'session_token_hash', rule: 'SQL failure' })).toBe(
      'Please check this value and try again.',
    );
  });

  it('handles the rule and path produced by the shared Zod schemas', () => {
    const parsed = createRoomBodySchema.safeParse({
      nickname: 'A',
      referencePoint: { lat: 10.77, lng: 106.66, label: 'HCMUT' },
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) throw new Error('Expected invalid nickname');
    const issue = parsed.error.issues[0];
    if (!issue || issue.code !== 'custom') throw new Error('Expected a custom validation issue');

    expect(
      getValidationMessage({
        field: issue.path.join('.'),
        rule: issue.params?.rule as string,
      }),
    ).toBe('Nickname must contain at least 2 characters.');
  });
});
