import { useEffect, useId, useRef } from 'react';
import type { ParticipantDto } from '../api/types';

export type LeaveMode = 'guest' | 'transfer' | 'close';
interface Props {
  mode: LeaveMode;
  candidates: ParticipantDto[];
  selected: string;
  onSelect: (id: string) => void;
  busy: boolean;
  error?: string;
  refreshRequired: boolean;
  /** Extra consequence shown while a round is running (criteria are removed from the round) */
  roundNote?: string;
  onRefresh: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}

export function LeaveRoomDialog({
  mode,
  candidates,
  selected,
  onSelect,
  busy,
  error,
  refreshRequired,
  roundNote,
  onRefresh,
  onConfirm,
  onCancel,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const id = useId();
  const title =
    mode === 'transfer' ? 'Choose the new host' : mode === 'close' ? 'Close room?' : 'Leave room?';
  const canConfirm =
    !busy &&
    !refreshRequired &&
    (mode !== 'transfer' || candidates.some((person) => person.participantId === selected));
  useEffect(() => {
    const element = dialog.current!;
    const trigger = document.activeElement;
    element.showModal();
    cancel.current?.focus();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={roundNote ? `${id}-description ${id}-note` : `${id}-description`}
      aria-busy={busy}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const element = event.currentTarget;
        // A radio group has one Tab stop: its selected radio, or its first radio.
        const radioStop =
          element.querySelector('input[type="radio"]:checked') ??
          element.querySelector('input[type="radio"]');
        const controls = [...element.querySelectorAll<HTMLElement>('button, input')].filter(
          (control) =>
            !control.matches(':disabled') &&
            (!control.matches('input[type="radio"]') || control === radioStop),
        );
        const first = controls[0];
        const last = controls.at(-1);
        if (!first || !last) {
          event.preventDefault();
          element.focus();
        } else if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === element)
        ) {
          event.preventDefault();
          last.focus();
        } else if (
          !event.shiftKey &&
          (document.activeElement === last || document.activeElement === element)
        ) {
          event.preventDefault();
          first.focus();
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[448px] overflow-y-auto rounded-2xl border border-line bg-surface p-5 text-ink shadow-xl backdrop:bg-black/40"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canConfirm) onConfirm();
        }}
        className="space-y-4"
      >
        <h2 id={`${id}-title`} className="text-xl font-extrabold">
          {title}
        </h2>
        <p id={`${id}-description`} className="text-sm leading-relaxed text-muted">
          {mode === 'transfer'
            ? 'Choose a connected participant to take over as host before you leave.'
            : mode === 'close'
              ? 'Leaving will close the room for everyone.'
              : 'You will leave this room. To return, join again with a nickname.'}
        </p>
        {roundNote && (
          <p id={`${id}-note`} className="text-sm leading-relaxed text-muted">
            {roundNote}
          </p>
        )}
        {mode === 'transfer' && (
          <fieldset disabled={busy || refreshRequired} className="space-y-2">
            <legend className="sr-only">New host</legend>
            {candidates.map((person) => (
              <label
                key={person.participantId}
                className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-line px-3 py-2 has-checked:border-brand-700 has-checked:bg-brand-50"
              >
                <input
                  type="radio"
                  name={`${id}-host`}
                  value={person.participantId}
                  checked={selected === person.participantId}
                  onChange={() => onSelect(person.participantId)}
                  className="size-4 shrink-0 accent-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"
                />
                <span className="min-w-0 break-words">{person.nickname}</span>
              </label>
            ))}
          </fieldset>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger-600">
            {error}
          </p>
        )}
        {refreshRequired && (
          <button
            type="button"
            disabled={busy}
            onClick={onRefresh}
            className="min-h-12 w-full rounded-xl border border-brand-800 px-3 py-2 font-semibold text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-60"
          >
            Refresh participants
          </button>
        )}
        <div className="flex flex-col gap-2">
          <button
            ref={cancel}
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-12 rounded-xl border border-line px-4 py-3 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canConfirm}
            className="min-h-12 rounded-xl bg-brand-500 px-4 py-3 font-bold text-on-brand hover:bg-brand-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:bg-brand-100 disabled:text-muted"
          >
            {busy
              ? 'Please wait…'
              : mode === 'transfer'
                ? 'Transfer host and leave'
                : mode === 'close'
                  ? 'Close room and leave'
                  : 'Leave room'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
