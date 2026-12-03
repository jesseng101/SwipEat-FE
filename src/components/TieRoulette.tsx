import { useEffect, useRef, useState } from 'react';
import type { DeckPlaceDto } from '../api/types';
import { PlaceCard } from './PlaceCard';

interface Props {
  roomCode: string;
  resultId: string;
  tiedTopPlaceIds: string[];
  candidates: DeckPlaceDto[];
  winnerPlaceId: string;
  onReveal: () => void;
  onRecover?: () => void;
}

/** SVG sectors start at the top and run clockwise. Center the persisted winner at the pointer. */
export function rouletteRotation(count: number, winnerIndex: number) {
  return 5 * 360 + 360 - ((winnerIndex + 0.5) * 360) / count;
}
function valid({ tiedTopPlaceIds: ids, candidates, winnerPlaceId }: Props) {
  return (
    ids.length >= 2 &&
    ids.length <= 20 &&
    new Set(ids).size === ids.length &&
    ids.includes(winnerPlaceId) &&
    candidates.length === ids.length &&
    ids.every((id) => candidates.filter((place) => place.placeId === id).length === 1)
  );
}
export function TieRoulette(props: Props) {
  // Keying also isolates reveal state if the caller changes result without changing route.
  return valid(props) ? (
    <Wheel key={`${props.roomCode}:${props.resultId}`} {...props} />
  ) : (
    <section className="space-y-3">
      <p role="alert">Unable to load the tied places.</p>
      {props.onRecover && (
        <button
          type="button"
          className="min-h-12 rounded-xl border border-line px-4 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"
          onClick={props.onRecover}
        >
          Check round status
        </button>
      )}
    </section>
  );
}
function Wheel({
  roomCode,
  resultId,
  tiedTopPlaceIds: ids,
  candidates,
  winnerPlaceId,
  onReveal,
}: Props) {
  const [revealed, setRevealed] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const done = useRef(false);
  const initialized = useRef(false);
  const skipRequested = useRef(false);
  const winnerNotice = useRef<HTMLParagraphElement>(null);
  const callback = useRef(onReveal);
  useEffect(() => {
    callback.current = onReveal;
  });
  useEffect(() => {
    if (!revealed || !skipRequested.current) return;
    skipRequested.current = false;
    winnerNotice.current?.focus();
  }, [revealed]);
  const reveal = () => {
    if (done.current) return;
    done.current = true;
    setRevealed(true);
    callback.current();
  };
  const skip = () => {
    skipRequested.current = true;
    reveal();
  };
  useEffect(() => {
    const media =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    const key = `swipeat:roulette-seen:${roomCode}:${resultId}`;
    let seen = false;
    if (!initialized.current) {
      initialized.current = true;
      try {
        seen = sessionStorage.getItem(key) !== null;
        sessionStorage.setItem(key, '1');
      } catch {
        seen = true;
      }
    }
    if (seen || media?.matches) reveal();
    let frame = 0;
    let nextFrame = 0;
    if (!done.current)
      frame = requestAnimationFrame(() => {
        nextFrame = requestAnimationFrame(() => setSpinning(true));
      });
    const timer = setTimeout(reveal, 3200);
    const changed = () => {
      if (media?.matches) reveal();
    };
    media?.addEventListener('change', changed);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(nextFrame);
      media?.removeEventListener('change', changed);
    };
    // Reveal is guarded by the result's own mounted instance; callback ref is synced before the effect.
  }, [roomCode, resultId]);
  const winner = candidates.find((place) => place.placeId === winnerPlaceId)!;
  const rotation = rouletteRotation(ids.length, ids.indexOf(winnerPlaceId));
  const ordered = ids.map((id) => candidates.find((place) => place.placeId === id)!);
  return (
    <section aria-label="Tie roulette" className="min-w-0 space-y-4">
      {!revealed && (
        <>
          <div
            className="pointer-events-none relative mx-auto w-full max-w-80 pt-3"
            aria-hidden="true"
          >
            <span className="absolute top-0 left-1/2 z-10 -translate-x-1/2 text-2xl leading-none">
              ▼
            </span>
            <div className="overflow-hidden rounded-full">
              <svg
                viewBox="0 0 200 200"
                className="w-full"
                style={{
                  transform: `rotate(${spinning ? rotation : 0}deg)`,
                  transition: 'transform 3s cubic-bezier(.12,.7,.12,1)',
                }}
                onTransitionEnd={(event) => {
                  if (event.propertyName === 'transform') reveal();
                }}
              >
                {ordered.map((place, index) => {
                  const a = (index * 2 * Math.PI) / ids.length;
                  const b = ((index + 1) * 2 * Math.PI) / ids.length;
                  const mid = (a + b) / 2;
                  return (
                    <g key={place.placeId}>
                      <path
                        d={`M100 100 L${100 + 98 * Math.sin(a)} ${100 - 98 * Math.cos(a)} A98 98 0 0 1 ${100 + 98 * Math.sin(b)} ${100 - 98 * Math.cos(b)} Z`}
                        fill={index % 2 ? '#fbd18a' : '#dc8055'}
                        stroke="#fff"
                      />
                      <text
                        x={100 + 70 * Math.sin(mid)}
                        y={104 - 70 * Math.cos(mid)}
                        textAnchor="middle"
                        fontSize="10"
                        fill="#241b16"
                      >
                        {index + 1}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
          <p role="status">Revealing the group’s tied result…</p>
          <button
            type="button"
            className="min-h-12 rounded-xl border border-line px-4 font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"
            onClick={skip}
          >
            Skip animation
          </button>
          <ol className="list-inside list-decimal wrap-anywhere text-sm">
            {ordered.map((place) => (
              <li key={place.placeId}>{place.name}</li>
            ))}
          </ol>
        </>
      )}
      {revealed && (
        <>
          <p
            ref={winnerNotice}
            tabIndex={-1}
            role="status"
            aria-live="polite"
            className="wrap-anywhere focus:outline-none"
          >
            Winning venue: {winner.name}
          </p>
          <PlaceCard place={winner} currentIndex={0} totalCards={1} showProgress={false} />
        </>
      )}
    </section>
  );
}
