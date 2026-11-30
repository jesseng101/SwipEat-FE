import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { ApiError } from '../api/client';
import { getContextOptions, saveCriteriaDraft, submitCriteria } from '../api/context';
import type { ContextOptionsDto, ContextStateDto, CriteriaInput, ErrorDetail } from '../api/types';
import { CopyPreviousCriteria } from '../components/CopyPreviousCriteria';
import { CriteriaChoiceGroup } from '../components/CriteriaChoiceGroup';
import { useContextActions } from '../lib/context-actions';
import { canEditCriteria, isBlockingContextError } from '../lib/context-routing';
import {
  criteriaDetails,
  criteriaDraftSchema,
  criteriaSubmitSchema,
  toCriteriaInput,
} from '../lib/context-validation';
import { getErrorMessage, getValidationMessage } from '../lib/errors';
import { getSession } from '../lib/session';
import { useContextStore, type ContextScope } from '../stores/context';

type Field = keyof CriteriaInput;
type FieldErrors = Partial<Record<Field, string>>;
type OptionsView =
  | { phase: 'loading' }
  | { phase: 'error'; code: string }
  | { phase: 'ready'; data: ContextOptionsDto };
const fields: Field[] = ['radiusKm', 'budget', 'cuisines', 'dietary', 'allergies'];
const emptyInput: CriteriaInput = {
  radiusKm: null,
  budget: null,
  cuisines: [],
  dietary: [],
  allergies: [],
};
const buttonClass =
  'min-h-12 rounded-xl border border-line px-4 py-3 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:opacity-50';

function fieldErrors(details: ErrorDetail[]): FieldErrors {
  const result: FieldErrors = {};
  for (const detail of details)
    if (fields.includes(detail.field as Field) && !result[detail.field as Field])
      result[detail.field as Field] = getValidationMessage(detail);
  return result;
}
function validate(input: CriteriaInput, submit: boolean, options: ContextOptionsDto): FieldErrors {
  const parsed = (submit ? criteriaSubmitSchema : criteriaDraftSchema).safeParse(input);
  const errors = parsed.success ? {} : fieldErrors(criteriaDetails(parsed.error));
  for (const field of fields) {
    const value = input[field];
    const selected = Array.isArray(value) ? value : value === null ? [] : [value];
    if (selected.some((v) => !options[field].some((option) => option.value === v)))
      errors[field] = getValidationMessage({ field, rule: 'unsupported_value' });
  }
  return errors;
}
function toggle<T>(values: T[], value: T): T[] {
  return values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
}

export function CriteriaPage() {
  const scope = useContextStore((s) => s.scope);
  const state = useContextStore((s) => s.state);
  if (!scope || !state?.round || !state.me.inRound) return null;
  return (
    <CriteriaForm
      key={`${scope.roomCode}:${scope.participantId}:${state.round.roundNo}`}
      scope={scope}
      roundNo={state.round.roundNo}
    />
  );
}

