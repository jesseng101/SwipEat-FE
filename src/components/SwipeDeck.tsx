import { useEffect, useRef, useState } from 'react';

import type { BallotDecision } from '../api/types';
import { PlaceCard, type PlaceCardData } from './PlaceCard';

/** Horizontal distance (px) after which a release counts as a swipe. */
export const SWIPE_THRESHOLD_PX = 80;

export interface SwipeDeckProps {
  place: PlaceCardData;
  index: number;
  total: number;
  nextPlace?: PlaceCardData | null;
  /** True while syncing/reconnecting: controls stay visible but cannot be used. */
  disabled?: boolean;
  /** Single-step Undo is available (BR-27, FR-36). */
  canUndo: boolean;
  announceProgress?: boolean;
  onChoose: (decision: BallotDecision) => boolean | void;
  onUndo: () => boolean | void;
}

/**
 * T09 evaluation controls around the Place Card: Like / Pass / Undo buttons (always available,
 * NFR-01), a horizontal swipe gesture and Left/Right arrow keys. Every input calls the same
 * `onChoose`, and a card is consumed once: the store only accepts the choice for the current
 * card, and a gesture or key that fires while one is already in flight is ignored (FR-08, VE-05).
 */
/** Minimum time between two accepted decisions on the deck. */
const CHOICE_COOLDOWN_MS = 300;

export function SwipeDeck({
  place,
  index,
  total,
  nextPlace,
  disabled = false,
  canUndo,
  announceProgress = true,
  onChoose,
  onUndo,
}: SwipeDeckProps) {
  const [drag, setDrag] = useState({ placeId: place.placeId, x: 0 });
  const [details, setDetails] = useState({ placeId: place.placeId, open: false });
  const root = useRef<HTMLDivElement>(null);
  const consumed = useRef(false);
  // One gesture is one decision (AC-03.4, FR-08, VE-05): a click that follows an accepted choice
  // within this window is the tail of the same double click, not a vote on the next card.
  const lastAccepted = useRef(Number.NEGATIVE_INFINITY);
  const tooSoon = () => Date.now() - lastAccepted.current < CHOICE_COOLDOWN_MS;
  const gesture = useRef<{
    pointerId: number;
    placeId: string;
    index: number;
    x: number;
    y: number;
  } | null>(null);
  const dragX = drag.placeId === place.placeId ? drag.x : 0;
  const detailsOpen = details.placeId === place.placeId && details.open;
  const locked = disabled || detailsOpen;
  useEffect(() => {
    consumed.current = false;
    gesture.current = null;
  }, [place.placeId, index]);
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);

  const cancel = () => {
    gesture.current = null;
    setDrag({ placeId: place.placeId, x: 0 });
  };

  const choose = (decision: BallotDecision) => {
    if (locked || consumed.current || tooSoon()) return;
    consumed.current = true;
    cancel();
    if (onChoose(decision) === false) consumed.current = false;
    else lastAccepted.current = Date.now();
  };
  const undo = () => {
    if (locked || consumed.current || !canUndo || tooSoon()) return;
    consumed.current = true;
    cancel();
    if (onUndo() === false) consumed.current = false;
    else lastAccepted.current = Date.now();
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (locked || consumed.current || gesture.current || e.button > 0) return;
    // Buttons inside the card (View Details) keep their own click behaviour.
    if ((e.target as HTMLElement).closest('button, a')) return;
    gesture.current = {
      pointerId: e.pointerId,
      placeId: place.placeId,
      index,
      x: e.clientX,
      y: e.clientY,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const start = gesture.current;
    if (!start || e.pointerId !== start.pointerId || locked) return;
    setDrag({ placeId: place.placeId, x: e.clientX - start.x });
  };
  const finish = (e: React.PointerEvent) => {
    const start = gesture.current;
    if (!start || e.pointerId !== start.pointerId) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    cancel();
    if (start.placeId !== place.placeId || start.index !== index || Math.abs(dy) >= Math.abs(dx))
      return;
    if (dx >= SWIPE_THRESHOLD_PX) choose('LIKE');
    else if (dx <= -SWIPE_THRESHOLD_PX) choose('PASS');
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (
      (e.target as HTMLElement).closest(
        'dialog, [role="dialog"], input, textarea, select, a, [contenteditable="true"]',
      )
    )
      return;
    const button = (e.target as HTMLElement).closest('button');
    if (button && !button.hasAttribute('data-swipe-action')) return;
    if (e.repeat && ['ArrowRight', 'ArrowLeft', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      choose('LIKE');
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      choose('PASS');
    }
  };

  const hint = dragX >= SWIPE_THRESHOLD_PX ? 'LIKE' : dragX <= -SWIPE_THRESHOLD_PX ? 'PASS' : null;

  return (
    <div
      ref={root}
      tabIndex={0}
      role="group"
      aria-label={`Card ${index + 1} of ${total}: ${place.name}. Use the buttons, swipe, or the left and right arrow keys.`}
      data-testid="swipe-deck"
      onKeyDown={onKeyDown}
      className="space-y-4 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-800"
    >
      <div
        data-testid="swipe-surface"
        data-hint={hint ?? undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onDragStart={(e) => e.preventDefault()}
        style={{
          touchAction: 'pan-y',
          transform: dragX ? `translateX(${dragX}px) rotate(${dragX / 25}deg)` : undefined,
        }}
        className="relative select-none"
      >
        <PlaceCard
          announceProgress={announceProgress}
          key={place.placeId}
          place={place}
          currentIndex={index}
          totalCards={total}
          nextPlace={nextPlace}
          onViewDetailsChange={(open) => setDetails({ placeId: place.placeId, open })}
        />
        {hint && (
          <span
            aria-hidden="true"
            className={`absolute top-4 rounded-lg border-2 px-3 py-1 text-lg font-extrabold ${
              hint === 'LIKE'
                ? 'left-4 border-ok-600 text-ok-600'
                : 'right-4 border-warn-700 text-warn-700'
            }`}
          >
            {hint === 'LIKE' ? 'Like' : 'Pass'}
          </span>
        )}
      </div>

      <div className="mx-auto flex w-full max-w-md items-center justify-between gap-3">
        <button
          type="button"
          data-testid="swipe-pass"
          data-swipe-action
          disabled={locked}
          onClick={() => choose('PASS')}
          className="min-h-12 flex-1 rounded-xl border border-line px-4 font-bold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Pass
        </button>
        <button
          type="button"
          data-testid="swipe-undo"
          data-swipe-action
          disabled={locked || !canUndo}
          onClick={undo}
          className="min-h-12 rounded-xl border border-line px-4 font-semibold text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Undo
        </button>
        <button
          type="button"
          data-testid="swipe-like"
          data-swipe-action
          disabled={locked}
          onClick={() => choose('LIKE')}
          className="min-h-12 flex-1 rounded-xl bg-brand-800 px-4 font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Like
        </button>
      </div>
    </div>
  );
}
