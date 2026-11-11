import { z } from 'zod';

import {
  allergySchema,
  budgetSchema,
  cuisineSelectionSchema,
  dietarySchema,
  radiusKmSchema,
} from '../api/context-schemas';
import type { CriteriaInput, ErrorDetail } from '../api/types';

/** A saved DTO also has status/version/timestamps, which are not request fields. */
export function toCriteriaInput(input: CriteriaInput): CriteriaInput {
  return {
    radiusKm: input.radiusKm,
    budget: input.budget,
    cuisines: input.cuisines,
    dietary: input.dietary,
    allergies: input.allergies,
  };
}

const shape = {
  radiusKm: radiusKmSchema.nullable().default(null),
  budget: budgetSchema.nullable().default(null),
  cuisines: z.array(cuisineSelectionSchema).default([]),
  dietary: z.array(dietarySchema).default([]),
  allergies: z.array(allergySchema).default([]),
};
function schema(submit: boolean) {
  return z.strictObject(shape).superRefine((value, ctx) => {
    for (const field of ['cuisines', 'dietary', 'allergies'] as const) {
      if (new Set(value[field]).size !== value[field].length)
        ctx.addIssue({ code: 'custom', path: [field], params: { rule: 'duplicate' } });
    }
    if (value.cuisines.includes('NO_PREFERENCE') && value.cuisines.length > 1)
      ctx.addIssue({ code: 'custom', path: ['cuisines'], params: { rule: 'contradictory' } });
    if (submit)
      for (const field of ['radiusKm', 'budget', 'cuisines'] as const) {
        if (value[field] === null || (field === 'cuisines' && !value.cuisines.length))
          ctx.addIssue({ code: 'custom', path: [field], params: { rule: 'required' } });
      }
  });
}
export const criteriaDraftSchema = schema(false);
export const criteriaSubmitSchema = schema(true);

/** Contract §5.2 uses one rule per top-level field, without array indexes. */
export function criteriaDetails(error: z.ZodError): ErrorDetail[] {
  const fields = new Map<string, ErrorDetail>();
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? 'body');
    const rule =
      issue.code === 'custom' && typeof issue.params?.rule === 'string'
        ? issue.params.rule
        : issue.code === 'invalid_type' || issue.code === 'unrecognized_keys'
          ? 'invalid_type'
          : 'unsupported_value';
    if (!fields.has(field)) fields.set(field, { field, rule });
  }
  return [...fields.values()];
}
