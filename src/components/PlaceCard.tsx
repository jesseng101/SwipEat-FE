import { useEffect, useRef, useState } from 'react';

import type { PriceLevel } from '../api/types';
import { formatDistance, formatPriceLevel, formatRating } from '../lib/place-format';
import { PlaceDetailsDialog } from './PlaceDetailsDialog';

export interface PlaceCardData {
  placeId: string;
  rank?: number | null;
  name: string;
  photoUrl?: string | null;
  image?: string | null;
  menuPreview?: string | null;
  address: string;
  priceLevel?: PriceLevel | null;
  rating?: number | null;
  distanceKm?: number | null;
  estimatedDistance?: number | null;
  menuUrl?: string | null;
  cuisineTags?: string[];
  dietarySupportTags?: string[];
  allergenAccommodationTags?: string[];
  metadataSource?: string | null;
}

export interface PlaceCardProps {
  place?: PlaceCardData;
  places?: PlaceCardData[];
  currentIndex?: number;
  totalCards?: number;
  nextPlace?: PlaceCardData | null;
  actions?: React.ReactNode;
  className?: string;
  onViewDetailsChange?: (isOpen: boolean) => void;
}

export function PlaceCard({
  place,
  places,
  currentIndex = 0,
  totalCards,
  nextPlace,
  actions,
  className = '',
  onViewDetailsChange,
}: PlaceCardProps) {
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activeIndex = currentIndex;
  const activePlace = place ?? places?.[activeIndex];
  const total = totalCards ?? places?.length ?? 1;
  const upcomingPlace =
    nextPlace ?? (places && activeIndex + 1 < places.length ? places[activeIndex + 1] : null);

  const imageUrl = activePlace?.photoUrl || activePlace?.image;

  // Track image status per URL without synchronous setState inside effects
  const [urlState, setUrlState] = useState<{
    url: string | null | undefined;
    status: 'loading' | 'loaded' | 'error' | 'timeout';
  }>(() => ({
    url: imageUrl,
    status: imageUrl ? 'loading' : 'error',
  }));

  const imageStatus: 'loading' | 'loaded' | 'error' | 'timeout' = !imageUrl
    ? 'error'
    : urlState.url === imageUrl
      ? urlState.status
      : 'loading';

  // 3-second fallback & timeout handling (AC-02.4)
  useEffect(() => {
    if (!imageUrl) return;

    const timer = setTimeout(() => {
      setUrlState((prev) =>
        prev.url === imageUrl && prev.status === 'loading'
          ? { url: imageUrl, status: 'timeout' }
          : prev,
      );
    }, 3000);

    return () => {
      clearTimeout(timer);
    };
  }, [imageUrl]);

  // Preload next card's image (AC-02.4)
  useEffect(() => {
    const nextUrl = upcomingPlace?.photoUrl || upcomingPlace?.image;
    if (nextUrl && typeof window !== 'undefined' && typeof window.Image === 'function') {
      const preloader = new window.Image();
      preloader.src = nextUrl;
    }
  }, [upcomingPlace?.photoUrl, upcomingPlace?.image]);

  if (!activePlace) {
    return null;
  }

  const distance = activePlace.distanceKm ?? activePlace.estimatedDistance;
  const showPlaceholder = imageStatus === 'error' || imageStatus === 'timeout' || !imageUrl;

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
      data-place-id={activePlace.placeId}
      className={`mx-auto flex w-full max-w-md flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-md ${className}`}
    >
      {/* Top Banner / Image Section */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-stone-100">
        {showPlaceholder ? (
          <div
            data-testid="place-image-placeholder"
            className="flex size-full flex-col items-center justify-center bg-stone-100 p-6 text-center text-stone-500"
          >
            <img
              src="data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2378716c' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect width='18' height='18' x='3' y='3' rx='2' ry='2'/%3E%3Ccircle cx='9' cy='9' r='2'/%3E%3Cpath d='m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'/%3E%3C/svg%3E"
              alt={`Photo not available for ${activePlace.name}`}
              className="size-14 opacity-50"
            />
            <span className="mt-2 text-xs font-semibold text-stone-500">Photo not available</span>
          </div>
        ) : (
          <>
            <img
              src={imageUrl}
              alt={activePlace.name}
              data-testid="place-image"
              onLoad={() => setUrlState({ url: imageUrl, status: 'loaded' })}
              onError={() => setUrlState({ url: imageUrl, status: 'error' })}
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

        {/* Progress Badge: "Card i of N" (N from deck, 1-20) */}
        <div className="absolute top-3 left-3">
          <span
            data-testid="place-progress"
            aria-label={`Card ${activeIndex + 1} of ${total}`}
            className="inline-flex items-center rounded-full border border-line/60 bg-surface/90 px-3 py-1 text-xs font-bold text-ink shadow-xs backdrop-blur-sm"
          >
            Card {activeIndex + 1} of {total}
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
            {activePlace.name}
          </h2>
          <p data-testid="place-address" className="mt-1 text-sm text-muted break-words">
            {activePlace.address}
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
            <span>{formatPriceLevel(activePlace.priceLevel)}</span>
          </div>

          {/* Rating (or "Not available") */}
          <div
            data-testid="place-rating"
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800"
          >
            <span className="text-muted font-normal">Rating:</span>
            <span>{formatRating(activePlace.rating)}</span>
          </div>
        </div>

        {/* Menu Preview */}
        <div className="rounded-2xl border border-line bg-brand-50/50 p-3.5">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">Menu preview</p>
          <p
            data-testid="place-menu-preview"
            className="mt-1 text-sm text-ink leading-relaxed line-clamp-3 break-words"
          >
            {activePlace.menuPreview || 'Not available'}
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

      {/* View Details Sheet/Modal */}
      <PlaceDetailsDialog
        place={activePlace}
        isOpen={isDetailsOpen}
        onClose={handleCloseDetails}
        triggerRef={triggerRef}
      />
    </article>
  );
}
