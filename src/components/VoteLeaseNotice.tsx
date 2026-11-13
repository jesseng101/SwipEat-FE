interface VoteLeaseNoticeProps {
  onTakeOver: () => void;
}

/** Shown in a tab that is read-only because voting is being edited in another tab. */
export function VoteLeaseNotice({ onTakeOver }: VoteLeaseNoticeProps) {
  return (
    <div
      role="alert"
      data-testid="vote-lease-notice"
      className="space-y-3 rounded-xl border border-line p-4"
    >
      <p>This round is open in another tab, so editing is paused here.</p>
      <button
        type="button"
        onClick={onTakeOver}
        className="min-h-12 rounded-xl border border-line px-4"
      >
        Take over here
      </button>
      <p className="text-sm text-muted">
        The other tab becomes read-only and this one continues from your latest saved choices.
      </p>
    </div>
  );
}
