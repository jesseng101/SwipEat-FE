import { Link } from 'react-router-dom';

import { useContextStore } from '../stores/context';

/** Status/deck route shells until T13–T14. Criteria entry points belong to T12. */
export function ContextPage({ screen }: { screen: 'status' | 'deck' }) {
  const scope = useContextStore((s) => s.scope);
  const state = useContextStore((s) => s.state);
  const conflict = useContextStore((s) => s.conflict);
  if (!state) return null;
  const phase = state.round?.phase;
  const title =
    screen === 'deck'
      ? 'Master Deck'
      : phase === 'NO_MATCH'
        ? 'No matching places'
        : phase === 'GENERATING'
          ? 'Preparing places'
          : 'Group completion';
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="text-sm text-muted">Your personal criteria remain private.</p>
      {conflict && (
        <p role="status">Updated in another tab. Your unsaved changes have been kept.</p>
      )}
      {screen === 'status' && (
        <>
          <p>
            {state.status?.submittedCount} of {state.status?.totalCount} participants submitted.
          </p>
          <ul aria-label="Round participants" className="divide-y divide-line">
            {state.status?.participants.map((p) => (
              <li key={p.participantId} className="py-3 break-words">
                {p.nickname}
                {p.participantId === state.me.participantId ? ' (you)' : ''}
                {p.role === 'HOST' ? ' · Host' : ''}
                {' · '}
                {p.criteriaStatus === 'DRAFT'
                  ? 'In Progress'
                  : p.criteriaStatus === 'SUBMITTED'
                    ? 'Submitted'
                    : 'Not Started'}
                {p.connectionStatus === 'GRACE_PERIOD' ? ' · Reconnecting…' : ''}
              </li>
            ))}
          </ul>
          {phase === 'NO_MATCH' && <p>Mandatory constraints were not relaxed.</p>}
          {scope && state.me.inRound && ['COLLECTING', 'NO_MATCH'].includes(phase ?? '') && (
            <Link
              to={`/room/${scope.roomCode}/criteria?edit=true`}
              className="inline-flex min-h-12 items-center justify-center rounded-xl border border-line px-4 font-semibold text-accent-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"
            >
              {phase === 'NO_MATCH' ? 'Review My Criteria' : 'Edit My Criteria'}
            </Link>
          )}
        </>
      )}
      {screen === 'deck' && (
        <>
          <p>{state.deck?.size} eligible places. Every round participant receives the same deck.</p>
          <ol>
            {state.deck?.places.map((place) => (
              <li key={place.placeId} className="py-2 break-words">
                {place.rank}. {place.name}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
