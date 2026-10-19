import { useContextStore } from '../stores/context';

/** Deck route shell until T14 provides the full ready state and Epic 3 handoff. */
export function ContextPage() {
  const state = useContextStore((s) => s.state);
  if (!state) return null;
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">Master Deck</h1>
      <p className="text-sm text-muted">Your personal criteria remain private.</p>
      <p>{state.deck?.size} eligible places. Every round participant receives the same deck.</p>
      <ol>
        {state.deck?.places.map((place) => (
          <li key={place.placeId} className="py-2 break-words">
            {place.rank}. {place.name}
          </li>
        ))}
      </ol>
    </section>
  );
}
