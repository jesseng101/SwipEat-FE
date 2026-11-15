import { useEffect, useRef, useState } from 'react';

import type { DeckPlaceDto, VotingPlaceSnapshotDto } from '../api/types';
import { formatDistance, formatPriceLevel, formatRating } from '../lib/place-format';
import { useImageFallback } from '../lib/use-image-fallback';
import { PlaceDetailsDialog } from './PlaceDetailsDialog';

/**
 * PlaceCardData derived directly from VotingPlaceSnapshotDto with optional extended fields (BR-04).
 */
export type PlaceCardData = VotingPlaceSnapshotDto &
  Partial<
    Pick<
      DeckPlaceDto,
      | 'menuUrl'
      | 'cuisineTags'
      | 'dietarySupportTags'
      | 'allergenAccommodationTags'
      | 'metadataSource'
    >
  >;

export interface PlaceCardProps {
  place: PlaceCardData;
  currentIndex: number;
  totalCards: number;
  nextPlace?: PlaceCardData | null;
  actions?: React.ReactNode;
  className?: string;
  onViewDetailsChange?: (isOpen: boolean) => void;
  /** False when the parent owns a persistent live region for decisions/progress. */
  announceProgress?: boolean;
}

/**
 * WF-01: Place Card component with snapshot fields, progress, View Details dialog,
 * image preload and 3 s fallback (AC-02.4).
 */
export function PlaceCard({
  place,
  currentIndex,
  totalCards,
  nextPlace,
  actions,
  className = '',
  onViewDetailsChange,
  announceProgress = true,
}: PlaceCardProps) {
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const imageUrl = place.photoUrl;

  // Shared 3-second fallback & error handling (AC-02.4, BR-29, FR-37, VE-21)
  const { imageStatus, showPlaceholder, handleImageLoad, handleImageError } = useImageFallback(
    imageUrl,
    3000,
  );

  // Preload next card's image (AC-02.4)
  useEffect(() => {
    const nextUrl = nextPlace?.photoUrl;
    if (nextUrl && typeof window !== 'undefined' && typeof window.Image === 'function') {
      const preloader = new window.Image();
      preloader.src = nextUrl;
    }
  }, [nextPlace?.photoUrl]);

  const distance = place.distanceKm;

  const handleOpenDetails = () => {
    setIsDetailsOpen(true);
    onViewDetailsChange?.(true);
  };

  const handleCloseDetails = () => {
    setIsDetailsOpen(false);
    onViewDetailsChange?.(false);
  };

  return (
    <article
      data-testid="place-card"
      data-place-id={place.placeId}
      className={`mx-auto flex w-full max-w-md flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-md ${className}`}
    >
      {/* Screen-reader polite announcement when card advances (FR-38, NFR-11) */}
      <div aria-live={announceProgress ? 'polite' : undefined} className="sr-only">
        {`Card ${currentIndex + 1} of ${totalCards}: ${place.name}`}
      </div>

      {/* Top Banner / Image Section */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-stone-100">
        {showPlaceholder ? (
          <div
            role="img"
            aria-label={`Photo not available for ${place.name}`}
            data-testid="place-image-placeholder"
            className="flex size-full flex-col items-center justify-center bg-stone-100 p-6 text-center text-stone-500"
          >
            <img
              src="data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2378716c' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect width='18' height='18' x='3' y='3' rx='2' ry='2'/%3E%3Ccircle cx='9' cy='9' r='2'/%3E%3Cpath d='m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'/%3E%3C/svg%3E"
              alt=""
              aria-hidden="true"
              className="size-14 opacity-50"
            />
            <span aria-hidden="true" className="mt-2 text-xs font-semibold text-stone-500">
              Photo not available
            </span>
          </div>
        ) : (
          <>
            <img
              src={imageUrl}
              alt={place.name}
              data-testid="place-image"
              onLoad={handleImageLoad}
              onError={handleImageError}
              className="size-full object-cover transition-opacity duration-300"
            />
            {imageStatus === 'loading' && (
              <div
                data-testid="place-image-loading"
                className="absolute inset-0 flex items-center justify-center bg-stone-100/70 animate-pulse text-stone-400"
              >
                <span className="sr-only">Loading photo...</span>
              </div>
            )}
          </>
        )}

        {/* Visible Progress Badge (FR-38, NFR-11 - announced exactly once via sr-only polite live region above) */}
        <div className="absolute top-3 left-3">
          <span
            data-testid="place-progress"
            className="inline-flex items-center rounded-full border border-line/60 bg-surface/90 px-3 py-1 text-xs font-bold text-ink shadow-xs backdrop-blur-sm"
          >
            Card {currentIndex + 1} of {totalCards}
          </span>
        </div>
      </div>

      {/* Card Content */}
      <div className="flex flex-1 flex-col gap-4 p-5 sm:p-6">
        {/* Name & Address */}
        <div>
          <h2
            data-testid="place-name"
            className="text-xl font-extrabold tracking-tight text-ink sm:text-2xl"
          >
            {place.name}
          </h2>
          <p data-testid="place-address" className="mt-1 text-sm text-muted break-words">
            {place.address}
          </p>
        </div>

        {/* Key Metrics: Distance, Price, Rating */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Estimated Distance */}
          <div
            data-testid="place-distance"
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800"
          >
            <span className="text-muted font-normal">Estimated distance:</span>
            <span>{formatDistance(distance)}</span>
          </div>

          {/* Price Level (or "Not available") */}
          <div
            data-testid="place-price"
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800"
          >
            <span className="text-muted font-normal">Price:</span>
            <span>{formatPriceLevel(place.priceLevel)}</span>
          </div>

          {/* Rating (or "Not available") */}
          <div
            data-testid="place-rating"
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800"
          >
            <span className="text-muted font-normal">Rating:</span>
            <span>{formatRating(place.rating)}</span>
          </div>
        </div>

        {/* Menu Preview */}
        <div className="rounded-2xl border border-line bg-brand-50/50 p-3.5">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">Menu preview</p>
          <p
            data-testid="place-menu-preview"
            className="mt-1 text-sm text-ink leading-relaxed line-clamp-3 break-words"
          >
            {place.menuPreview || 'Not available'}
          </p>
        </div>

        {/* Action Controls: View Details trigger and optional card actions */}
        <div className="mt-auto flex flex-col gap-3 pt-2">
          <button
            type="button"
            ref={triggerRef}
            onClick={handleOpenDetails}
            data-testid="view-details-button"
            className="w-full min-h-12 rounded-xl border border-line bg-surface px-4 py-3 text-sm font-bold text-ink shadow-xs transition-colors hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"
          >
            View Details
          </button>

          {actions && <div className="w-full">{actions}</div>}
        </div>
      </div>

      {/* View Details Sheet/Modal with safely shared imageStatus (AC-02.3, BR-29, FR-37) */}
      <PlaceDetailsDialog
        place={place}
        isOpen={isDetailsOpen}
        onClose={handleCloseDetails}
        triggerRef={triggerRef}
        imageStatus={imageStatus}
        onImageLoad={handleImageLoad}
        onImageError={handleImageError}
      />
    </article>
  );
}
