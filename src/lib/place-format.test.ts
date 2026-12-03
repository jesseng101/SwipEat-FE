import { describe, expect, it } from 'vitest';

import { formatDistance, formatPriceLevel, formatRating, formatTag } from './place-format';

describe('place-format helpers', () => {
  describe('formatPriceLevel', () => {
    it('returns formatted label for valid price levels', () => {
      expect(formatPriceLevel('BUDGET')).toBe('Budget ($)');
      expect(formatPriceLevel('MODERATE')).toBe('Moderate ($$)');
      expect(formatPriceLevel('PREMIUM')).toBe('Premium ($$$)');
    });

    it('returns "Not available" for missing or null price levels (never invented)', () => {
      expect(formatPriceLevel(null)).toBe('Not available');
      expect(formatPriceLevel(undefined)).toBe('Not available');
      // @ts-expect-error test fallback for unknown value
      expect(formatPriceLevel('INVALID')).toBe('Not available');
    });
  });

  describe('formatRating', () => {
    it('formats valid rating with 1 decimal place and star', () => {
      expect(formatRating(4.5)).toBe('4.5 ★');
      expect(formatRating(5)).toBe('5.0 ★');
      expect(formatRating(3.24)).toBe('3.2 ★');
    });

    it('returns "Not available" for missing, null, or NaN rating (never invented)', () => {
      expect(formatRating(null)).toBe('Not available');
      expect(formatRating(undefined)).toBe('Not available');
      expect(formatRating(Number.NaN)).toBe('Not available');
    });
  });

  describe('formatDistance', () => {
    it('formats valid distance in km', () => {
      expect(formatDistance(1.2)).toBe('1.2 km');
      expect(formatDistance(5)).toBe('5.0 km');
      expect(formatDistance(0)).toBe('0.0 km');
    });

    it('returns "Not available" for missing, null, or NaN distance', () => {
      expect(formatDistance(null)).toBe('Not available');
      expect(formatDistance(undefined)).toBe('Not available');
      expect(formatDistance(Number.NaN)).toBe('Not available');
    });
  });

  describe('formatTag', () => {
    it('formats uppercase enum tags to title case', () => {
      expect(formatTag('VIETNAMESE')).toBe('Vietnamese');
      expect(formatTag('FAST_FOOD')).toBe('Fast Food');
      expect(formatTag('GLUTEN_FREE')).toBe('Gluten Free');
      expect(formatTag('')).toBe('');
    });
  });
});
