import { describe, expect, it } from 'vitest';

import { getErrorMessage, getValidationMessage } from './errors';

describe('Epic 2 safe error messages', () => {
  it.each([
    'NOT_HOST',
    'NOT_IN_CURRENT_ROUND',
    'DECK_NOT_FOUND',
    'CONTEXT_NOT_STARTED',
    'NOT_ENOUGH_PARTICIPANTS',
    'NOT_ENOUGH_SUBMISSIONS',
    'CONFIRMATION_REQUIRED',
    'DECK_ALREADY_FINALIZED',
    'CRITERIA_LOCKED',
    'CRITERIA_UNCHANGED',
    'GENERATION_IN_PROGRESS',
    'NO_MATCHING_PLACES',
    'GENERATION_FAILED',
  ])('maps %s to a distinct safe message', (code) => {
    const message = getErrorMessage(code);
    expect(message).not.toBe(getErrorMessage('UNKNOWN_CODE'));
    expect(message).not.toContain(code);
  });
  it.each(['radiusKm', 'budget', 'cuisines', 'dietary', 'allergies'])(
    'maps %s field errors without technical input',
    (field) => {
      expect(getValidationMessage({ field, rule: 'unsupported_value' })).toContain(
        'Choose supported options',
      );
      expect(getValidationMessage({ field, rule: 'duplicate' })).toBe(
        'Select each option only once.',
      );
      expect(
        getValidationMessage({ field, rule: 'Error: SQL SELECT * FROM criteria' }),
      ).not.toContain('SQL');
    },
  );
  it('explains missing choices and exclusive No Preference', () => {
    expect(getValidationMessage({ field: 'radiusKm', rule: 'required' })).toBe(
      'Choose your maximum travel distance.',
    );
    expect(getValidationMessage({ field: 'cuisines', rule: 'contradictory' })).toBe(
      'Choose No Preference or specific cuisines, not both.',
    );
  });
});
