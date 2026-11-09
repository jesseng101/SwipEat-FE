import { useEffect, useRef, useState } from 'react';

import type { ParticipantVoteStatusDto } from '../api/types';

export interface VoteStatusPanelProps {
  roster: ParticipantVoteStatusDto[];
  myParticipantId?: string;
  variant?: 'inline' | 'drawer';
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  title?: string;
}

export function VoteStatusPanel({
  roster,
  myParticipantId,
  variant = 'inline',
  isOpen: controlledIsOpen,
  onOpenChange,
  className = '',
  title = 'Group voting status',
}: VoteStatusPanelProps) {
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const isDrawerOpen = controlledIsOpen !== undefined ? controlledIsOpen : internalIsOpen;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const submittedCount = roster.filter((p) => p.status === 'SUBMITTED').length;
  const totalCount = roster.length;

  const setOpen = (open: boolean) => {
    if (controlledIsOpen === undefined) {
      setInternalIsOpen(open);
    }
    onOpenChange?.(open);
  };

  useEffect(() => {
    if (variant === 'drawer' && isDrawerOpen) {
      closeButtonRef.current?.focus();
    }
  }, [variant, isDrawerOpen]);

  const rosterList = (
    <ul
      data-testid="vote-status-roster"
      aria-label="Participant voting statuses"
      className="divide-y divide-line"
    >
      {roster.map((p) => {
        const isYou = Boolean(myParticipantId && p.participantId === myParticipantId);
        const isSubmitted = p.status === 'SUBMITTED';

        return (
          <li
            key={p.participantId}
            data-testid={`roster-item-${p.participantId}`}
            className="flex items-center justify-between gap-3 py-3"
          >
            {/* Participant Name & Badges */}
            <div className="flex min-w-0 items-center gap-2">
              <span className="font-semibold text-ink break-words truncate">{p.displayName}</span>
              {p.isHost && (
                <span
                  data-testid={`badge-host-${p.participantId}`}
                  className="rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-bold text-brand-800 shrink-0"
                >
                  Host
                </span>
              )}
              {isYou && (
                <span
                  data-testid={`badge-you-${p.participantId}`}
                  className="text-xs text-muted font-medium shrink-0"
                >
                  (You)
                </span>
              )}
            </div>

            {/* Status (Text + Icon, not color alone, no likes/progress) */}
            <div className="shrink-0">
              {isSubmitted ? (
                <span
                  data-testid={`status-${p.participantId}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-ok-600/30 bg-green-50 px-2.5 py-1 text-xs font-bold text-ok-600"
                >
                  <span aria-hidden="true">✓</span>
                  <span>Submitted</span>
                </span>
              ) : (
                <span
                  data-testid={`status-${p.participantId}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-700"
                >
                  <span aria-hidden="true">⏳</span>
                  <span>Pending</span>
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );

  // If inline variant
  if (variant === 'inline') {
    return (
      <section
        data-testid="vote-status-panel"
        aria-labelledby="vote-status-panel-title"
        className={`rounded-2xl border border-line bg-surface p-4 text-ink shadow-xs ${className}`}
      >
        <div className="flex items-center justify-between border-b border-line pb-3">
          <h3 id="vote-status-panel-title" className="text-sm font-extrabold text-ink">
            {title}
          </h3>
          <span data-testid="vote-status-summary" className="text-xs font-bold text-brand-800">
            {submittedCount} of {totalCount} submitted
          </span>
        </div>
        <div className="mt-2">{rosterList}</div>
      </section>
    );
  }

  // Drawer / Floating Trigger variant (WF-06)
  return (
    <div className={`relative ${className}`}>
      {/* Trigger Button reachable from Swipe/Review screens */}
      <button
        type="button"
        ref={triggerRef}
        onClick={() => setOpen(!isDrawerOpen)}
        data-testid="vote-status-drawer-trigger"
        aria-expanded={isDrawerOpen}
        aria-controls="group-vote-status-drawer"
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-2 text-sm font-bold text-ink shadow-xs hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-800"
      >
        <span>Group Votes</span>
        <span
          data-testid="vote-status-trigger-badge"
          className="rounded-full bg-brand-100 px-2 py-0.5 text-xs font-bold text-brand-800"
        >
          {submittedCount}/{totalCount}
        </span>
      </button>

      {/* Slide-out / Bottom Drawer Modal */}
      {isDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="drawer-title"
          id="group-vote-status-drawer"
          data-testid="vote-status-drawer"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              triggerRef.current?.focus();
            }
          }}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setOpen(false);
              triggerRef.current?.focus();
            }
          }}
        >
          <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-5 text-ink shadow-2xl animate-in fade-in-0 zoom-in-95">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h3 id="drawer-title" className="text-base font-extrabold">
                  {title}
                </h3>
                <p data-testid="drawer-summary" className="text-xs text-muted">
                  {submittedCount} of {totalCount} participants have submitted
                </p>
              </div>
              <button
                type="button"
                ref={closeButtonRef}
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                data-testid="vote-status-drawer-close"
                aria-label="Close group votes"
                className="flex size-8 items-center justify-center rounded-full text-muted hover:bg-brand-100 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-800"
              >
                ✕
              </button>
            </div>

            <div className="mt-3 max-h-80 overflow-y-auto">{rosterList}</div>
          </div>
        </div>
      )}
    </div>
  );
}
