import { useEffect, useId, useRef, useState } from 'react';

import { ApiError } from '../api/client';
import { getContextState } from '../api/context';
import { abandonVoting, getRoundResult } from '../api/result';
import type { Epic4ContextState } from '../api/context-schemas';
import { getErrorMessage } from '../lib/errors';

type Progress = NonNullable<Epic4ContextState['votingProgress']>;

interface Props {
  roomCode: string;
  token: string;
  roundId: string;
  progress: Progress;
  canAbandon: boolean;
  onRefresh: () => void;
  onResult: () => void;
  onTerminal: (code: string) => void;
  onNotice?: (message: string) => void;
}

const secondary =
  'min-h-12 rounded-xl border border-line px-4 py-2 font-semibold focus-visible:outline-2 focus-visible:outline-brand-800 disabled:opacity-60';
const primary =
  'min-h-12 rounded-xl bg-brand-500 px-4 py-2 font-bold text-on-brand focus-visible:outline-2 focus-visible:outline-brand-800 disabled:opacity-60';

export function AbandonVotingControls({
  roomCode,
  token,
  roundId,
  progress,
  canAbandon,
  onRefresh,
  onResult,
  onTerminal,
  onNotice,
}: Props) {
  const [confirmation, setConfirmation] = useState<Progress | null>(null);
  const [mode, setMode] = useState<'idle' | 'working' | 'unconfirmed'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [lostHost, setLostHost] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const open = confirmation !== null;
  const eligible = canAbandon && progress.acceptedCount <= 1 && progress.pendingCount >= 1;
  const countsChanged =
    confirmation?.acceptedCount !== progress.acceptedCount ||
    confirmation?.includedCount !== progress.includedCount ||
    confirmation?.pendingCount !== progress.pendingCount;

  useEffect(() => () => inFlight.current?.abort(), []);
  useEffect(() => {
    if (!open || !dialog.current) return;
    const element = dialog.current;
    const trigger = document.activeElement;
    element.showModal();
    element.querySelector('button')?.focus();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open || mode === 'idle') return;
    const element = dialog.current;
    if (mode === 'working') element?.focus();
    else element?.querySelector<HTMLElement>('[data-recovery-action]')?.focus();
  }, [mode, open]);

  function close() {
    setConfirmation(null);
    setMode('idle');
    setError(null);
  }

  async function execute(send: boolean) {
    if (inFlight.current || !confirmation || lostHost) return;
    if (send && (!eligible || countsChanged)) return;
    const controller = new AbortController();
    const { signal } = controller;
    inFlight.current = controller;
    setMode('working');
    setError(null);
    const timer = setTimeout(() => {
      if (signal.aborted || inFlight.current !== controller) return;
      controller.abort();
      inFlight.current = null;
      setMode('unconfirmed');
    }, 10_000);

    try {
      // Check the authoritative round first, including before every retry.
      const result = await getRoundResult(roomCode, token, signal);
      if (signal.aborted) return;
      if (result.roundId !== roundId) {
        close();
        onRefresh();
        return;
      }
      if (result.phase === 'CANCELLED') {
        close();
        onRefresh();
        return;
      }
      if ('resultId' in result) {
        onResult();
        return;
      }

      const current = await getContextState(roomCode, token, signal);
      if (signal.aborted) return;
      if (current.me.role !== 'HOST') {
        close();
        setLostHost(true);
        onRefresh();
        return;
      }
      const live = current.epic4?.votingProgress;
      if (
        result.phase !== 'VOTING' ||
        current.round?.roundId !== roundId ||
        current.round.phase !== 'VOTING' ||
        current.round.roomStateVersion !== result.roomStateVersion ||
        !current.epic4?.hostActions?.canAbandon ||
        !live ||
        live.acceptedCount > 1 ||
        live.pendingCount < 1 ||
        live.acceptedCount !== confirmation.acceptedCount ||
        live.pendingCount !== confirmation.pendingCount ||
        live.includedCount !== confirmation.includedCount
      ) {
        close();
        onNotice?.('This round can no longer be abandoned. Check the current Host controls.');
        onRefresh();
        return;
      }
      if (!send) {
        close();
        onRefresh();
        setError('Round is still voting. Confirm Abandon voting again to retry.');
        return;
      }

      const committed = await abandonVoting(roomCode, token, signal);
      if (signal.aborted) return;
      if (committed.roundId === roundId) {
        close();
        onRefresh();
      } else {
        close();
        onRefresh();
      }
    } catch (cause) {
      if (signal.aborted) return;
      const code = cause instanceof ApiError ? cause.code : 'NETWORK_ERROR';
      if (['ROOM_EXPIRED', 'ROOM_CLOSED', 'INVALID_SESSION', 'NOT_A_PARTICIPANT'].includes(code)) {
        close();
        onTerminal(code);
      } else if (code === 'NOT_HOST') {
        close();
        setLostHost(true);
        onRefresh();
      } else if (
        [
          'TOO_MANY_ACCEPTED_BALLOTS',
          'ABANDON_NOT_ALLOWED',
          'INVALID_PHASE',
          'ROUND_ALREADY_TERMINAL',
        ].includes(code)
      ) {
        close();
        setError('This round can no longer be abandoned. Check the current Host controls.');
        onNotice?.('This round can no longer be abandoned. Check the current Host controls.');
        onRefresh();
      } else {
        setMode('unconfirmed');
        setError(code);
      }
    } finally {
      clearTimeout(timer);
      if (inFlight.current === controller) inFlight.current = null;
    }
  }

  if (lostHost) return null;
  const working = mode === 'working';

  return (
    <section
      aria-label="Abandon voting controls"
      className="space-y-3 rounded-2xl border border-line bg-surface p-4"
    >
      {eligible && (
        <button
          type="button"
          className={primary}
          onClick={() => {
            setError(null);
            setConfirmation(progress);
          }}
        >
          Abandon voting
        </button>
      )}
      {!open && error && (
        <p role="alert">
          {error.startsWith('This round') || error.startsWith('Round is')
            ? error
            : getErrorMessage(error)}
        </p>
      )}
      {confirmation && (
        <dialog
          ref={dialog}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-summary ${id}-warning`}
          aria-busy={working}
          className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-line bg-surface p-5 text-ink shadow-xl backdrop:bg-black/40"
          onCancel={(event) => {
            event.preventDefault();
            if (!working) close();
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Tab') return;
            const buttons = [...event.currentTarget.querySelectorAll('button:not(:disabled)')];
            const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
            const target = event.shiftKey ? buttons.at(-1) : buttons[0];
            if (
              !edge ||
              document.activeElement === edge ||
              document.activeElement === event.currentTarget
            ) {
              event.preventDefault();
              if (target instanceof HTMLElement) target.focus();
              else event.currentTarget.focus();
            }
          }}
          tabIndex={-1}
        >
          <div className="space-y-4">
            <h2 id={`${id}-title`} className="text-xl font-extrabold">
              Abandon voting?
            </h2>
            <div id={`${id}-summary`}>
              <p>No winner will be chosen.</p>
              <p>Everyone will return to the Lobby.</p>
              <p>Unfinished votes will be discarded.</p>
            </div>
            <p id={`${id}-warning`}>This cannot be undone.</p>
            {working && <p role="status">Checking the round…</p>}
            {mode === 'unconfirmed' && (
              <p role="status">The result is unconfirmed. Check status before retrying.</p>
            )}
            {countsChanged && (
              <p role="alert">
                The vote counts changed. Reopen the confirmation to review the current counts.
              </p>
            )}
            {error && (
              <p role="alert">
                {error.startsWith('This round') || error.startsWith('Round is')
                  ? error
                  : getErrorMessage(error)}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={secondary} disabled={working} onClick={close}>
                Cancel
              </button>
              {mode === 'idle' && (
                <button
                  type="button"
                  className={primary}
                  disabled={!eligible || countsChanged}
                  onClick={() => void execute(true)}
                >
                  Abandon voting
                </button>
              )}
              {mode === 'unconfirmed' && (
                <button
                  type="button"
                  className={secondary}
                  data-recovery-action
                  onClick={() => void execute(false)}
                >
                  Check Status
                </button>
              )}
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
}
