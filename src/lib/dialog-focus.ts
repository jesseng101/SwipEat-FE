import type { KeyboardEvent } from 'react';

/** Keep Tab and Shift+Tab cycling within the enabled controls of a modal dialog. */
export function trapDialogTab(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab') return;
  const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled)')];
  const edge = event.shiftKey ? controls[0] : controls.at(-1);
  const target = event.shiftKey ? controls.at(-1) : controls[0];
  if (!edge || document.activeElement === edge || document.activeElement === event.currentTarget) {
    event.preventDefault();
    if (target instanceof HTMLElement) target.focus();
    else event.currentTarget.focus();
  }
}
