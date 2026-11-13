import { useRef, useState } from 'react';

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
  onChoose: (decision: BallotDecision) => void;
  onUndo: () => void;
}

/**
 * T09 evaluation controls around the Place Card: Like / Pass / Undo buttons (always available,
 * NFR-01), a horizontal swipe gesture and Left/Right arrow keys. Every input calls the same
 * `onChoose`, and a card is consumed once: the store only accepts the choice for the current
 * card, and a gesture or key that fires while one is already in flight is ignored (FR-08, VE-05).
 */
export function SwipeDeck({
  place,
  index,
  total,
  nextPlace,
  disabled = false,
  canUndo,
  onChoose,
  onUndo,
}: SwipeDeckProps) {
  const [dragX, setDragX] = useState(0);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const startX = useRef<number | null>(null);
  const pointerId = useRef<number | null>(null);
  const locked = disabled || detailsOpen;

  const choose = (decision: BallotDecision) => {
    if (locked) return;
    startX.current = null;
    setDragX(0);
    onChoose(decision);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (locked || startX.current !== null) return;
    // Buttons inside the card (View Details) keep their own click behaviour.
    if ((e.target as HTMLElement).closest('button, a')) return;
    startX.current = e.clientX;
    pointerId.current = e.pointerId;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (startX.current === null || e.pointerId !== pointerId.current) return;
    setDragX(e.clientX - startX.current);
  };
  const finish = (e: React.PointerEvent) => {
    if (startX.current === null || e.pointerId !== pointerId.current) return;
    const dx = e.clientX - startX.current;
    startX.current = null;
    pointerId.current = null;
    setDragX(0);
    if (dx >= SWIPE_THRESHOLD_PX) choose('LIKE');
    else if (dx <= -SWIPE_THRESHOLD_PX) choose('PASS');
  };
  const cancel = () => {
    startX.current = null;
    pointerId.current = null;
    setDragX(0);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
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
      role="group"
      aria-label="Evaluate this place. Use the buttons, swipe, or the left and right arrow keys."
      data-testid="swipe-deck"
      onKeyDown={onKeyDown}
      className="space-y-4"
    >
      <div
        data-testid="swipe-surface"
        data-hint={hint ?? undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={cancel}
        style={{
          touchAction: 'pan-y',
          transform: dragX ? `translateX(${dragX}px) rotate(${dragX / 25}deg)` : undefined,
        }}
        className="relative select-none"
      >
        <PlaceCard
          place={place}
          currentIndex={index}
          totalCards={total}
          nextPlace={nextPlace}
          onViewDetailsChange={setDetailsOpen}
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
          disabled={locked}
          onClick={() => choose('PASS')}
          className="min-h-12 flex-1 rounded-xl border border-line px-4 font-bold text-ink disabled:opacity-50"
        >
          Pass
        </button>
        <button
          type="button"
          data-testid="swipe-undo"
          disabled={locked || !canUndo}
          onClick={onUndo}
          className="min-h-12 rounded-xl border border-line px-4 font-semibold text-muted disabled:opacity-50"
        >
          Undo
        </button>
        <button
          type="button"
          data-testid="swipe-like"
          disabled={locked}
          onClick={() => choose('LIKE')}
          className="min-h-12 flex-1 rounded-xl bg-brand-800 px-4 font-bold text-white disabled:opacity-50"
        >
          Like
        </button>
      </div>
    </div>
  );
}
