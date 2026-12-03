import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { ApiError } from '../api/client';
import { cancelContext, generateDeck } from '../api/context';
import type { ContextStateDto } from '../api/types';
import { GenerationFeedback } from '../components/GenerationFeedback';
import { RoundActionDialog } from '../components/RoundActionDialog';
import { useContextActions } from '../lib/context-actions';
import { getErrorMessage, isGenerationFailure } from '../lib/errors';
import { getSession } from '../lib/session';
import { useContextStore, type ContextScope } from '../stores/context';

type Kind = 'proceed' | 'cancel';
const buttonClass =
  'flex min-h-12 items-center justify-center rounded-xl border border-line px-4 py-3 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:opacity-50';

/** Only public status determines what a confirmation applies to; never include criteria values. */
function signature(state: ContextStateDto) {
  return JSON.stringify([state.round, state.me.role, state.me.inRound, state.status]);
}

export function GroupStatusPage() {
  const scope = useContextStore((s) => s.scope);
  const state = useContextStore((s) => s.state);
  if (!scope || !state?.round || !state.status) return null;
  return (
    <GroupStatus
      key={`${scope.roomCode}:${scope.participantId}:${state.round.roundNo}`}
      scope={scope}
      roundNo={state.round.roundNo}
    />
  );
}

