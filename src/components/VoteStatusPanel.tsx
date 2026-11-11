import { useEffect, useId, useRef, useState } from 'react';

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
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Dynamic IDs using useId() to prevent collisions
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const drawerId = `${baseId}-drawer`;

  const submittedCount = roster.filter((p) => p.status === 'SUBMITTED').length;
  const totalCount = roster.length;

  const setOpen = (open: boolean) => {
    if (controlledIsOpen === undefined) {
      setInternalIsOpen(open);
    }
    onOpenChange?.(open);
  };

  // Real modal management using native <dialog> + showModal() and cleanup focus restoration
  useEffect(() => {
    if (variant !== 'drawer' || !isDrawerOpen) return;
    const dialog = dialogRef.current;
    const trigger = triggerRef.current;

    if (dialog) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    }

    closeButtonRef.current?.focus();

    return () => {
      if (dialog) {
        if (typeof dialog.close === 'function') {
          dialog.close();
        } else {
          dialog.removeAttribute('open');
        }
      }
      if (trigger && typeof trigger.focus === 'function' && trigger.isConnected) {
        trigger.focus();
      }
    };
  }, [variant, isDrawerOpen]);

  // Track status & roster changes for screen reader announcement (FR-38, NFR-11)
  const [lastAnnouncement, setLastAnnouncement] = useState('');
  const prevRosterRef = useRef<ParticipantVoteStatusDto[]>(roster);
  const prevSubmittedCountRef = useRef(submittedCount);
  const isInitialMountRef = useRef(true);

  useEffect(() => {
    if (isInitialMountRef.current) {
      isInitialMountRef.current = false;
      prevRosterRef.current = roster;
      prevSubmittedCountRef.current = submittedCount;
      return;
    }

    const prevRoster = prevRosterRef.current;
    const prevSubmittedCount = prevSubmittedCountRef.current;

    prevRosterRef.current = roster;
    prevSubmittedCountRef.current = submittedCount;

    const prevIds = new Set(prevRoster.map((p) => p.participantId));
    const currentIds = new Set(roster.map((p) => p.participantId));
    const leftParticipants = prevRoster.filter((p) => !currentIds.has(p.participantId));
    const joinedParticipants = roster.filter((p) => !prevIds.has(p.participantId));

    if (leftParticipants.length > 0) {
      const firstLeft = leftParticipants[0];
      const name =
        leftParticipants.length === 1 && firstLeft
          ? firstLeft.displayName
          : `${leftParticipants.length} participants`;
      setLastAnnouncement(
        `${name} left the group. ${submittedCount} of ${totalCount} participants have submitted their vote.`,
      );
    } else if (joinedParticipants.length > 0) {
      const firstJoined = joinedParticipants[0];
      const name =
        joinedParticipants.length === 1 && firstJoined
          ? firstJoined.displayName
          : `${joinedParticipants.length} participants`;
      setLastAnnouncement(
        `${name} joined the group. ${submittedCount} of ${totalCount} participants have submitted their vote.`,
      );
    } else if (submittedCount !== prevSubmittedCount) {
      setLastAnnouncement(
        `${submittedCount} of ${totalCount} participants have submitted their vote.`,
      );
    }
  }, [roster, submittedCount, totalCount]);

  const handleCloseDrawer = () => {
    setOpen(false);
  };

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
            {/* Participant Name with tooltip for truncated long nicknames */}
            <div className="flex min-w-0 items-center gap-2">
              <span title={p.displayName} className="font-semibold text-ink truncate">
                {p.displayName}
              </span>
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
        aria-labelledby={titleId}
        className={`rounded-2xl border border-line bg-surface p-4 text-ink shadow-xs ${className}`}
      >
        {/* Screen reader live announcement for status changes (FR-38, NFR-11) */}
        <div aria-live="polite" className="sr-only">
          {lastAnnouncement}
        </div>

        <div className="flex items-center justify-between border-b border-line pb-3">
          <h3 id={titleId} className="text-sm font-extrabold text-ink">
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

  // Drawer / Floating Trigger variant (WF-06) as a true modal dialog
  return (
    <div className={`relative ${className}`}>
      {/* Screen reader live announcement for status changes */}
      <div aria-live="polite" className="sr-only">
        {lastAnnouncement}
      </div>

      {/* Trigger Button reachable from Swipe/Review screens */}
      <button
        type="button"
        ref={triggerRef}
        onClick={() => setOpen(!isDrawerOpen)}
        data-testid="vote-status-drawer-trigger"
        aria-expanded={isDrawerOpen}
        aria-controls={drawerId}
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

      {/* Slide-out / Bottom Drawer Modal using native <dialog> */}
      {isDrawerOpen && (
        <dialog
          ref={dialogRef}
          aria-labelledby={titleId}
          id={drawerId}
          data-testid="vote-status-drawer"
          onCancel={(e) => {
            e.preventDefault();
            handleCloseDrawer();
          }}
          onClick={(e) => {
            if (e.target === dialogRef.current) {
              handleCloseDrawer();
            }
          }}
          className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-3xl border border-line bg-surface p-5 text-ink shadow-2xl backdrop:bg-black/40"
        >
          <div className="flex flex-col">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h3 id={titleId} className="text-base font-extrabold">
                  {title}
                </h3>
                <p data-testid="drawer-summary" className="text-xs text-muted">
                  {submittedCount} of {totalCount} participants have submitted
                </p>
              </div>
              <button
                type="button"
                ref={closeButtonRef}
                onClick={handleCloseDrawer}
                data-testid="vote-status-drawer-close"
                aria-label="Close group votes"
                className="flex size-8 items-center justify-center rounded-full text-muted hover:bg-brand-100 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-800"
              >
                ✕
              </button>
            </div>

            <div className="mt-3 max-h-80 overflow-y-auto">{rosterList}</div>
          </div>
        </dialog>
      )}
    </div>
  );
}