function CriteriaForm({ scope, roundNo }: { scope: ContextScope; roundNo: number }) {
  const ctx = useContextStore();
  const actions = useContextActions();
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();
  const [options, setOptions] = useState<OptionsView>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<'draft' | 'submit' | 'edit' | null>(null);
  const [submittedIntent, setSubmittedIntent] = useState<{
    version: number;
    participantToken: string;
  } | null>(null);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; version: number } | null>(null);
  // State seen when the server answered CRITERIA_LOCKED; any newer recovery replaces it.
  const [lockedState, setLockedState] = useState<ContextStateDto | null>(null);
  const request = useRef<AbortController | null>(null);
  const focusServerError = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const state = ctx.state!;
  const saved = state.myCriteria;
  const input = ctx.localDraft ?? (saved ? toCriteriaInput(saved) : emptyInput);
  const locked =
    lockedState === state ||
    !['COLLECTING', 'NO_MATCH'].includes(state.round?.phase ?? '') ||
    ctx.error === 'CRITERIA_LOCKED';
  const recoveryFailed = isBlockingContextError(ctx.error);
  const copySession = getSession(scope.roomCode);
  const copyToken =
    copySession?.participantId === scope.participantId ? copySession.participantToken : null;
  const disabled =
    locked ||
    Boolean(pending) ||
    ctx.reconnecting ||
    ctx.recovering ||
    recoveryFailed ||
    options.phase !== 'ready';
  const errors = {
    ...(attemptedSubmit && options.phase === 'ready' ? validate(input, true, options.data) : {}),
    ...serverErrors,
  };

  useEffect(() => {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10_000);
    void getContextOptions(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setOptions({ phase: 'ready', data });
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted || timedOut)
          setOptions({
            phase: 'error',
            code: timedOut
              ? 'NETWORK_ERROR'
              : cause instanceof ApiError
                ? cause.code
                : 'INTERNAL_ERROR',
          });
      })
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [attempt]);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    // A newer socket recovery can supersede the refresh awaited by write(). Keep
    // the acknowledged submit intent until recovery settles instead of dropping it.
    // A newer record or unsaved edit must never be navigated away from.
    // A successful submit is authoritative even if its follow-up read fails.
    // Routing to public Status must not share the stricter guard for new writes;
    // Status keeps those writes disabled until recovery succeeds.
    const activeSession = submittedIntent ? getSession(scope.roomCode) : null;
    const acknowledgedRound =
      ctx.scope === scope &&
      ctx.state?.round?.roundNo === roundNo &&
      ctx.state.me.inRound &&
      ['COLLECTING', 'NO_MATCH'].includes(ctx.state.round.phase);
    const readFailed = ['NETWORK_ERROR', 'INTERNAL_ERROR', 'HTTP_ERROR'].includes(ctx.error ?? '');
    if (
      submittedIntent !== null &&
      activeSession?.participantId === scope.participantId &&
      activeSession.participantToken === submittedIntent.participantToken &&
      !pending &&
      (canEditCriteria(ctx, scope, roundNo) || (acknowledgedRound && readFailed)) &&
      ctx.state?.myCriteria?.status === 'SUBMITTED' &&
      ctx.state.myCriteria.version === submittedIntent.version &&
      !ctx.localDraft &&
      !ctx.conflict
    )
      navigate(`/room/${scope.roomCode}/status`, { replace: true });
  }, [ctx, navigate, pending, roundNo, scope, submittedIntent]);
  useEffect(() => {
    if (!pending && focusServerError.current) {
      focusServerError.current = false;
      const first = fields.find((field) => serverErrors[field]);
      if (first) form.current?.querySelector<HTMLInputElement>(`input[name="${first}"]`)?.focus();
    }
  }, [pending, serverErrors]);

  function focusError(feedback: FieldErrors) {
    const first = fields.find((field) => feedback[field]);
    if (first) form.current?.querySelector<HTMLInputElement>(`input[name="${first}"]`)?.focus();
  }
  function change<K extends Field>(field: K, value: CriteriaInput[K]) {
    if (disabled || request.current) return;
    const current = useContextStore.getState();
    if (!canEditCriteria(current, scope, roundNo)) return;
    const next = { ...input, [field]: value };
    setSubmittedIntent(null);
    ctx.editDraft(next);
    setSearchParams({ edit: 'true' }, { replace: true });
    setServerErrors((previous) => {
      const nextErrors = { ...previous };
      delete nextErrors[field];
      return nextErrors;
    });
    setError(null);
    setNotice(null);
    // Opening Edit alone never writes. The first actual change revokes the old submission.
    if (saved?.status === 'SUBMITTED' && !ctx.conflict) void write('edit', next);
  }
  async function write(mode: 'draft' | 'submit' | 'edit', value = input) {
    if (request.current || disabled || options.phase !== 'ready') return;
    // Read live state too: a socket/recovery update can precede React's next render.
    const current = useContextStore.getState();
    if (!canEditCriteria(current, scope, roundNo)) return;
    const session = getSession(scope.roomCode);
    if (!session || session.participantId !== scope.participantId) {
      actions.reportError('INVALID_SESSION');
      return;
    }
    const feedback = validate(value, mode === 'submit', options.data);
    if (mode === 'submit') setAttemptedSubmit(true);
    if (Object.keys(feedback).length) {
      setServerErrors(feedback);
      focusError(feedback);
      return;
    }
    const sent = structuredClone(toCriteriaInput(value));
    const controller = new AbortController();
    request.current = controller;
    setPending(mode);
    setSubmittedIntent(null);
    setServerErrors({});
    setError(null);
    setNotice(null);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10_000);
    const ownsRound = () => {
      const current = useContextStore.getState();
      return (
        current.scope === scope &&
        current.state?.round?.roundNo === roundNo &&
        getSession(scope.roomCode)?.participantToken === session.participantToken
      );
    };
    try {
      const criteria = await (mode === 'submit' ? submitCriteria : saveCriteriaDraft)(
        scope.roomCode,
        session.participantToken,
        sent,
        controller.signal,
      );
      if (controller.signal.aborted || !ownsRound()) return;
      const accepted = useContextStore.getState().confirmCriteria(scope, roundNo, criteria, sent);
      if (accepted && mode === 'submit')
        setSubmittedIntent({
          version: criteria.version,
          participantToken: session.participantToken,
        });
      await actions.refresh();
      if (controller.signal.aborted || !ownsRound()) return;
      if (!accepted) return;
      if (mode !== 'submit') {
        setAttemptedSubmit(false);
        setNotice({
          version: criteria.version,
          message:
            mode === 'edit'
              ? 'Changes saved as a draft. Submit again when you are ready.'
              : 'Draft saved.',
        });
      }
    } catch (cause) {
      if ((controller.signal.aborted && !timedOut) || !ownsRound()) return;
      const code = timedOut
        ? 'NETWORK_ERROR'
        : cause instanceof ApiError
          ? cause.code
          : 'INTERNAL_ERROR';
      if (['INVALID_SESSION', 'NOT_A_PARTICIPANT', 'ROOM_CLOSED', 'ROOM_EXPIRED'].includes(code)) {
        actions.reportError(code);
      } else if (
        ['CRITERIA_LOCKED', 'CONTEXT_NOT_STARTED', 'NOT_IN_CURRENT_ROUND'].includes(code)
      ) {
        if (code === 'CRITERIA_LOCKED') setLockedState(useContextStore.getState().state);
        actions.reportError(code);
        await actions.refresh();
      } else if (cause instanceof ApiError && code === 'VALIDATION_ERROR') {
        const feedback = fieldErrors(cause.details ?? []);
        focusServerError.current = true;
        setServerErrors(feedback);
        setError(getErrorMessage(code));
      } else setError(getErrorMessage(code));
    } finally {
      clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted || timedOut) setPending(null);
      }
    }
  }

  return (
    <section
      aria-labelledby="criteria-title"
      className="flex min-w-0 flex-col gap-5"
      data-testid="criteria-page"
    >
      <header className="space-y-2">
        <p className="text-xs font-semibold tracking-wider text-muted">
          ROOM {scope.roomCode} · ROUND {roundNo}
        </p>
        <h1 id="criteria-title" className="text-2xl font-extrabold tracking-tight">
          Personal criteria
        </h1>
        <p className="text-sm text-muted">
          Only you can see your choices. Other participants see your completion status.
        </p>
      </header>
      <div className="rounded-xl border border-line bg-brand-50 p-4 text-sm">
        <p className="font-bold">Your requirements come first</p>
        <p className="mt-1">
          Dietary requirements and allergies are strict exclusions. Places that cannot safely meet
          them will be excluded. They are never relaxed automatically.
        </p>
      </div>
      <aside
        aria-label="Demo data notice"
        className="space-y-1 rounded-xl border border-line bg-brand-50 p-4 text-sm"
        data-testid="criteria-demo-notice"
      >
        <h2 className="font-bold">Before you choose</h2>
        <p>
          Demo data: dietary and allergy information is fictional and is for development, demos and
          testing only. It is not a guarantee of food safety. Do not use it to make real dining
          decisions.
        </p>
      </aside>
      <p
        role="status"
        className={
          locked ? 'rounded-xl border border-line bg-warn-50 p-4 text-sm text-warn-700' : 'text-sm'
        }
        data-testid="criteria-save-status"
      >
        {locked
          ? 'Criteria are locked because generation has started.'
          : pending === 'edit'
            ? 'Saving your changes as a draft…'
            : ctx.localDraft
              ? saved?.status === 'SUBMITTED'
                ? 'Changes are not saved yet. Your previous submission is still active. Retry Save Draft.'
                : 'You have unsaved changes. Save Draft before refreshing.'
              : notice?.version === saved?.version
                ? notice?.message
                : saved?.status === 'SUBMITTED'
                  ? 'Submitted. Changing a choice saves a draft and requires resubmission.'
                  : saved
                    ? 'Saved draft · In Progress'
                    : 'Not Started · Choose your preferences below.'}
      </p>
      {ctx.conflict && !locked && (
        <div
          role="status"
          className="space-y-3 rounded-xl border border-brand-700 bg-brand-50 p-4 text-sm"
        >
          <p>
            Updated in another tab. Your unsaved changes have been kept. Saving or submitting your
            changes replaces the saved version.
          </p>
          <button
            type="button"
            className={buttonClass}
            disabled={Boolean(pending)}
            onClick={() => {
              ctx.acceptServerCriteria();
              setSubmittedIntent(null);
              setServerErrors({});
              setAttemptedSubmit(false);
              setError(null);
              setNotice(null);
            }}
          >
            Use Saved Version
          </button>
        </div>
      )}
      {options.phase === 'loading' && <p role="status">Loading available choices…</p>}
      {options.phase === 'error' && (
        <div className="space-y-3">
          <p role="alert">{getErrorMessage(options.code)}</p>
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              setOptions({ phase: 'loading' });
              setAttempt((n) => n + 1);
            }}
          >
            Retry Choices
          </button>
        </div>
      )}
      {options.phase === 'ready' && (
        <form
          ref={form}
          noValidate
          aria-busy={Boolean(pending)}
          onSubmit={(event) => {
            event.preventDefault();
            void write('submit');
          }}
          className="flex min-w-0 flex-col gap-4"
          data-testid="criteria-form"
        >
          {copyToken && (
            <CopyPreviousCriteria
              roomCode={scope.roomCode}
              token={copyToken}
              recordKey={`${saved?.status ?? 'none'}:${saved?.version ?? 0}`}
              disabled={disabled}
              onCopied={async (criteria) => {
                const store = useContextStore.getState();
                if (!store.confirmCriteria(scope, roundNo, criteria, toCriteriaInput(criteria)))
                  return;
                // The member chose the copy, so it replaces any unsaved local edit.
                store.acceptServerCriteria();
                setServerErrors({});
                setAttemptedSubmit(false);
                setSubmittedIntent(null);
                setNotice({
                  version: criteria.version,
                  message: 'Previous criteria loaded as a draft.',
                });
                await actions.refresh();
              }}
            />
          )}
          <CriteriaChoiceGroup
            field="radiusKm"
            title="Maximum travel distance"
            hint="Distance from the room’s reference point. Choose one radius."
            required
            options={options.data.radiusKm}
            selected={input.radiusKm === null ? [] : [input.radiusKm]}
            disabled={disabled}
            error={errors.radiusKm}
            onSelect={(value) => change('radiusKm', value)}
          />
          <CriteriaChoiceGroup
            field="budget"
            title="Budget"
            hint="Choose one preference. No Preference is also a valid choice."
            required
            options={options.data.budget}
            selected={input.budget === null ? [] : [input.budget]}
            disabled={disabled}
            error={errors.budget}
            onSelect={(value) => change('budget', value)}
          />
          <CriteriaChoiceGroup
            field="cuisines"
            title="Cuisines"
            hint="Choose any cuisines, or No Preference on its own."
            required
            multiple
            options={options.data.cuisines}
            selected={input.cuisines}
            disabled={disabled}
            error={errors.cuisines}
            onSelect={(value) =>
              change(
                'cuisines',
                value === 'NO_PREFERENCE'
                  ? input.cuisines.includes(value)
                    ? []
                    : [value]
                  : toggle(
                      input.cuisines.filter((v) => v !== 'NO_PREFERENCE'),
                      value,
                    ),
              )
            }
          />
          <CriteriaChoiceGroup
            field="dietary"
            title="Dietary requirements"
            hint="Select all that apply, or leave empty if you have none."
            multiple
            options={options.data.dietary}
            selected={input.dietary}
            disabled={disabled}
            error={errors.dietary}
            onSelect={(value) => change('dietary', toggle(input.dietary, value))}
          />
          <CriteriaChoiceGroup
            field="allergies"
            title="Allergies"
            hint="Select all that apply, or leave empty if you have none."
            multiple
            options={options.data.allergies}
            selected={input.allergies}
            disabled={disabled}
            error={errors.allergies}
            onSelect={(value) => change('allergies', toggle(input.allergies, value))}
          />
          {error && (
            <p role="alert" className="text-sm text-danger-600">
              {error}
            </p>
          )}
          {!locked && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                className={buttonClass}
                // Without a local change a PUT would only revoke a submission (§6.5) or store an empty record.
                disabled={disabled || !ctx.localDraft}
                onClick={() => void write('draft')}
                data-testid="criteria-save-draft"
              >
                {pending === 'draft' || pending === 'edit'
                  ? 'Saving draft…'
                  : ctx.conflict
                    ? 'Save My Changes'
                    : 'Save Draft'}
              </button>
              <button
                type="submit"
                className={`${buttonClass} bg-brand-500 text-on-brand hover:bg-brand-400`}
                disabled={disabled}
                data-testid="criteria-submit"
              >
                {pending === 'submit'
                  ? 'Submitting…'
                  : ctx.conflict
                    ? 'Submit My Changes'
                    : 'Submit Criteria'}
              </button>
            </div>
          )}
        </form>
      )}
      {ctx.reconnecting && (
        <p className="text-sm text-muted">
          Waiting for a connection before saving. Your unsaved changes are kept on this page.
        </p>
      )}
      {
        <Link
          to={`/room/${scope.roomCode}/status?view=true`}
          className="inline-flex min-h-12 items-center justify-center rounded-xl border border-line px-4 text-sm font-semibold text-accent-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"
        >
          {locked || saved?.status === 'SUBMITTED' || state.round?.phase === 'NO_MATCH'
            ? 'Back to Group Status'
            : 'View Group Status'}
        </Link>
      }
    </section>
  );
}
