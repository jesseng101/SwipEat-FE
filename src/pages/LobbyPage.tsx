import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../api/client';
import { getContextState, startContext } from '../api/context';
import { getLobby, leaveRoom } from '../api/rooms';
import type { ContextStateDto, LobbyStateDto } from '../api/types';
import { LeaveRoomDialog, type LeaveMode } from '../components/LeaveRoomDialog';
import { RoomErrorState } from '../components/RoomErrorState';
import { env } from '../config/env';
import { contextRoute } from '../lib/context-routing';
import { getErrorMessage } from '../lib/errors';
import { watchLobby } from '../lib/lobby-realtime';
import { clearSession, getSession, type StoredSession } from '../lib/session';
import { roomCodeSchema } from '../lib/validation';
import { useLobbyStore } from '../stores/lobby';

const invalidSessions = ['INVALID_SESSION', 'NOT_A_PARTICIPANT'];
const endedRooms = ['ROOM_CLOSED', 'ROOM_EXPIRED'];
const secondary =
  'min-h-12 rounded-xl border border-line px-4 py-3 font-semibold hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-60';
type View = { phase: 'loading' } | { phase: 'ready' } | { phase: 'error'; code: string };
type EntryState = 'available' | 'in-progress' | 'completed' | 'unavailable';

function entryBadgeStyle(state: EntryState): string {
  switch (state) {
    case 'available':
      return 'bg-accent-50 text-accent-700 border border-accent-200';
    case 'in-progress':
      return 'bg-brand-100 text-brand-800 border border-brand-200';
    case 'completed':
      return 'bg-emerald-100 text-emerald-800 border border-emerald-200';
    case 'unavailable':
      return 'bg-field text-muted border border-line';
  }
}

function entryBadgeLabel(state: EntryState): string {
  switch (state) {
    case 'available':
      return 'Available';
    case 'in-progress':
      return 'In Progress';
    case 'completed':
      return 'Completed';
    case 'unavailable':
      return 'Unavailable';
  }
}

function getEntryState(
  participantCount: number,
  context: ContextStateDto | null,
  isSessionInProgress: boolean,
): EntryState {
  if (isSessionInProgress) return 'in-progress';
  if (!context) return 'unavailable';
  if (context.round) {
    if (context.round.phase === 'DECK_READY') return 'completed';
    if (['COLLECTING', 'GENERATING', 'NO_MATCH'].includes(context.round.phase)) {
      return 'in-progress';
    }
  }
  if (participantCount >= 3) return 'available';
  return 'unavailable';
}

function modeFor(state: LobbyStateDto, id: string): LeaveMode {
  const me = state.participants.find((person) => person.participantId === id);
  if (me?.role !== 'HOST') return 'guest';
  return state.participants.some(
    (person) => person.participantId !== id && person.connectionStatus === 'CONNECTED',
  )
    ? 'transfer'
    : 'close';
}

function checkedState(state: LobbyStateDto, code: string, session: StoredSession): LobbyStateDto {
  if (state.room.roomCode !== code) throw new ApiError('INVALID_RESPONSE', 'Unexpected room.', 200);
  if (state.room.status === 'CLOSED') throw new ApiError('ROOM_CLOSED', 'Room closed.', 410);
  if (state.room.status === 'EXPIRED') throw new ApiError('ROOM_EXPIRED', 'Room expired.', 410);
  if (!state.participants.some((person) => person.participantId === session.participantId))
    throw new ApiError('INVALID_SESSION', 'Participant no longer present.', 401);
  return state;
}

export function LobbyPage() {
  const { roomCode } = useParams<{ roomCode: string }>();
  const parsed = roomCodeSchema.safeParse(roomCode);
  if (!parsed.success) return <RoomErrorState code="INVALID_ROOM_CODE" />;
  return <Lobby key={parsed.data} roomCode={parsed.data} />;
}

