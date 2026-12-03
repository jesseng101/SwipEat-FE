import { useEffect, useId, useRef } from 'react';

interface Props {
  liked: number;
  passed: number;
  superLikeName: string | null;
  disabled: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}
export function ConfirmVoteDialog({
  liked,
  passed,
  superLikeName,
  disabled,
  onCancel,
  onConfirm,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const id = useId();
  const backdrop = useRef(false);
  useEffect(() => {
    const element = dialog.current!;
    const trigger = document.activeElement;
    element.showModal();
    cancel.current?.focus();
    return () => {
      element.close();
      if (
        trigger instanceof HTMLElement &&
        trigger.isConnected &&
        !trigger.hasAttribute('disabled')
      )
        trigger.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description ${id}-summary`}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onPointerDown={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        backdrop.current =
          e.target === e.currentTarget &&
          (e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom);
      }}
      onClick={(e) => {
        if (backdrop.current && e.target === e.currentTarget) onCancel();
        backdrop.current = false;
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab') return;
        const buttons = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>('button'),
        ).filter((b) => !b.disabled);
        const first = buttons[0],
          last = buttons.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-line bg-surface p-5 text-ink shadow-xl backdrop:bg-black/40"
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!disabled) onConfirm();
        }}
      >
        <h2 id={`${id}-title`} className="text-xl font-bold">
          Submit your final vote?
        </h2>
        <p id={`${id}-description`}>After confirmation, you cannot change your choices.</p>
        <div id={`${id}-summary`} className="space-y-2 rounded-xl bg-brand-50 p-4 break-words">
          <p>
            Liked: {liked} · Passed: {passed}
          </p>
          <p>Super Like: {superLikeName ?? 'None'} (optional)</p>
        </div>
        <p className="text-sm text-muted">
          Your choices stay private to the group. No ballot is sent until you choose Confirm Submit.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <button
            ref={cancel}
            type="button"
            onClick={onCancel}
            className="min-h-12 flex-1 rounded-xl border border-line px-4 font-semibold focus-visible:outline-2 focus-visible:outline-brand-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={disabled}
            className="min-h-12 flex-1 rounded-xl bg-brand-800 px-4 font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-50"
          >
            Confirm Submit
          </button>
        </div>
      </form>
    </dialog>
  );
}
