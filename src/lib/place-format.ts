import type { PriceLevel } from '../api/types';

/**
 * Formats a price level into a human-readable label.
 * Returns 'Not available' if priceLevel is missing/null/undefined (never invented).
 */
export function formatPriceLevel(priceLevel?: PriceLevel | null): string {
  if (!priceLevel) return 'Not available';
  switch (priceLevel) {
    case 'BUDGET':
      return 'Budget ($)';
    case 'MODERATE':
      return 'Moderate ($$)';
    case 'PREMIUM':
      return 'Premium ($$$)';
    default:
      return 'Not available';
  }
}

/**
 * Formats a rating value to one decimal place with star.
 * Returns 'Not available' if rating is missing/null/undefined/NaN (never invented).
 */
export function formatRating(rating?: number | null): string {
  if (rating === null || rating === undefined || Number.isNaN(rating)) {
    return 'Not available';
  }
  return `${rating.toFixed(1)} ★`;
}

/**
 * Formats a straight-line distance in kilometers.
 * Returns 'Not available' if distance is missing/null/undefined/NaN (never invented).
 */
export function formatDistance(distanceKm?: number | null): string {
  if (distanceKm === null || distanceKm === undefined || Number.isNaN(distanceKm)) {
    return 'Not available';
  }
  return `${distanceKm.toFixed(1)} km`;
}

/**
 * Formats an uppercase tag string (e.g. "FAST_FOOD", "GLUTEN_FREE") into title case.
 */
export function formatTag(tag: string): string {
  if (!tag) return '';
  return tag
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

