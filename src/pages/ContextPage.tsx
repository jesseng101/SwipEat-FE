import { useContextStore } from '../stores/context';

/** Automatic Epic 2 handoff route; evaluation/swipe controls belong to Epic 3. */
export function ContextPage() {
  const state = useContextStore((s) => s.state);
  const deck = state?.deck;
  // Defense in depth: a room Host does not automatically have deck membership.
  if (
    !state?.me.inRound ||
    (state.round?.phase !== 'DECK_READY' && state.round?.phase !== 'VOTING') ||
    !deck
  )
    return null;
  return (
    <section
      aria-labelledby="deck-ready-title"
      className="flex min-w-0 flex-1 flex-col gap-6"
      data-testid="deck-ready-page"
    >
      <div className="my-auto space-y-4 py-10 text-center" role="status">
        <span
          aria-hidden="true"
          className="mx-auto flex size-20 items-center justify-center rounded-full bg-green-100 text-4xl text-ok-600"
        >
          ✓
        </span>
        <h1 id="deck-ready-title" className="text-3xl font-extrabold tracking-tight">
          Master Deck is ready
        </h1>
        <p className="text-xl font-bold text-brand-800">
          {deck.size} eligible {deck.size === 1 ? 'place' : 'places'}
        </p>
        <p className="text-sm text-muted">
          Every participant in this round receives the same deck, in the same order.
        </p>
      </div>
      {deck.places.some((place) => place.metadataSource === 'TEAM_SEED') && (
        <aside
          aria-label="Demo data notice"
          className="space-y-2 rounded-2xl border border-line bg-brand-50 p-4 text-sm"
        >
          <h2 className="font-bold">Demo data</h2>
          <p>
            Dietary and allergy information in this deck is fictional and is for development, demos
            and testing only. Do not use it to make real dining decisions.
          </p>
        </aside>
      )}
      <div className="space-y-2 rounded-2xl border border-line bg-brand-50 p-4">
        <h2 className="font-bold">Ready for evaluation</h2>
        <p className="text-sm text-muted">
          Your shared deck is saved. Your personal criteria remain private.
        </p>
      </div>
      <details className="rounded-2xl border border-line p-4">
        <summary className="min-h-8 cursor-pointer font-semibold focus-visible:outline-2 focus-visible:outline-brand-800">
          View eligible places
        </summary>
        <ol aria-label="Eligible places in deck order" className="mt-3 divide-y divide-line">
          {deck.places.map((place) => (
            <li key={place.placeId} data-place-id={place.placeId} className="py-3 break-words">
              {place.rank}. {place.name}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
