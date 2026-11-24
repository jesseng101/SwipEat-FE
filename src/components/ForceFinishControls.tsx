import { useEffect, useId, useRef, useState } from 'react';

import { ApiError } from '../api/client';
import { getContextState } from '../api/context';
import { forceFinishVoting, getRoundResult } from '../api/result';
import type { Epic4ContextState } from '../api/context-schemas';
import { getErrorMessage } from '../lib/errors';

type Progress = NonNullable<Epic4ContextState['votingProgress']>;

interface Props {
  roomCode: string;
  token: string;
  roundId: string;
  progress: Progress;
  canForceFinish: boolean;
  canAbandon: boolean;
  onRefresh: () => void;
  onResult: () => void;
  onTerminal: (code: string) => void;
  abandonAction?: React.ReactNode;
}

const secondary =
  'min-h-12 rounded-xl border border-line px-4 py-2 font-semibold focus-visible:outline-2 focus-visible:outline-brand-800 disabled:opacity-60';
const primary =
  'min-h-12 rounded-xl bg-brand-500 px-4 py-2 font-bold text-on-brand focus-visible:outline-2 focus-visible:outline-brand-800 disabled:opacity-60';

export function ForceFinishControls({
  roomCode,
  token,
  roundId,
  progress,
  canForceFinish,
  canAbandon,
  onRefresh,
  onResult,
  onTerminal,
  abandonAction,
}: Props) {
  const [confirmation, setConfirmation] = useState<Progress | null>(null);
  const [mode, setMode] = useState<'idle' | 'working' | 'unconfirmed' | 'retry'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [lostHost, setLostHost] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const open = confirmation !== null;
  const eligible = canForceFinish && progress.acceptedCount >= 2 && progress.pendingCount >= 1;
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
        !current.epic4?.hostActions?.canForceFinish ||
        !live ||
        live.acceptedCount < 2 ||
        live.pendingCount < 1 ||
        live.acceptedCount !== confirmation.acceptedCount ||
        live.pendingCount !== confirmation.pendingCount ||
        live.includedCount !== confirmation.includedCount
      ) {
        close();
        onRefresh();
        return;
      }
      if (!send) {
        setMode('retry');
        return;
      }

      const committed = await forceFinishVoting(roomCode, token, signal);
      if (signal.aborted) return;
      if (committed.roundId === roundId) onResult();
      else {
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
        ['INSUFFICIENT_ACCEPTED_BALLOTS', 'INVALID_PHASE', 'ROUND_ALREADY_TERMINAL'].includes(code)
      ) {
        close();
        setError(code);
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
      aria-labelledby={`${id}-controls`}
      className="space-y-3 rounded-2xl border border-line bg-surface p-4"
    >
      <h2 id={`${id}-controls`} className="text-lg font-bold">
        Host Controls
      </h2>
      <p className="text-sm">
        Submitted {progress.acceptedCount} / Included {progress.includedCount}
      </p>
      {eligible && (
        <button
          type="button"
          className={primary}
          onClick={() => {
            setError(null);
            setConfirmation(progress);
          }}
        >
          Force Finish
        </button>
      )}
      {canAbandon &&
        (abandonAction ?? (
          <p className="text-sm text-muted">
            At least two submitted votes are needed to finish early.
          </p>
        ))}
      {!open && error && <p role="alert">{getErrorMessage(error)}</p>}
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
              Finish voting early?
            </h2>
            <p id={`${id}-summary`}>
              {confirmation.acceptedCount} of {confirmation.includedCount} votes would be counted.{' '}
              {confirmation.pendingCount} pending{' '}
              {confirmation.pendingCount === 1 ? 'participant would' : 'participants would'} be
              excluded.
            </p>
            <p id={`${id}-warning`}>
              This cannot be undone. When only a few votes are counted, others may be able to infer
              individual choices.
            </p>
            {working && <p role="status">Checking the round…</p>}
            {mode === 'unconfirmed' && (
              <p role="status">The result is unconfirmed. Check status before retrying.</p>
            )}
            {countsChanged && (
              <p role="alert">
                The vote counts changed. Reopen the confirmation to review the current counts.
              </p>
            )}
            {error && <p role="alert">{getErrorMessage(error)}</p>}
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
                  Force Finish Now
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
              {mode === 'retry' && (
                <button
                  type="button"
                  className={primary}
                  data-recovery-action
                  disabled={!eligible || countsChanged}
                  onClick={() => void execute(true)}
                >
                  Retry
                </button>
              )}
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
}
