import { describe, expect, it } from 'vitest';
import { criteriaInput } from '../test/context-fixtures';
import { criteriaDetails, criteriaDraftSchema, criteriaSubmitSchema } from './context-validation';

describe('criteria draft/submit validation', () => {
  it('allows incomplete drafts but requires radius, budget and cuisine at submission', () => {
    expect(criteriaDraftSchema.safeParse({}).success).toBe(true);
    const result = criteriaSubmitSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success)
      expect(criteriaDetails(result.error)).toEqual([
        { field: 'radiusKm', rule: 'required' },
        { field: 'budget', rule: 'required' },
        { field: 'cuisines', rule: 'required' },
      ]);
    expect(criteriaSubmitSchema.safeParse(criteriaInput).success).toBe(true);
  });
  it.each([
    [{ ...criteriaInput, radiusKm: 8 }, 'radiusKm', 'unsupported_value'],
    [{ ...criteriaInput, cuisines: ['NO_PREFERENCE', 'THAI'] }, 'cuisines', 'contradictory'],
    [{ ...criteriaInput, allergies: ['PEANUTS', 'PEANUTS'] }, 'allergies', 'duplicate'],
    [{ ...criteriaInput, dietary: 'VEGAN' }, 'dietary', 'invalid_type'],
    [{ ...criteriaInput, allergies: ['FREE_TEXT'] }, 'allergies', 'unsupported_value'],
  ])('reports field/rule for invalid input', (body, field, rule) => {
    const result = criteriaSubmitSchema.safeParse(body);
    if (result.success) throw new Error('Expected validation failure');
    expect(criteriaDetails(result.error)).toContainEqual({ field, rule });
  });
});