function GroupStatus({ scope, roundNo }: { scope: ContextScope; roundNo: number }) {
  const ctx = useContextStore();
  const actions = useContextActions();
  const [dialog, setDialog] = useState<{ kind: Kind; signature: string } | null>(null);
  const [pending, setPending] = useState<'generate' | 'cancel' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const state = ctx.state!;
  const status = state.status!;
  const phase = state.round!.phase;
  const generationFailed = phase === 'COLLECTING' && isGenerationFailure(ctx.error);
  const host = state.me.role === 'HOST';
  const editable = phase === 'COLLECTING' || phase === 'NO_MATCH';
  const recoveryFailed =
    ctx.error !== null && !isGenerationFailure(ctx.error) && ctx.error !== 'NO_MATCHING_PLACES';
  const unavailable = Boolean(pending) || ctx.reconnecting || ctx.recovering || recoveryFailed;
  const canGenerate = host && phase === 'COLLECTING' && status.canGenerate && !unavailable;
  const canCancel = host && editable && !unavailable;
  // Once the Included set is locked (BR-08, BR-34), NOT_ENOUGH_SUBMISSIONS means an Included
  // Participant edited after No Match / failure and must resubmit; there is no second Proceed.
  // INCLUDED / EXCLUDED only exist after the lock; with ≥ 3 submissions the block implies it too.
  const includedPending =
    status.blockingReason === 'NOT_ENOUGH_SUBMISSIONS' &&
    (state.me.participation === 'INCLUDED' ||
      state.me.participation === 'EXCLUDED' ||
      status.submittedCount >= 3);
  const changed =
    dialog !== null &&
    (dialog.signature !== signature(state) || ctx.reconnecting || ctx.recovering || recoveryFailed);
  const blockingMessage =
    phase === 'DECK_READY'
      ? 'The current round’s places are ready. You are waiting for the next round.'
      : phase === 'GENERATING'
        ? 'The group’s places are being prepared. Criteria are locked.'
        : status.blockingReason === 'TOO_FEW_PARTICIPANTS'
          ? 'Fewer than 3 participants remain. Generation is blocked. The host can cancel this round and return everyone to the Lobby.'
          : status.blockingReason === 'NOT_ENOUGH_SUBMISSIONS'
            ? includedPending
              ? 'Everyone included in this round must submit again before the host can retry. The host can wait or cancel this round.'
              : 'At least 3 participants must submit before the host can generate places.'
            : status.blockingReason === 'NO_MATCH_UNCHANGED'
              ? 'Someone must review and change their criteria before the host can try again.'
              : status.requiresConfirmation
                ? 'The host may proceed with submitted participants after confirming that pending participants will wait for the next round.'
                : 'The group is ready to generate places.';

  useEffect(() => () => request.current?.abort(), []);

  function open(kind: Kind) {
    if (request.current || (kind === 'cancel' ? !canCancel : !canGenerate)) return;
    setError(null);
    setDialog({ kind, signature: signature(state) });
  }
  async function run(kind: 'generate' | 'cancel', confirmed = false) {
    if (request.current) return;
    if (kind === 'cancel' && !confirmed) return;
    const current = useContextStore.getState();
    const snapshot = current.state;
    if (
      current.scope !== scope ||
      snapshot?.round?.roundNo !== roundNo ||
      snapshot.me.role !== 'HOST' ||
      current.reconnecting ||
      current.recovering
    )
      return;
    if (
      current.error &&
      !isGenerationFailure(current.error) &&
      current.error !== 'NO_MATCHING_PLACES'
    )
      return;
    if (
      kind === 'generate' &&
      (snapshot.round.phase !== 'COLLECTING' || !snapshot.status?.canGenerate)
    )
      return;
    if (kind === 'cancel' && !['COLLECTING', 'NO_MATCH'].includes(snapshot.round.phase)) return;
    if (confirmed && (!dialog || dialog.signature !== signature(snapshot))) return;
    if (kind === 'generate' && snapshot.status?.requiresConfirmation && !confirmed) {
      open('proceed');
      return;
    }
    const session = getSession(scope.roomCode);
    if (!session || session.participantId !== scope.participantId) {
      actions.reportError('INVALID_SESSION');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(kind);
    setError(null);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10_000);
    const ownsRound = () => {
      const latest = useContextStore.getState();
      return (
        latest.scope === scope &&
        latest.state?.round?.roundNo === roundNo &&
        getSession(scope.roomCode)?.participantToken === session.participantToken
      );
    };
    try {
      if (kind === 'cancel') {
        try {
          await cancelContext(scope.roomCode, session.participantToken, controller.signal);
        } catch (cause) {
          if (!(cause instanceof ApiError && cause.code === 'CONTEXT_NOT_STARTED')) throw cause;
        }
        if (!controller.signal.aborted && ownsRound())
          useContextStore.getState().confirmCancelled(scope, roundNo);
      } else {
        await generateDeck(
          scope.roomCode,
          session.participantToken,
          confirmed ? { proceedWithSubmittedOnly: true } : undefined,
          controller.signal,
        );
        if (!controller.signal.aborted && ownsRound()) {
          setDialog(null);
          await actions.refresh();
        }
      }
    } catch (cause) {
      if ((controller.signal.aborted && !timedOut) || !ownsRound()) return;
      const code = timedOut
        ? 'NETWORK_ERROR'
        : cause instanceof ApiError
          ? cause.code
          : 'INTERNAL_ERROR';
      setDialog(null);
      if (['INVALID_SESSION', 'NOT_A_PARTICIPANT', 'ROOM_CLOSED', 'ROOM_EXPIRED'].includes(code))
        actions.reportError(code);
      // VE-15: another request is already generating. Not a failure; recovery shows GENERATING
      // and the running request publishes the outcome through deck:* events.
      else if (code === 'GENERATION_IN_PROGRESS') await actions.refresh();
      else {
        setError(code);
        if (isGenerationFailure(code)) actions.reportError(code);
        await actions.refresh();
      }
    } finally {
      clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted || timedOut) setPending(null);
      }
    }
  }

  if (phase === 'GENERATING')
    return (
      <section
        aria-labelledby="generation-title"
        className="flex min-w-0 flex-1 flex-col gap-5"
        data-testid="group-status-page"
      >
        <p className="text-xs font-semibold tracking-wider text-muted">
          ROOM {scope.roomCode} · ROUND {roundNo}
        </p>
        <h1 id="generation-title" className="text-2xl font-extrabold tracking-tight">
          Generating Master Deck
        </h1>
        {!state.me.inRound && (
          <p className="text-sm text-muted">
            You are waiting for the next round. Only public generation status is shown here.
          </p>
        )}
        <GenerationFeedback kind="generating" />
        <div className="mt-auto space-y-3 pt-6">
          {host && (
            <button
              type="button"
              disabled
              className={`${buttonClass} w-full bg-brand-100`}
              data-testid="group-generate"
            >
              Generating…
            </button>
          )}
          {state.me.inRound && (
            <button type="button" disabled className={`${buttonClass} w-full`}>
              Edit My Criteria
            </button>
          )}
        </div>
      </section>
    );

  return (
    <section
      aria-labelledby="group-title"
      className="flex min-w-0 flex-col gap-5"
      data-testid="group-status-page"
    >
      <header className="space-y-2">
        <p className="text-xs font-semibold tracking-wider text-muted">
          ROOM {scope.roomCode} · ROUND {roundNo}
        </p>
        <h1 id="group-title" className="text-2xl font-extrabold tracking-tight">
          {phase === 'NO_MATCH'
            ? 'No matching places'
            : pending === 'generate'
              ? 'Preparing places'
              : 'Group completion'}
        </h1>
        <p className="text-sm text-muted">
          Everyone can see completion status. Your personal choices remain private.
        </p>
      </header>
      {phase === 'NO_MATCH' && <GenerationFeedback kind="no-match" />}
      {generationFailed && <GenerationFeedback kind="failed" code={ctx.error} />}
      {editable && status.blockingReason === 'TOO_FEW_PARTICIPANTS' && (
        <div
          role="alert"
          className="space-y-1 rounded-xl border border-danger-600 bg-danger-50 p-4 text-sm"
        >
          <h2 className="font-bold">Group too small</h2>
          <p>
            {status.totalCount}{' '}
            {status.totalCount === 1 ? 'participant remains' : 'participants remain'}. At least 3
            are required to generate a Master Deck.
          </p>
          <p>The host can cancel this round to return everyone to the Lobby.</p>
        </div>
      )}
      {!state.me.inRound && (
        <p className="rounded-xl border border-line bg-field p-4 text-sm">
          You are waiting for the next round. Only public group status is shown here.
        </p>
      )}
      <div className="space-y-2 rounded-2xl border border-line bg-brand-50 p-4" aria-live="polite">
        <p className="text-lg font-bold">
          {status.submittedCount} of {status.totalCount} participants submitted.
        </p>
        <p className="text-sm text-muted">
          {status.pendingCount} pending · Reconnecting participants remain included during the grace
          period.
        </p>
      </div>
      <ul
        aria-label="Round participants"
        className="divide-y divide-line rounded-2xl border border-line px-4"
        data-testid="group-participants"
      >
        {status.participants.map((person) => (
          <li
            key={person.participantId}
            className="flex min-w-0 items-center justify-between gap-3 py-4"
          >
            <p className="min-w-0 flex-1 font-semibold break-words">
              {person.nickname}
              {person.participantId === state.me.participantId && (
                <span className="text-sm font-normal text-muted"> (you)</span>
              )}
              {person.role === 'HOST' && (
                <span className="ml-2 inline-block rounded-full bg-brand-100 px-2 py-1 text-xs text-brand-800">
                  Host
                </span>
              )}
            </p>
            <div className="flex max-w-[60%] shrink-0 flex-wrap justify-end gap-2 text-xs font-semibold">
              <span
                className={`rounded-full px-2 py-1 ${person.criteriaStatus === 'SUBMITTED' ? 'bg-accent-50 text-accent-700' : 'bg-field text-muted'}`}
              >
                {person.criteriaStatus === 'SUBMITTED'
                  ? 'Submitted'
                  : person.criteriaStatus === 'DRAFT'
                    ? 'In Progress'
                    : 'Not Started'}
              </span>
              {person.connectionStatus === 'GRACE_PERIOD' && (
                <span className="rounded-full bg-warn-50 px-2 py-1 text-warn-700">
                  Reconnecting…
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p
        id="group-blocking-reason"
        role="status"
        className="rounded-xl border border-line bg-field p-4 text-sm"
      >
        {blockingMessage}
      </p>
      {error &&
        error !== ctx.error &&
        !isGenerationFailure(error) &&
        error !== 'NO_MATCHING_PLACES' && (
          <p role="alert" className="text-sm text-danger-600">
            {getErrorMessage(error)}
          </p>
        )}
      {pending && (
        <p role="status">
          {pending === 'cancel' ? 'Cancelling this round…' : 'Generating places…'}
        </p>
      )}
      {!host && editable && (
        <p className="text-sm text-muted">
          Waiting for the host to continue. You can review your own criteria below.
        </p>
      )}
      {host && editable && (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            disabled={!canGenerate}
            aria-describedby="group-blocking-reason"
            onClick={() => void run('generate')}
            className={`${buttonClass} bg-brand-500 text-on-brand hover:bg-brand-400`}
            data-testid="group-generate"
          >
            {status.requiresConfirmation
              ? 'Proceed with Submitted Participants'
              : phase === 'NO_MATCH' || generationFailed
                ? 'Retry Master Deck generation'
                : 'Generate Master Deck'}
          </button>
          <button
            type="button"
            disabled={!canCancel}
            onClick={() => open('cancel')}
            className={buttonClass}
            data-testid="group-cancel"
          >
            Cancel Round
          </button>
        </div>
      )}
      {state.me.inRound && editable && (
        <Link
          to={`/room/${scope.roomCode}/criteria?edit=true`}
          aria-disabled={Boolean(pending)}
          onClick={(event) => {
            if (pending) event.preventDefault();
          }}
          className={buttonClass}
        >
          {phase === 'NO_MATCH' ? 'Review My Criteria' : 'Edit My Criteria'}
        </Link>
      )}
      {dialog && (
        <RoundActionDialog
          kind={dialog.kind}
          submittedCount={status.submittedCount}
          pendingCount={status.pendingCount}
          pendingParticipants={status.participants.filter((p) => p.criteriaStatus !== 'SUBMITTED')}
          includesYou={status.participants.some(
            (p) => p.participantId === state.me.participantId && p.criteriaStatus !== 'SUBMITTED',
          )}
          busy={Boolean(pending)}
          changed={
            !pending &&
            (changed || !host || !editable || (dialog.kind === 'proceed' && !status.canGenerate))
          }
          onClose={() => {
            if (!request.current) setDialog(null);
          }}
          onConfirm={() => void run(dialog.kind === 'cancel' ? 'cancel' : 'generate', true)}
        />
      )}
    </section>
  );
}
