import { getErrorMessage } from '../lib/errors';

/** Phase-level feedback only: the contract does not publish per-step progress. */
export function GenerationFeedback({
  kind,
  code,
}: {
  kind: 'generating' | 'no-match' | 'failed';
  /** For kind="failed": GENERATION_FAILED (default) or CATALOG_UNAVAILABLE (empty place catalog). */
  code?: string | null;
}) {
  if (kind === 'generating')
    return (
      <div className="space-y-4">
        <div className="space-y-5 rounded-2xl border border-line bg-brand-50 p-5">
          <p role="status" className="flex items-center gap-3 font-bold">
            <span
              aria-hidden="true"
              className="size-7 shrink-0 animate-spin rounded-full border-4 border-brand-200 border-t-brand-600 motion-reduce:animate-none"
            />
            Preparing your shared deck…
          </p>
          <p className="text-sm text-muted">
            We are finding places for the submitted participants in this round.
          </p>
          <ul aria-label="How the deck is prepared" className="space-y-3 text-sm">
            <li>Apply radius, dietary and allergy constraints.</li>
            <li>Rank eligible places for the group.</li>
            <li>Save one shared deck in the same order for everyone in this round.</li>
          </ul>
        </div>
        <p className="rounded-xl border border-line bg-field p-4 text-sm">
          Criteria are locked while the deck is generated. This page updates automatically when the
          result is ready.
        </p>
      </div>
    );

  if (kind === 'failed')
    return (
      <div role="alert" className="space-y-2 rounded-2xl border border-line bg-field p-5">
        <h2 className="font-bold">
          {code === 'CATALOG_UNAVAILABLE'
            ? 'Place data is not available'
            : 'Could not generate the deck'}
        </h2>
        <p className="text-sm">{getErrorMessage(code ?? 'GENERATION_FAILED')}</p>
        <p className="text-sm text-muted">
          {code === 'CATALOG_UNAVAILABLE'
            ? 'This is not a problem with your criteria. No deck was published and your criteria have been kept. The host can retry once place data is available.'
            : 'No partial deck was published. Submitted criteria have been kept. The host can retry when the group is ready.'}
        </p>
      </div>
    );

  return (
    <div className="space-y-3 text-center" role="status">
      <span
        aria-hidden="true"
        className="mx-auto flex size-16 items-center justify-center rounded-full border-2 border-brand-300 bg-warn-50 text-3xl font-bold text-warn-700"
      >
        !
      </span>
      <h2 className="text-xl font-bold">No place fits the group’s constraints</h2>
      <p className="text-sm text-muted">Mandatory constraints were not relaxed.</p>
      <p className="text-sm text-muted">
        Review your own criteria. After changes are saved and submitted, the host can try again when
        the group is ready.
      </p>
    </div>
  );
}
