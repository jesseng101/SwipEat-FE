import { useEffect, useId, useRef } from 'react';

import type { PlaceCardData } from './PlaceCard';
import { formatDistance, formatPriceLevel, formatRating, formatTag } from '../lib/place-format';
import { useImageFallback, type ImageStatus } from '../lib/use-image-fallback';

export interface PlaceDetailsDialogProps {
  place: PlaceCardData;
  isOpen: boolean;
  onClose: () => void;
  triggerRef?: React.RefObject<HTMLElement | null>;
  imageStatus?: ImageStatus;
  onImageLoad?: () => void;
  onImageError?: () => void;
}

/**
 * View Details sheet/modal (WF-01, BR-04, BR-29, FR-05, FR-37, VE-21).
 * Mounts dialog body and image logic only while open to prevent fallback timers from running while closed.
 */
export function PlaceDetailsDialog(props: PlaceDetailsDialogProps) {
  if (!props.isOpen) return null;

  if (props.imageStatus !== undefined) {
    return (
      <PlaceDetailsDialogModal
        {...props}
        imageStatus={props.imageStatus}
        onImageLoad={props.onImageLoad}
        onImageError={props.onImageError}
      />
    );
  }

  return <StandalonePlaceDetailsDialogModal {...props} />;
}

function StandalonePlaceDetailsDialogModal(props: PlaceDetailsDialogProps) {
  const imageUrl = props.place.photoUrl;
  const { imageStatus, handleImageLoad, handleImageError } = useImageFallback(imageUrl, 3000);

  return (
    <PlaceDetailsDialogModal
      {...props}
      imageStatus={imageStatus}
      onImageLoad={handleImageLoad}
      onImageError={handleImageError}
    />
  );
}

interface PlaceDetailsDialogModalProps extends PlaceDetailsDialogProps {
  imageStatus: ImageStatus;
  onImageLoad?: () => void;
  onImageError?: () => void;
}

