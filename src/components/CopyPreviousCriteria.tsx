import { useEffect, useId, useRef, useState } from 'react';

import { ApiError } from '../api/client';
import { getMyCriteriaState } from '../api/context';
import { copyPreviousCriteria } from '../api/result';
import type { MyCriteriaDto } from '../api/types';
import { getErrorMessage } from '../lib/errors';

interface Props {
  roomCode: string;
  token: string;
  /** Changes whenever the caller's saved record changes, so eligibility is read again. */
  recordKey: string;
  disabled: boolean;
  onCopied: (criteria: MyCriteriaDto) => void | Promise<void>;
}

/**
 * E4-T27 (BR-25, FR-28): an own, per-member opt-in on a rematch round. It is off by default and is
 * shown only while the server says the copy would succeed (`canCopyPreviousCriteria`). Turning it
 * on loads the copied DRAFT into the form; the member still reviews it and presses Submit (AC-09.3).
 */
export function CopyPreviousCriteria({ roomCode, token, recordKey, disabled, onCopied }: Props) {
  const id = useId();
  const [eligible, setEligible] = useState(false);
  const [copied, setCopied] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getMyCriteriaState(roomCode, token, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setEligible(response.canCopyPreviousCriteria === true);
      })
      .catch(() => {
        // Eligibility is a convenience. An unavailable read simply hides the option.
        if (!controller.signal.aborted) setEligible(false);
      });
    return () => controller.abort();
  }, [roomCode, token, recordKey]);
  useEffect(() => () => request.current?.abort(), []);

  if (!eligible && !copied && !error) return null;

  async function copy() {
    if (request.current || working) return;
    const controller = new AbortController();
    request.current = controller;
    setWorking(true);
    setError(null);
    setStatus(null);
    try {
      const criteria = await copyPreviousCriteria(roomCode, token, controller.signal);
      if (controller.signal.aborted) return;
      await onCopied(criteria);
      setCopied(true);
      setStatus('Previous criteria loaded as a draft. Review them, then press Submit Criteria.');
    } catch (cause) {
      if (controller.signal.aborted) return;
      const code = cause instanceof ApiError ? cause.code : 'INTERNAL_ERROR';
      if (code === 'NO_PREVIOUS_CRITERIA' || code === 'CRITERIA_ALREADY_SUBMITTED')
        setEligible(false);
      setError(getErrorMessage(code));
    } finally {
      if (request.current === controller) request.current = null;
      setWorking(false);
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-line p-4" data-testid="copy-previous">
      <div className="flex min-h-12 items-center gap-3">
        <input
          id={id}
          type="checkbox"
          className="size-6 shrink-0"
          checked={copied}
          disabled={disabled || working || copied || !eligible}
          onChange={(event) => {
            if (event.target.checked) void copy();
          }}
        />
        <label htmlFor={id} className="text-sm font-bold">
          Use my previous criteria
        </label>
      </div>
      <p className="text-sm text-muted">
        Copies only your own submitted choices from the last round into a private draft. Nobody else
        is affected.
      </p>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
