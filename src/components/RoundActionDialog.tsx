import { useEffect, useId, useRef } from 'react';

interface Props {
  kind: 'proceed' | 'cancel';
  submittedCount: number;
  pendingCount: number;
  pendingParticipants: { participantId: string; nickname: string }[];
  includesYou: boolean;
  busy: boolean;
  changed: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function RoundActionDialog({
  kind,
  submittedCount,
  pendingCount,
  pendingParticipants,
  includesYou,
  busy,
  changed,
  onClose,
  onConfirm,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const safeAction = useRef<HTMLButtonElement>(null);
  const id = useId();
  const showPending = kind === 'proceed' && pendingParticipants.length > 0;
  useEffect(() => {
    const element = dialog.current!;
    const trigger = document.activeElement;
    element.showModal();
    safeAction.current?.focus();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={showPending ? `${id}-description ${id}-pending` : `${id}-description`}
      aria-busy={busy}
      tabIndex={-1}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const controls = [
          ...event.currentTarget.querySelectorAll<HTMLButtonElement>('button'),
        ].filter((e) => !e.disabled);
        const first = controls[0];
        const last = controls.at(-1);
        if (!first || !last) {
          event.preventDefault();
          event.currentTarget.focus();
        } else if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === event.currentTarget)
        ) {
          event.preventDefault();
          last.focus();
        } else if (
          !event.shiftKey &&
          (document.activeElement === last || document.activeElement === event.currentTarget)
        ) {
          event.preventDefault();
          first.focus();
        }
      }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[448px] overflow-y-auto rounded-2xl border border-line bg-surface p-5 text-ink shadow-xl backdrop:bg-black/40"
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && !changed) onConfirm();
        }}
      >
        <h2 id={`${id}-title`} className="text-xl font-extrabold">
          {kind === 'proceed' ? 'Proceed with submitted participants?' : 'Cancel this round?'}
        </h2>
        <p id={`${id}-description`} className="text-sm leading-relaxed">
          {kind === 'proceed'
            ? `${submittedCount} participants have submitted. ${pendingCount} ${pendingCount === 1 ? 'participant who has' : 'participants who have'} not submitted will not take part in this round. They stay in the room and wait for the next round.${includesYou ? ' You have not submitted, so you will also wait for the next round.' : ''}`
            : 'All saved drafts and submissions for this round will be removed. Everyone returns to the Lobby. The room stays open and nobody leaves the room.'}
        </p>
        {showPending && (
          <ul
            id={`${id}-pending`}
            aria-label="Participants waiting for the next round"
            className="list-disc space-y-1 pl-5 text-sm"
          >
            {pendingParticipants.map((person) => (
              <li key={person.participantId} className="break-words">
                {person.nickname}
              </li>
            ))}
          </ul>
        )}
        {changed && (
          <p role="alert" className="text-sm text-warn-700">
            The group or round has changed. Review the latest status before continuing.
          </p>
        )}
        <div className="flex flex-col gap-2">
          <button
            ref={safeAction}
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-12 rounded-xl border border-line px-4 py-3 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-60"
          >
            {changed ? 'Review Updated Group' : 'Keep Collecting'}
          </button>
          <button
            type="submit"
            disabled={busy || changed}
            className="min-h-12 rounded-xl bg-brand-500 px-4 py-3 font-bold text-on-brand hover:bg-brand-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:bg-brand-100 disabled:text-muted"
          >
            {busy
              ? 'Please wait…'
              : kind === 'proceed'
                ? 'Proceed with Submitted Participants'
                : 'Cancel Round and Return to Lobby'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