function PlaceDetailsDialogModal({
  place,
  onClose,
  triggerRef,
  imageStatus,
  onImageLoad,
  onImageError,
}: PlaceDetailsDialogModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  const distance = place.distanceKm;
  const imageUrl = place.photoUrl;
  const showPlaceholder = imageStatus === 'error' || imageStatus === 'timeout' || !imageUrl;

  useEffect(() => {
    const dialog = dialogRef.current;
    const trigger = triggerRef?.current ?? (document.activeElement as HTMLElement | null);

    if (dialog) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    }

    closeButtonRef.current?.focus();

    return () => {
      if (dialog) {
        if (typeof dialog.close === 'function') {
          dialog.close();
        } else {
          dialog.removeAttribute('open');
        }
      }
      if (trigger && typeof trigger.focus === 'function' && trigger.isConnected) {
        trigger.focus();
      }
    };
  }, [triggerRef]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      data-testid="place-details-modal"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          const rect = dialogRef.current.getBoundingClientRect();
          const hasBoundingBox = rect.width > 0 || rect.height > 0;
          const isOutside =
            e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom;
          if (!hasBoundingBox || isOutside) {
            onClose();
          }
        }
      }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-3xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/40"
    >
      <div data-testid="place-details-content" className="flex flex-col gap-5 p-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0">
            <h2
              id={titleId}
              data-testid="modal-place-name"
              className="text-xl font-extrabold tracking-tight"
            >
              {place.name}
            </h2>
            <p className="mt-1 text-sm text-muted break-words">{place.address}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-brand-100 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-800"
          >
            ✕
          </button>
        </div>

        {/* Photo snapshot with error & timeout fallback (BR-29, FR-37, VE-21) */}
        <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl bg-stone-100">
          {showPlaceholder ? (
            <div
              role="img"
              aria-label={`Photo not available for ${place.name}`}
              data-testid="modal-image-placeholder"
              className="flex size-full flex-col items-center justify-center p-4 text-center text-stone-500"
            >
              <img
                src="data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2378716c' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect width='18' height='18' x='3' y='3' rx='2' ry='2'/%3E%3Ccircle cx='9' cy='9' r='2'/%3E%3Cpath d='m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'/%3E%3C/svg%3E"
                alt=""
                aria-hidden="true"
                className="size-12 opacity-50"
              />
              <span aria-hidden="true" className="mt-2 text-xs font-semibold text-stone-500">
                Photo not available
              </span>
            </div>
          ) : (
            <img
              src={imageUrl}
              alt={place.name}
              data-testid="modal-place-image"
              onLoad={onImageLoad}
              onError={onImageError}
              className="size-full object-cover"
            />
          )}
        </div>

        {/* Key Metrics Grid */}
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <div
            data-testid="modal-place-distance"
            className="flex flex-col rounded-xl border border-line bg-field p-3"
          >
            <span className="text-xs font-semibold text-muted">Estimated distance</span>
            <span className="mt-1 font-bold text-ink">{formatDistance(distance)}</span>
          </div>

          <div
            data-testid="modal-place-price"
            className="flex flex-col rounded-xl border border-line bg-field p-3"
          >
            <span className="text-xs font-semibold text-muted">Price</span>
            <span className="mt-1 font-bold text-ink">{formatPriceLevel(place.priceLevel)}</span>
          </div>

          <div
            data-testid="modal-place-rating"
            className="col-span-2 flex flex-col rounded-xl border border-line bg-field p-3 sm:col-span-1"
          >
            <span className="text-xs font-semibold text-muted">Rating</span>
            <span className="mt-1 font-bold text-ink">{formatRating(place.rating)}</span>
          </div>
        </div>

        {/* Menu Preview */}
        <div
          data-testid="modal-place-menu-preview"
          className="rounded-2xl border border-line bg-brand-50/50 p-4"
        >
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Menu Preview</h3>
          <p className="mt-2 text-sm leading-relaxed text-ink break-words">
            {place.menuPreview || 'Not available'}
          </p>
          {place.menuUrl && (
            <div className="mt-3">
              <a
                href={place.menuUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="place-menu-url"
                className="inline-flex items-center text-sm font-semibold text-brand-800 underline hover:text-brand-700"
              >
                View online menu ↗
              </a>
            </div>
          )}
        </div>

        {/* Cuisines (only displayed if provided by deck/entry) */}
        {place.cuisineTags && place.cuisineTags.length > 0 && (
          <div data-testid="modal-place-cuisines" className="space-y-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Cuisine</h3>
            <div className="flex flex-wrap gap-1.5">
              {place.cuisineTags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-brand-100 px-3 py-1 text-xs font-semibold text-brand-800"
                >
                  {formatTag(tag)}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Dietary Support (only displayed if provided) */}
        {place.dietarySupportTags && place.dietarySupportTags.length > 0 && (
          <div data-testid="modal-place-dietary" className="space-y-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted">
              Dietary Support
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {place.dietarySupportTags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-green-100 px-3 py-1 text-xs font-semibold text-ok-600"
                >
                  {formatTag(tag)}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Allergen Accommodations (only displayed if provided) */}
        {place.allergenAccommodationTags && place.allergenAccommodationTags.length > 0 && (
          <div data-testid="modal-place-allergens" className="space-y-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted">
              Allergen Accommodations
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {place.allergenAccommodationTags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-accent-100 px-3 py-1 text-xs font-semibold text-accent-700"
                >
                  {formatTag(tag)}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="border-t border-line pt-4">
          <button
            type="button"
            ref={closeButtonRef}
            onClick={onClose}
            data-testid="close-details-button"
            className="w-full min-h-12 rounded-xl border border-line bg-brand-500 px-4 py-3 text-sm font-bold text-on-brand shadow-sm hover:bg-brand-400 focus-visible:outline-2 focus-visible:outline-brand-800"
          >
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}
