import { useId, useLayoutEffect, useRef } from 'react';
import type { BallotDecision, VotingEntryDto } from '../api/types';
import { isCompleteBallot } from '../lib/voting-ballot';

interface Props {
  entry: VotingEntryDto;
  choices: Record<string, BallotDecision>;
  superLikePlaceId: string | null;
  disabled: boolean;
  showSubmit?: boolean;
  onToggle: (placeId: string) => boolean;
  onSuperLike: (placeId: string | null) => boolean;
  onSubmit: () => void;
}
const actionClass =
  'min-h-12 rounded-xl border border-line px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:opacity-50';

/** Own ballot only. Group/order comes from the immutable deck, never object insertion order. */
export function BallotReview({
  entry,
  choices,
  superLikePlaceId,
  disabled,
  showSubmit = true,
  onToggle,
  onSuperLike,
  onSubmit,
}: Props) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const focus = useRef<{ placeId: string; action: string } | null>(null);
  const liked = entry.places.filter((p) => choices[p.placeId] === 'LIKE');
  const passed = entry.places.filter((p) => choices[p.placeId] === 'PASS');
  const missing = entry.places.filter(
    (p) => choices[p.placeId] !== 'LIKE' && choices[p.placeId] !== 'PASS',
  );
  const complete = isCompleteBallot(entry, choices, superLikePlaceId);
  const superLike = liked.find((p) => p.placeId === superLikePlaceId);
  useLayoutEffect(() => {
    const next = focus.current;
    focus.current = null;
    if (!next || disabled) return;
    const button = Array.from(
      root.current?.querySelectorAll<HTMLButtonElement>('button[data-review-action]') ?? [],
    ).find((b) => b.dataset.placeId === next.placeId && b.dataset.reviewAction === next.action);
    button?.focus();
  }, [choices, superLikePlaceId, disabled]);
  return (
    <div ref={root} className="space-y-5" data-testid="ballot-review">
      <p className="text-sm text-muted">
        {entry.places.length} places evaluated. Review your private choices before submitting.
      </p>
      {!complete && (
        <p role="alert" className="rounded-xl border border-line p-3 text-sm">
          Some choices are missing or invalid. Refresh this page before submitting.
        </p>
      )}
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {(['LIKE', 'PASS'] as const).map((decision) => {
          const places = decision === 'LIKE' ? liked : passed;
          const label = decision === 'LIKE' ? 'Liked' : 'Passed';
          return (
            <section
              key={decision}
              aria-labelledby={`${id}-${decision}`}
              className="min-w-0 rounded-2xl border border-line bg-surface p-3"
            >
              <h2
                id={`${id}-${decision}`}
                className="mb-3 rounded-xl bg-brand-50 p-3 text-lg font-bold"
              >
                {label} ({places.length})
              </h2>
              {places.length === 0 && (
                <p className="mb-3 text-sm text-muted">No {label.toLowerCase()} places.</p>
              )}
              <ul aria-label={`${label} places`} className="space-y-3">
                {places.map((place) => (
                  <li
                    key={place.placeId}
                    data-place-id={place.placeId}
                    className="min-w-0 space-y-3 rounded-xl border border-line p-3"
                  >
                    <h3 className="font-bold break-words">{place.name}</h3>
                    {place.address && (
                      <p className="text-sm text-muted break-words">{place.address}</p>
                    )}
                    <p className="text-sm text-muted">
                      {label}
                      {superLikePlaceId === place.placeId ? ' · Super Like' : ''}
                    </p>
                    <div className="flex flex-col gap-2">
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={`Like ${place.name}`}
                        aria-pressed={decision === 'LIKE'}
                        data-place-id={place.placeId}
                        data-review-action="toggle"
                        className={actionClass}
                        onClick={() => {
                          if (disabled) return;
                          focus.current = { placeId: place.placeId, action: 'toggle' };
                          if (!onToggle(place.placeId)) focus.current = null;
                        }}
                      >
                        Move to {decision === 'LIKE' ? 'Passed' : 'Liked'}
                      </button>
                      {decision === 'LIKE' && (
                        <button
                          type="button"
                          disabled={disabled}
                          aria-label={`Super Like ${place.name}`}
                          aria-pressed={superLikePlaceId === place.placeId}
                          data-place-id={place.placeId}
                          data-review-action="super"
                          className={actionClass}
                          onClick={() => {
                            if (disabled) return;
                            focus.current = { placeId: place.placeId, action: 'super' };
                            if (
                              !onSuperLike(
                                superLikePlaceId === place.placeId ? null : place.placeId,
                              )
                            )
                              focus.current = null;
                          }}
                        >
                          {superLikePlaceId === place.placeId
                            ? 'Remove Super Like'
                            : 'Choose Super Like'}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      {missing.length > 0 && (
        <section aria-label="Places needing a choice" className="rounded-xl border border-line p-3">
          <h2 className="font-bold">Needs a choice</h2>
          <ul>
            {missing.map((p) => (
              <li key={p.placeId}>{p.name}</li>
            ))}
          </ul>
        </section>
      )}
      <div className="space-y-2 rounded-2xl border border-line bg-brand-50 p-4">
        <p className="font-semibold">Super Like: {superLike?.name ?? 'None'}</p>
        <p className="text-sm text-muted">
          Super Like is optional. You can choose one Liked place or submit without one.
        </p>
        {liked.length === 0 && (
          <>
            <button
              type="button"
              disabled
              aria-describedby={`${id}-no-liked`}
              className={actionClass}
            >
              Choose a Super Like
            </button>
            <p id={`${id}-no-liked`} className="text-sm">
              Mark a place as Liked to choose a Super Like. An all-Passed ballot is valid.
            </p>
          </>
        )}
      </div>
      {showSubmit && (
        <button
          type="button"
          data-review-submit
          disabled={disabled || !complete}
          onClick={() => {
            if (!disabled && complete) onSubmit();
          }}
          className="min-h-12 w-full rounded-xl bg-brand-800 px-4 py-3 font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Submit Vote
        </button>
      )}
    </div>
  );
}