function Lobby({ roomCode }: { roomCode: string }) {
  const navigate = useNavigate();
  const state = useLobbyStore((store) => store.state);
  const [session, setSession] = useState<StoredSession | null>(null);
  const [contextState, setContextState] = useState<ContextStateDto | null>(null);
  const [contextLoadError, setContextLoadError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string>();
  const [view, setView] = useState<View>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState<LeaveMode | null>(null);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [leaveError, setLeaveError] = useState<string>();
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<{ message: string; value?: string }>();
  const [reconnecting, setReconnecting] = useState(false);
  const [notice, setNotice] = useState<{ message: string }>();
  const leaveRequest = useRef<AbortController | null>(null);
  const startRequest = useRef<AbortController | null>(null);
  const contextSyncRequest = useRef<AbortController | null>(null);
  const contextRevision = useRef(0);
  const startingRef = useRef(false);
  const copyRequest = useRef(0);
  const finished = useRef(false);
  const liveRevision = useRef(0);
  // Keep an open dialog aligned with realtime membership; freeze it during submission.
  const dialogMode =
    dialog && !busy && session && state?.room.roomCode === roomCode
      ? modeFor(state, session.participantId)
      : dialog;

  const applyContextNavigation = useCallback(
    (ctx: ContextStateDto, replace = true): boolean => {
      const target = contextRoute(roomCode, ctx);
      if (target !== `/room/${encodeURIComponent(roomCode)}` && target !== `/room/${roomCode}`) {
        navigate(target, { replace });
        return true;
      }
      return false;
    },
    [roomCode, navigate],
  );

  const terminalError = useCallback(
    (code: string, credential: StoredSession): boolean => {
      if (invalidSessions.includes(code)) {
        contextSyncRequest.current?.abort();
        startRequest.current?.abort();
        leaveRequest.current?.abort();
        if (getSession(roomCode)?.participantToken === credential.participantToken)
          clearSession(roomCode);
        useLobbyStore.getState().reset();
        navigate(`/join/${roomCode}`, { replace: true });
        return true;
      }
      if (endedRooms.includes(code)) {
        contextSyncRequest.current?.abort();
        startRequest.current?.abort();
        leaveRequest.current?.abort();
        finished.current = true;
        setDialog(null);
        useLobbyStore.getState().reset();
        setView({ phase: 'error', code });
        return true;
      }
      return false;
    },
    [roomCode, navigate],
  );

  const syncContext = useCallback(
    async (credential: StoredSession) => {
      if (finished.current) return;
      contextSyncRequest.current?.abort();
      const controller = new AbortController();
      contextSyncRequest.current = controller;
      const revision = ++contextRevision.current;

      try {
        const ctx = await getContextState(roomCode, credential.participantToken, controller.signal);
        if (controller.signal.aborted || finished.current || revision !== contextRevision.current)
          return;
        setContextState(ctx);
        setContextLoadError(null);
        applyContextNavigation(ctx, true);
      } catch (cause) {
        if (controller.signal.aborted || finished.current || revision !== contextRevision.current)
          return;
        const code = cause instanceof ApiError ? cause.code : 'INTERNAL_ERROR';
        if (terminalError(code, credential)) return;
        setContextLoadError(getErrorMessage(code));
      } finally {
        if (contextSyncRequest.current === controller) {
          contextSyncRequest.current = null;
        }
      }
    },
    [roomCode, applyContextNavigation, terminalError],
  );

  useEffect(() => {
    const controller = new AbortController();
    const stored = getSession(roomCode);
    useLobbyStore.getState().reset();
    // Listen during the initial REST lookup too: another tab can Leave while it is pending.
    function storageChanged(event: StorageEvent) {
      if (
        !stored ||
        controller.signal.aborted ||
        finished.current ||
        (event.key !== null && event.key !== `swipeat:session:${roomCode}`)
      )
        return;
      const current = getSession(roomCode);
      if (current?.participantToken === stored.participantToken) return;
      finished.current = true;
      controller.abort();
      leaveRequest.current?.abort();
      startRequest.current?.abort();
      contextSyncRequest.current?.abort();
      setBusy(false);
      setDialog(null);
      useLobbyStore.getState().reset();
      navigate(current ? `/join/${roomCode}` : '/', { replace: true });
    }
    window.addEventListener('storage', storageChanged);
    if (!stored) navigate(`/join/${roomCode}`, { replace: true });
    else
      void Promise.allSettled([
        getLobby(roomCode, stored.participantToken, controller.signal),
        getContextState(roomCode, stored.participantToken, controller.signal),
      ])
        .then(([lobbyRes, contextRes]) => {
          if (controller.signal.aborted) return;
          const current = getSession(roomCode);
          if (current?.participantToken !== stored.participantToken) {
            navigate(current ? `/join/${roomCode}` : '/', { replace: true });
            return;
          }
          if (lobbyRes.status === 'rejected') {
            const cause = lobbyRes.reason;
            const code = cause instanceof ApiError ? cause.code : 'INTERNAL_ERROR';
            if (invalidSessions.includes(code)) {
              // A stale lookup must not clear a different session saved by another tab.
              if (getSession(roomCode)?.participantToken === stored.participantToken)
                clearSession(roomCode);
              navigate(`/join/${roomCode}`, { replace: true });
            } else setView({ phase: 'error', code });
            return;
          }
          if (contextRes.status === 'rejected') {
            const cause = contextRes.reason;
            const code = cause instanceof ApiError ? cause.code : 'INTERNAL_ERROR';
            if (invalidSessions.includes(code)) {
              if (getSession(roomCode)?.participantToken === stored.participantToken)
                clearSession(roomCode);
              navigate(`/join/${roomCode}`, { replace: true });
              return;
            }
            if (endedRooms.includes(code)) {
              setView({ phase: 'error', code });
              return;
            }
            setContextLoadError(getErrorMessage(code));
          }
          const snapshot = checkedState(lobbyRes.value, roomCode, stored);
          setSession(stored);
          useLobbyStore.getState().setState(snapshot);

          if (contextRes.status === 'fulfilled') {
            const ctx = contextRes.value;
            setContextState(ctx);
            setContextLoadError(null);
            if (applyContextNavigation(ctx, true)) return;
          }
          setView({ phase: 'ready' });
        })
        .catch((cause: unknown) => {
          if (controller.signal.aborted) return;
          const code = cause instanceof ApiError ? cause.code : 'INTERNAL_ERROR';
          if (invalidSessions.includes(code)) {
            // A stale lookup must not clear a different session saved by another tab.
            if (getSession(roomCode)?.participantToken === stored.participantToken)
              clearSession(roomCode);
            navigate(`/join/${roomCode}`, { replace: true });
          } else setView({ phase: 'error', code });
        });
    return () => {
      controller.abort();
      startRequest.current?.abort();
      contextSyncRequest.current?.abort();
      window.removeEventListener('storage', storageChanged);
      useLobbyStore.getState().reset();
    };
  }, [roomCode, attempt, navigate, applyContextNavigation]);

  useEffect(() => {
    if (view.phase !== 'ready' || !session) return;
    const credential = session;
    function end(code?: string) {
      if (finished.current) return;
      finished.current = true;
      leaveRequest.current?.abort();
      startRequest.current?.abort();
      contextSyncRequest.current?.abort();
      setBusy(false);
      setDialog(null);
      useLobbyStore.getState().reset();
      if (code && endedRooms.includes(code)) setView({ phase: 'error', code });
      else {
        if (getSession(roomCode)?.participantToken === credential.participantToken)
          clearSession(roomCode);
        navigate(code ? `/join/${roomCode}` : '/', { replace: true });
      }
    }
    const stop = env.useMock
      ? undefined
      : watchLobby({
          roomCode,
          session: credential,
          onState: (payload) => {
            if (finished.current) return;
            liveRevision.current++;
            useLobbyStore.getState().setState(payload);
          },
          onError: end,
          onSessionEnded: () => end(),
          onReconnecting: setReconnecting,
          onNotice: (event) => {
            if (!finished.current)
              setNotice({ message: 'code' in event ? getErrorMessage(event.code) : event.message });
          },
          onContextStarted: () => {
            void syncContext(credential);
          },
          onContextCancelled: () => {
            void syncContext(credential);
          },
          onSync: () => {
            void syncContext(credential);
          },
        });
    return () => {
      stop?.();
    };
  }, [view.phase, session, roomCode, navigate, syncContext]);

  useEffect(() => {
    if (!session || view.phase !== 'ready' || !env.useMock) return;
    const credential = session;
    function syncMock() {
      void syncContext(credential);
    }
    window.addEventListener('swipeat:mock:context-changed', syncMock);
    return () => {
      window.removeEventListener('swipeat:mock:context-changed', syncMock);
    };
  }, [session, view.phase, syncContext]);

  const expiresAt = state?.room.roomCode === roomCode ? state.room.expiresAt : undefined;
  useEffect(() => {
    if (view.phase !== 'ready' || !expiresAt) return;
    const deadline = Date.parse(expiresAt);
    let timer: ReturnType<typeof setTimeout>;
    function checkExpiry() {
      clearTimeout(timer);
      if (finished.current) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        finished.current = true;
        leaveRequest.current?.abort();
        startRequest.current?.abort();
        contextSyncRequest.current?.abort();
        setBusy(false);
        setDialog(null);
        useLobbyStore.getState().reset();
        setView({ phase: 'error', code: 'ROOM_EXPIRED' });
      } else timer = setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647));
    }
    // Background timers may be throttled; recheck as soon as the tab becomes visible.
    function visible() {
      if (document.visibilityState === 'visible') checkExpiry();
    }
    checkExpiry();
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [expiresAt, view.phase]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 5_000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(
    () => () => {
      leaveRequest.current?.abort();
      startRequest.current?.abort();
      contextSyncRequest.current?.abort();
      copyRequest.current++;
    },
    [],
  );

  async function refreshMembers(controller: AbortController, credential: StoredSession) {
    const revision = liveRevision.current;
    const payload = await getLobby(roomCode, credential.participantToken, controller.signal);
    if (controller.signal.aborted) return;
    const latest = useLobbyStore.getState().state;
    const snapshot = checkedState(
      revision !== liveRevision.current && latest ? latest : payload,
      roomCode,
      credential,
    );
    if (revision === liveRevision.current) useLobbyStore.getState().setState(snapshot);
    setDialog(modeFor(snapshot, credential.participantId));
    setSelected('');
    setRefreshRequired(false);
  }

  async function confirmLeave(refreshOnly = false) {
    if (!session || !dialog || leaveRequest.current) return;
    if (getSession(roomCode)?.participantToken !== session.participantToken) {
      navigate(`/join/${roomCode}`, { replace: true });
      return;
    }
    const snapshot = useLobbyStore.getState().state;
    if (!snapshot || snapshot.room.roomCode !== roomCode) return;
    const currentMode = modeFor(snapshot, session.participantId);
    if (!refreshOnly && currentMode !== dialogMode) {
      setDialog(currentMode);
      setSelected('');
      setLeaveError('Room membership changed. Please review your leave choice.');
      return;
    }
    if (
      !refreshOnly &&
      (refreshRequired ||
        (currentMode === 'transfer' &&
          !snapshot.participants.some(
            (person) =>
              person.participantId === selected &&
              person.participantId !== session.participantId &&
              person.connectionStatus === 'CONNECTED',
          )))
    )
      return;
    startRequest.current?.abort();
    contextSyncRequest.current?.abort();
    const controller = new AbortController();
    leaveRequest.current = controller;
    setDialog(currentMode);
    setBusy(true);
    setLeaveError(undefined);
    try {
      if (refreshOnly) await refreshMembers(controller, session);
      else {
        try {
          await leaveRoom(
            roomCode,
            session.participantToken,
            currentMode === 'transfer' ? selected : undefined,
            controller.signal,
          );
        } catch (cause) {
          if (!(cause instanceof ApiError && cause.code === 'INVALID_SESSION')) throw cause;
        }
        if (!controller.signal.aborted) {
          if (getSession(roomCode)?.participantToken === session.participantToken)
            clearSession(roomCode);
          useLobbyStore.getState().reset();
          navigate('/', { replace: true });
        }
      }
    } catch (cause) {
      if (controller.signal.aborted) return;
      const code = cause instanceof ApiError ? cause.code : 'INTERNAL_ERROR';
      if (terminalError(code, session)) return;
      setLeaveError(getErrorMessage(code));
      if (['NEW_HOST_REQUIRED', 'INVALID_NEW_HOST'].includes(code)) {
        setRefreshRequired(true);
        try {
          await refreshMembers(controller, session);
        } catch (refreshCause) {
          if (!controller.signal.aborted) {
            const refreshCode =
              refreshCause instanceof ApiError ? refreshCause.code : 'INTERNAL_ERROR';
            if (!terminalError(refreshCode, session)) setLeaveError(getErrorMessage(refreshCode));
          }
        }
      }
    } finally {
      if (leaveRequest.current === controller) {
        leaveRequest.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  async function copy(value: string, kind: 'code' | 'link') {
    if (copying) return;
    const request = ++copyRequest.current;
    setCopying(true);
    setCopyFeedback(undefined);
    try {
      if (typeof navigator.clipboard?.writeText !== 'function')
        throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(value);
      if (request === copyRequest.current)
        setCopyFeedback({ message: kind === 'code' ? 'Room code copied.' : 'Invite link copied.' });
    } catch {
      if (request === copyRequest.current)
        setCopyFeedback({
          message: 'Could not copy automatically. Select the value below and copy it.',
          value,
        });
    } finally {
      if (request === copyRequest.current) setCopying(false);
    }
  }

  async function handleStartContext() {
    if (!session || startingRef.current || isStartDisabled) return;
    startingRef.current = true;
    setStarting(true);
    setStartError(undefined);
    const controller = new AbortController();
    startRequest.current = controller;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort('TIMEOUT');
    }, 10_000);
    try {
      const result = await startContext(roomCode, session.participantToken, controller.signal);
      clearTimeout(timeout);
      if (controller.signal.aborted || finished.current) return;
      setContextState(result);
      applyContextNavigation(result, true);
    } catch (cause) {
      clearTimeout(timeout);
      if (controller.signal.aborted) {
        if (controller.signal.reason === 'TIMEOUT' && !finished.current) {
          setStartError(getErrorMessage('NETWORK_ERROR'));
        }
        return;
      }
      const code = cause instanceof ApiError ? cause.code : 'INTERNAL_ERROR';
      if (invalidSessions.concat(endedRooms).includes(code)) {
        terminalError(code, session);
      } else {
        setStartError(getErrorMessage(code));
      }
    } finally {
      clearTimeout(timeout);
      if (startRequest.current === controller) {
        startRequest.current = null;
        startingRef.current = false;
        if (!controller.signal.aborted || timedOut) setStarting(false);
      }
    }
  }

  if (view.phase === 'error')
    return (
      <RoomErrorState
        code={view.code}
        fallbackTitle="Unable to load lobby"
        onRetry={
          endedRooms.includes(view.code)
            ? undefined
            : () => {
                setView({ phase: 'loading' });
                setAttempt((value) => value + 1);
              }
        }
      />
    );
  const ready = view.phase === 'ready' && state?.room.roomCode === roomCode && session;
  const me = ready
    ? state.participants.find((person) => person.participantId === session.participantId)
    : undefined;
  const candidates = ready
    ? state.participants.filter(
        (person) =>
          person.participantId !== session.participantId && person.connectionStatus === 'CONNECTED',
      )
    : [];
  const isSessionInProgress = Boolean(
    contextState?.round &&
    !contextState.me.inRound &&
    ['COLLECTING', 'GENERATING', 'NO_MATCH'].includes(contextState.round.phase),
  );
  const isRoundCompleted = Boolean(
    contextState?.round?.phase === 'DECK_READY' && !contextState.me.inRound,
  );
  const participantCount = state?.participants.length ?? 0;
  const entryState = getEntryState(participantCount, contextState, isSessionInProgress);
  const isHost = me?.role === 'HOST';
  const isStartDisabled =
    !contextState ||
    participantCount < 3 ||
    reconnecting ||
    entryState === 'in-progress' ||
    entryState === 'completed';
  const startReason =
    participantCount < 3
      ? 'At least 3 participants are required to start context collection.'
      : undefined;

  return (
    <section
      className="flex min-h-[calc(100dvh-6.5rem)] flex-col gap-6"
      aria-labelledby="lobby-title"
    >
      <h1 id="lobby-title" className="sr-only">
        Lobby
      </h1>
      {!ready ? (
        <p role="status" className="text-sm text-muted">
          Loading lobby…
        </p>
      ) : (
        <>
          {reconnecting && (
            <p role="status" className="rounded-xl border border-line bg-brand-50 p-3 text-sm">
              Reconnecting… Your room membership is kept briefly while we reconnect.
            </p>
          )}
          {notice && (
            <p role="status" className="rounded-xl border border-line bg-brand-50 p-3 text-sm">
              {notice.message}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-2xl font-extrabold tracking-tight">
              Room <span className="font-mono text-3xl tracking-wider">{state.room.roomCode}</span>
            </p>
            <span
              data-testid="context-entry-badge"
              data-state={entryState}
              className={`rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider ${entryBadgeStyle(entryState)}`}
            >
              {entryBadgeLabel(entryState)}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              className={secondary}
              disabled={copying}
              onClick={() => void copy(state.room.roomCode, 'code')}
            >
              Copy code
            </button>
            <button
              type="button"
              className={secondary}
              disabled={copying}
              onClick={() => void copy(state.room.shareUrl, 'link')}
            >
              Copy invite link
            </button>
          </div>
          {copyFeedback && (
            <div className="space-y-2 rounded-xl border border-line bg-brand-50 p-3 text-sm">
              <p role="status">{copyFeedback.message}</p>
              {copyFeedback.value && (
                <label className="block space-y-2">
                  Value to copy
                  <input
                    readOnly
                    value={copyFeedback.value}
                    onFocus={(event) => event.target.select()}
                    className="min-h-12 w-full min-w-0 rounded-lg border border-line bg-field p-2 focus-visible:outline-2 focus-visible:outline-brand-800"
                  />
                </label>
              )}
            </div>
          )}
          <div className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
              Reference point
            </h2>
            <p className="rounded-xl border border-line bg-field px-4 py-3 text-sm break-words">
              {state.room.referencePoint.label}
            </p>
          </div>
          <div className="space-y-3">
            <h2 className="text-lg font-bold">
              Participants ({state.room.participantCount}/{state.room.maxParticipants})
            </h2>
            <ul aria-label="Participants" className="divide-y divide-line">
              {state.participants.map((person) => (
                <li
                  key={person.participantId}
                  className={`flex min-h-14 flex-wrap items-center gap-2 py-3 ${person.connectionStatus === 'GRACE_PERIOD' ? 'text-muted' : ''}`}
                >
                  <span className="min-w-0 break-words">{person.nickname}</span>
                  {person.participantId === session.participantId && (
                    <span className="text-sm font-semibold text-accent-700">(you)</span>
                  )}
                  {person.role === 'HOST' && (
                    <span className="rounded bg-brand-100 px-2 py-1 text-xs font-bold text-brand-800">
                      Host
                    </span>
                  )}
                  {person.connectionStatus === 'GRACE_PERIOD' && (
                    <span className="text-sm">Reconnecting…</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <p className="text-sm text-muted italic">
            {state.room.participantCount >= state.room.maxParticipants
              ? 'Room is full.'
              : 'Waiting for participants…'}
          </p>
          <div className="space-y-3 mt-auto">
            {contextLoadError && (
              <div
                role="alert"
                data-testid="context-load-error"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-brand-50 p-3 text-sm text-danger-600"
              >
                <span>Could not load context state: {contextLoadError}</span>
                <button
                  type="button"
                  className="font-semibold underline hover:no-underline focus-visible:outline-2 focus-visible:outline-brand-800"
                  onClick={() => {
                    if (session) void syncContext(session);
                  }}
                >
                  Retry
                </button>
              </div>
            )}
            {isSessionInProgress ? (
              <div
                data-testid="session-in-progress"
                className="space-y-3 rounded-2xl border border-line bg-brand-50 p-4"
              >
                <div>
                  <h2 className="text-lg font-bold">Session in progress</h2>
                  <p className="text-sm text-muted">
                    A round is in progress – you will join the next one.
                  </p>
                </div>
                {isHost && (
                  <Link
                    to={`/room/${roomCode}/status?view=true`}
                    data-testid="view-group-status-button"
                    className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-brand-500 px-4 py-3 font-semibold text-on-brand hover:bg-brand-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"
                  >
                    View Group Status
                  </Link>
                )}
              </div>
            ) : isRoundCompleted ? (
              <div
                data-testid="round-completed"
                className="space-y-3 rounded-2xl border border-line bg-brand-50 p-4"
              >
                <div>
                  <h2 className="text-lg font-bold">Round completed</h2>
                  <p className="text-sm text-muted">
                    Round completed – you will join the next one.
                  </p>
                </div>
                {isHost && (
                  <Link
                    to={`/room/${roomCode}/status?view=true`}
                    data-testid="view-group-status-button"
                    className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-brand-500 px-4 py-3 font-semibold text-on-brand hover:bg-brand-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"
                  >
                    View Group Status
                  </Link>
                )}
              </div>
            ) : isHost ? (
              <div className="space-y-2">
                <button
                  type="button"
                  data-testid="start-context-button"
                  disabled={isStartDisabled || starting}
                  aria-describedby={
                    isStartDisabled && startReason ? 'start-context-reason' : undefined
                  }
                  onClick={() => void handleStartContext()}
                  className="min-h-12 w-full rounded-xl bg-brand-500 px-4 py-3 font-semibold text-on-brand hover:bg-brand-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-60"
                >
                  {starting ? 'Starting context collection…' : 'Start Context Collection'}
                </button>
                {isStartDisabled && startReason && (
                  <p id="start-context-reason" role="status" className="text-sm text-muted">
                    {startReason}
                  </p>
                )}
                {startError && (
                  <p role="alert" className="text-sm text-danger-600">
                    {startError}
                  </p>
                )}
              </div>
            ) : (
              <p
                role="status"
                data-testid="guest-waiting-message"
                className="rounded-xl border border-line bg-field px-4 py-3 text-sm text-muted"
              >
                Waiting for the host to start context collection…
              </p>
            )}
          </div>
          <button
            type="button"
            className={`${secondary} w-full`}
            disabled={!me}
            onClick={() => {
              setDialog(modeFor(state, session.participantId));
              setSelected('');
              setLeaveError(undefined);
              setRefreshRequired(false);
            }}
          >
            Leave room
          </button>
          {dialogMode && (
            <LeaveRoomDialog
              mode={dialogMode}
              candidates={candidates}
              selected={selected}
              onSelect={setSelected}
              busy={busy}
              error={
                leaveError ??
                (dialogMode !== dialog
                  ? 'Room membership changed. Please review your leave choice.'
                  : undefined)
              }
              refreshRequired={refreshRequired}
              onRefresh={() => void confirmLeave(true)}
              onConfirm={() => void confirmLeave()}
              onCancel={() => {
                if (!busy) setDialog(null);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
