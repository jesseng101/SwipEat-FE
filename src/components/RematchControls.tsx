import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ApiError } from '../api/client';
import { getContextState } from '../api/context';
import { declineRematch, requestRematch, startRematch } from '../api/result';
import type { Epic4ContextState } from '../api/context-schemas';
import type { ParticipantRole } from '../api/types';
import { contextRoute } from '../lib/context-routing';
import { trapDialogTab } from '../lib/dialog-focus';
import { getErrorMessage } from '../lib/errors';

type RematchRequest = Epic4ContextState['rematchRequest'];
type Action = 'request' | 'decline' | 'start';

interface Props {
  roomCode: string;
  token: string;
  participantId: string;
  role: ParticipantRole;
  roundId: string;
  version: number;
  deckSize: number | null;
  request: RematchRequest;
  onRefresh: () => void;
  onTerminal: (code: string) => void;
}

const button =
  'min-h-12 rounded-xl border border-line px-4 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-60';

export function RematchControls({
  roomCode,
  token,
  participantId,
  role,
  roundId,
  version,
  deckSize,
  request,
  onRefresh,
  onTerminal,
}: Props) {
  const navigate = useNavigate();
  const [confirmation, setConfirmation] = useState<{ requestId: string | null } | null>(null);
  const confirm = confirmation !== null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lostHost, setLostHost] = useState(false);
  const [response, setResponse] = useState<Awaited<ReturnType<typeof requestRematch>> | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | null>(null);
  const title = useId();
  const effective =
    response && response.roomStateVersion > version ? response.rematchRequest : request;
  const current = effective?.roundId === roundId ? effective : null;
  const pending = current?.status === 'PENDING';
  const pendingRequestId = pending ? current.requestId : null;
  const confirmationChanged = confirm && confirmation.requestId !== pendingRequestId;
  const host = role === 'HOST' && !lostHost;

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!confirm || !dialog.current) return;
    const element = dialog.current;
    const trigger = document.activeElement;
    element.showModal();
    element.querySelector('button')?.focus();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [confirm]);

  function open() {
    setError(null);
    setConfirmation({ requestId: pendingRequestId });
  }

  async function run(action: Action) {
    if (active.current || (action !== 'request' && !host)) return;
    if (action === 'start' && (!confirmation || confirmationChanged)) return;
    const expectedRequestId = action === 'start' ? confirmation?.requestId : pendingRequestId;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setBusy(true);
    setError(null);
    let timedOut = false;
    const timer = setTimeout(() => {
      if (signal.aborted) return;
      timedOut = true;
      controller.abort();
      active.current = null;
      setBusy(false);
      setConfirmation(null);
      setError('NETWORK_ERROR');
      onRefresh();
    }, 10_000);
    try {
      const latest = await getContextState(roomCode, token, signal);
      if (signal.aborted) return;
      if (latest.me.participantId !== participantId) {
        onTerminal('INVALID_SESSION');
        return;
      }
      if (action !== 'request' && latest.me.role !== 'HOST')
        throw new ApiError('NOT_HOST', '', 403);
      if (
        latest.round?.roundId !== roundId ||
        !['RESOLVED', 'NO_POSITIVE'].includes(latest.round.phase)
      ) {
        onRefresh();
        return;
      }
      const latestRequest = latest.epic4?.rematchRequest;
      const pendingId =
        latestRequest?.roundId === roundId && latestRequest.status === 'PENDING'
          ? latestRequest.requestId
          : null;
      if (action !== 'request' && expectedRequestId !== pendingId) {
        onRefresh();
        return;
      }
      if (action === 'start') {
        const next = await startRematch(roomCode, token, signal);
        if (signal.aborted) return;
        if (
          next.me.participantId === participantId &&
          next.round?.phase === 'COLLECTING' &&
          next.round.previousRoundId === roundId
        )
          navigate(contextRoute(roomCode, next), { replace: true });
        else onRefresh();
      } else {
        const next = await (action === 'request' ? requestRematch : declineRematch)(
          roomCode,
          token,
          signal,
        );
        if (signal.aborted) return;
        if (next.rematchRequest.roundId === roundId) setResponse(next);
        onRefresh();
      }
    } catch (cause) {
      if (signal.aborted) return;
      const code = cause instanceof ApiError ? cause.code : 'NETWORK_ERROR';
      if (['ROOM_EXPIRED', 'ROOM_CLOSED', 'INVALID_SESSION', 'NOT_A_PARTICIPANT'].includes(code)) {
        onTerminal(code);
      } else {
        if (code === 'NOT_HOST') setLostHost(true);
        setError(code);
        onRefresh();
      }
    } finally {
      clearTimeout(timer);
      if (!timedOut && !signal.aborted && active.current === controller) {
        active.current = null;
        setBusy(false);
        setConfirmation(null);
      }
    }
  }

  return (
    <section
      aria-label="Rematch"
      className="space-y-3 rounded-2xl border border-line bg-surface p-4"
    >
      {pending && (
        <p role="status">{host ? 'A member requested a rematch.' : 'Waiting for the Host'}</p>
      )}
      {current?.status === 'DECLINED' && current.requestedByParticipantId === participantId && (
        <p role="status">The Host declined the rematch request.</p>
      )}
      {!host && !lostHost && !current && (
        <button
          className={button}
          type="button"
          disabled={busy}
          onClick={() => void run('request')}
        >
          Request Rematch
        </button>
      )}
      {host && (
        <div className="flex flex-wrap gap-2">
          <button className={button} type="button" disabled={busy} onClick={open}>
            {pending ? 'Accept' : 'Start New Round'}
          </button>
          {pending && (
            <button
              className={button}
              type="button"
              disabled={busy}
              onClick={() => void run('decline')}
            >
              Decline
            </button>
          )}
        </div>
      )}
      {busy && <p role="status">Updating rematch status...</p>}
      {error && (
        <p role="alert">
          {error === 'NOT_ENOUGH_PARTICIPANTS'
            ? 'At least 3 members are needed.'
            : getErrorMessage(error)}
        </p>
      )}
      {host && confirm && (
        <dialog
          ref={dialog}
          aria-labelledby={title}
          aria-describedby={`${title}-summary`}
          aria-busy={busy}
          tabIndex={-1}
          className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] space-y-4 overflow-y-auto rounded-2xl border border-line bg-surface p-5 text-ink shadow-xl backdrop:bg-black/40"
          onKeyDown={trapDialogTab}
          onCancel={(event) => {
            event.preventDefault();
            if (!busy) setConfirmation(null);
          }}
        >
          <h2 id={title} className="text-xl font-extrabold">
            Start a new round?
          </h2>
          <p id={`${title}-summary`}>The room and its current members stay the same.</p>
          <p>
            {deckSize === null
              ? 'All places from the last round will be excluded.'
              : `${deckSize} ${deckSize === 1 ? 'place' : 'places'} from the last round will be excluded.`}
          </p>
          <p>
            Each member can choose whether to reuse their own previous criteria. Everyone must
            submit criteria again.
          </p>
          {confirmationChanged && (
            <p role="alert">The rematch request changed. Cancel and review the current request.</p>
          )}
          {busy && <p role="status">Starting a new round...</p>}
          <div className="flex flex-wrap gap-2">
            <button
              className={button}
              type="button"
              disabled={busy}
              onClick={() => setConfirmation(null)}
            >
              Cancel
            </button>
            <button
              className={button}
              type="button"
              disabled={busy || confirmationChanged}
              onClick={() => void run('start')}
            >
              Start New Round
            </button>
          </div>
        </dialog>
      )}
    </section>
  );
}
