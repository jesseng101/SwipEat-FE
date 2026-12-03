import { z } from 'zod';

import { ApiError } from '../api/client';
import { getContextState } from '../api/context';
import {
  contextStartedSchema,
  contextStatusChangedSchema,
  deckFailedSchema,
  deckResponseSchema,
  roundEventSchema,
  savedCriteriaResponseSchema,
} from '../api/context-schemas';
import { getLobby } from '../api/rooms';
import { lobbyStateDtoSchema } from '../api/schemas';
import type { ContextServerToClientEvents, LobbyStateDto } from '../api/types';
import { env } from '../config/env';
import { useContextStore, type ContextStore } from '../stores/context';
import { isGenerationFailure, type GenerationFailureCode } from './errors';
import { clearSession, getSession, type StoredSession } from './session';
import { connectLobby, type LobbySocket } from './socket';

const terminal = ['INVALID_SESSION', 'NOT_A_PARTICIPANT', 'ROOM_CLOSED', 'ROOM_EXPIRED'];
const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
const roomEventSchema = z.object({ roomCode: z.string() });
const endedSchema = z.object({ reason: z.literal('LEFT') });
interface Options {
  roomCode: string;
  session: StoredSession;
  store?: ContextStore;
  useMock?: boolean;
  /** T11 may share the Lobby's socket. An observer never disconnects an injected socket. */
  socket?: LobbySocket;
  socketFactory?: (token: string) => LobbySocket;
  isReconnecting?: () => boolean;
  /** Lobby already has a membership observer; its round events recover context separately. */
  observeLobby?: boolean;
  onLobbyState?: (state: LobbyStateDto) => void;
  onTerminal: (code: string) => void;
  onSessionEnded: () => void;
}

/** Events invalidate REST state: recovery verifies membership and keeps private data room-scoped. */
export function watchContext(options: Options) {
  const {
    roomCode,
    session,
    store = useContextStore,
    useMock = env.useMock,
    onTerminal,
    onSessionEnded,
  } = options;
  const scope = { roomCode, participantId: session.participantId };
  store.getState().activate(scope);
  store.getState().setReconnecting(options.isReconnecting?.() ?? false);
  const socket = useMock
    ? null
    : (options.socket ?? (options.socketFactory ?? connectLobby)(session.participantToken));
  let stopped = false;
  let revision = 0;
  let controller: AbortController | undefined;
  let requestTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let backgroundTimer: ReturnType<typeof setTimeout> | undefined;
  let backgroundPending = false;
  let backgroundFailures = 0;
  let deadline: number | undefined;
  let failedRound: number | undefined;
  /** Which generation failure the round is in (GENERATION_FAILED or CATALOG_UNAVAILABLE). */
  let failedCode: GenerationFailureCode = 'GENERATION_FAILED';

  function stop() {
    if (stopped) return;
    stopped = true;
    controller?.abort();
    clearTimeout(requestTimer);
    clearTimeout(retryTimer);
    clearTimeout(expiryTimer);
    clearTimeout(backgroundTimer);
    window.removeEventListener('storage', storageChanged);
    window.removeEventListener('swipeat:mock:context-changed', invalidated);
    document.removeEventListener('visibilitychange', visible);
    if (socket) {
      socket.off('connect', connected);
      socket.off('disconnect', disconnected);
      socket.off('connect_error', connectionError);
      socket.off('session:ended', sessionEnded);
      socket.off('room:closed', roomClosed);
      socket.off('room:expired', roomExpired);
      socket.off('lobby:state', lobbyChanged);
      for (const [event, listener] of handlers) socket.off(event, listener);
      if (!options.socket && !options.socketFactory) socket.disconnect();
    }
  }
  function end(code?: string) {
    if (stopped || store.getState().scope !== scope) return;
    stop();
    store.getState().activate(scope);
    if (!code || ['INVALID_SESSION', 'NOT_A_PARTICIPANT'].includes(code)) {
      if (getSession(roomCode)?.participantToken === session.participantToken)
        clearSession(roomCode);
    }
    if (code) {
      store.getState().setError(code);
      onTerminal(code);
    } else onSessionEnded();
  }
  function current() {
    if (stopped || store.getState().scope !== scope) return false;
    const stored = getSession(roomCode);
    if (
      stored?.participantId === session.participantId &&
      stored.participantToken === session.participantToken
    )
      return true;
    end(stored ? 'INVALID_SESSION' : undefined);
    return false;
  }
  function report(code: string) {
    if (!current()) return;
    if (
      isGenerationFailure(code) &&
      ['COLLECTING', 'GENERATING'].includes(store.getState().state?.round?.phase ?? '')
    ) {
      failedRound = store.getState().state?.round?.roundNo;
      failedCode = code;
    }
    if (terminal.includes(code)) end(code);
    else store.getState().setError(code);
  }
  function checkExpiry() {
    clearTimeout(expiryTimer);
    if (!current() || deadline === undefined) return;
    const remaining = deadline - Date.now();
    if (remaining <= 0) end('ROOM_EXPIRED');
    else expiryTimer = setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647));
  }
  async function refresh(background = false) {
    if (!current()) return;
    // Presence updates must neither interrupt recovery nor lock an editable form.
    if (background && (controller || store.getState().reconnecting)) {
      backgroundPending = true;
      return;
    }
    if (!background) {
      clearTimeout(backgroundTimer);
      backgroundTimer = undefined;
      backgroundPending = false;
      backgroundFailures = 0;
    }
    controller?.abort();
    clearTimeout(requestTimer);
    const request = new AbortController();
    controller = request;
    if (!background) store.getState().setRecovering(true);
    const stamp = revision;
    let timedOut = false;
    let backgroundDelay = 250;
    const timer = setTimeout(() => {
      timedOut = true;
      request.abort();
    }, 10_000);
    requestTimer = timer;
    try {
      const [state, lobby] = await Promise.all([
        getContextState(roomCode, session.participantToken, request.signal),
        getLobby(roomCode, session.participantToken, request.signal),
      ]);
      if (request.signal.aborted || !current() || stamp !== revision) return;
      if (
        state.me.participantId !== session.participantId ||
        lobby.room.roomCode !== roomCode ||
        !lobby.participants.some((p) => p.participantId === session.participantId)
      ) {
        report('INVALID_RESPONSE');
        return;
      }
      if (lobby.room.status !== 'ACTIVE') {
        end(`ROOM_${lobby.room.status}`);
        return;
      }
      deadline = Date.parse(lobby.room.expiresAt);
      checkExpiry();
      if (!current()) return;
      backgroundFailures = 0;
      options.onLobbyState?.(lobby);
      store.getState().recover(scope, state);
      if (state.round?.phase !== 'COLLECTING' || state.round.roundNo !== failedRound)
        failedRound = undefined;
      if (failedRound !== undefined) store.getState().setError(failedCode);
    } catch (cause) {
      if ((!request.signal.aborted || timedOut) && current() && stamp === revision) {
        const code = timedOut
          ? 'NETWORK_ERROR'
          : cause instanceof ApiError
            ? cause.code
            : 'INTERNAL_ERROR';
        const retryable = ['NETWORK_ERROR', 'INTERNAL_ERROR', 'HTTP_ERROR'].includes(code);
        if (background && retryable) {
          backgroundFailures++;
          clearTimeout(backgroundTimer);
          backgroundTimer = undefined;
          // Keep a trusted, editable snapshot through a brief unrequested read failure.
          // A bounded backoff avoids an endless retry loop; terminal errors never wait.
          backgroundPending = backgroundFailures < 3;
          backgroundDelay = 1000 * 2 ** (backgroundFailures - 1);
          if (!backgroundPending) report(code);
        } else report(code);
      }
    } finally {
      // Promise.all may reject while its sibling request is still pending.
      request.abort();
      clearTimeout(timer);
      if (controller === request) {
        controller = undefined;
        if (!stopped && store.getState().scope === scope) store.getState().setRecovering(false);
        if (backgroundPending) scheduleBackground(backgroundDelay);
      }
    }
  }
  function resync() {
    revision++;
    void refresh();
  }
  function scheduleBackground(delay = 250) {
    backgroundPending = true;
    if (stopped || backgroundTimer) return;
    // Coalesce Lobby and context presence events. Events arriving during an active
    // request queue one follow-up instead of aborting it repeatedly under churn.
    backgroundTimer = setTimeout(() => {
      backgroundTimer = undefined;
      if (!current() || controller || store.getState().reconnecting) return;
      backgroundPending = false;
      revision++;
      void refresh(true);
    }, delay);
  }
  function accept<T>(
    schema: z.ZodType<T>,
    payload: unknown,
    round: (value: T) => number | undefined,
    onAccepted?: (value: T) => void,
    background?: (value: T) => boolean,
  ) {
    if (!current()) return;
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      report('INVALID_RESPONSE');
      return;
    }
    const incoming = round(parsed.data);
    const active = store.getState().state?.round?.roundNo;
    if (incoming !== undefined && active !== undefined && incoming < active) return;
    onAccepted?.(parsed.data);
    if (background?.(parsed.data)) scheduleBackground();
    else resync();
  }
  const handlers: [keyof ContextServerToClientEvents, (payload: unknown) => void][] = [
    ['context:started', (p) => accept(contextStartedSchema, p, (v) => v.status.round.roundNo)],
    [
      'context:status-changed',
      (p) =>
        accept(
          contextStatusChangedSchema,
          p,
          (v) => v.status.round.roundNo,
          undefined,
          (v) => {
            const live = store.getState().state;
            const mine = v.status.participants.find(
              (p) => p.participantId === session.participantId,
            );
            const presence = ['PARTICIPANT_DISCONNECTED', 'PARTICIPANT_RECONNECTED'].includes(
              v.lastEvent.type,
            );
            const othersCriteria =
              ['CRITERIA_SAVED', 'CRITERIA_SUBMITTED'].includes(v.lastEvent.type) &&
              v.lastEvent.participantId !== undefined &&
              v.lastEvent.participantId !== session.participantId;
            return (
              (presence || othersCriteria) &&
              live?.round?.roundNo === v.status.round.roundNo &&
              live.round.phase === v.status.round.phase &&
              live.me.inRound === Boolean(mine) &&
              (!mine || mine.role === live.me.role)
            );
          },
        ),
    ],
    [
      'context:cancelled',
      (p) =>
        accept(
          roundEventSchema,
          p,
          (v) => v.roundNo,
          (value) => {
            store.getState().confirmCancelled(scope, value.roundNo);
          },
        ),
    ],
    // This payload has no roundNo: never apply it directly to the currently displayed round.
    ['criteria:updated', (p) => accept(savedCriteriaResponseSchema, p, () => undefined)],
    [
      'deck:generating',
      (p) => {
        accept(
          roundEventSchema,
          p,
          (v) => v.roundNo,
          (value) => {
            failedRound = undefined;
            store.getState().markGenerating(scope, value.roundNo);
          },
        );
      },
    ],
    ['deck:ready', (p) => accept(deckResponseSchema, p, (v) => v.deck.roundNo)],
    ['deck:no-match', (p) => accept(contextStartedSchema, p, (v) => v.status.round.roundNo)],
    [
      'deck:failed',
      (p) => {
        const parsed = deckFailedSchema.safeParse(p);
        const active = store.getState().state?.round?.roundNo;
        if (
          parsed.success &&
          current() &&
          (active === undefined || parsed.data.roundNo === active)
        ) {
          failedRound = parsed.data.roundNo;
          failedCode = parsed.data.error.code;
          resync();
          store.getState().setError(parsed.data.error.code);
        } else if (!parsed.success) report('INVALID_RESPONSE');
      },
    ],
  ];
  function retryConnection() {
    if (!socket || options.socket || stopped || socket.active || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (current()) socket.connect();
    }, 2_000);
  }
  function connected() {
    if (!current()) return;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    store.getState().setReconnecting(false);
    resync();
  }
  function disconnected() {
    if (!current()) return;
    revision++;
    controller?.abort();
    store.getState().setReconnecting(true);
    retryConnection();
  }
  function connectionError(cause: unknown) {
    if (!current()) return;
    const parsed = errorSchema.safeParse(
      typeof cause === 'object' && cause !== null && 'data' in cause ? cause.data : null,
    );
    if (parsed.success) report(parsed.data.error.code);
    if (!stopped) {
      store.getState().setReconnecting(true);
      retryConnection();
    }
  }
  function sessionEnded(payload: unknown) {
    if (!endedSchema.safeParse(payload).success) return;
    const stored = getSession(roomCode);
    end(
      stored && stored.participantToken !== session.participantToken
        ? 'INVALID_SESSION'
        : undefined,
    );
  }
  function roomEnded(payload: unknown, code: string) {
    const parsed = roomEventSchema.safeParse(payload);
    if (parsed.success && parsed.data.roomCode === roomCode && current()) end(code);
  }
  function roomClosed(payload: unknown) {
    roomEnded(payload, 'ROOM_CLOSED');
  }
  function roomExpired(payload: unknown) {
    roomEnded(payload, 'ROOM_EXPIRED');
  }
  function lobbyChanged(payload: unknown) {
    if (!current()) return;
    const parsed = lobbyStateDtoSchema.safeParse(payload);
    if (!parsed.success) report('INVALID_RESPONSE');
    else if (parsed.data.room.roomCode === roomCode) scheduleBackground();
  }
  function mockFeedback() {
    // Local mock metadata emulates deck:failed; it is never an API response or criteria payload.
    try {
      const raw: unknown = JSON.parse(
        window.localStorage.getItem('swipeat:mock:context:v1') ?? '{}',
      );
      const parsed = z
        .object({
          [roomCode]: z
            .object({
              roundNo: z.number().int().positive(),
              phase: z.string(),
              lastFailure: z.literal('GENERATION_FAILED').nullable().optional(),
            })
            .optional(),
        })
        .safeParse(raw);
      const round = parsed.success ? parsed.data[roomCode] : undefined;
      if (!round || !current()) return;
      const active = store.getState().state?.round?.roundNo;
      if (active !== undefined && round.roundNo < active) return;
      if (round.phase === 'GENERATING') {
        failedRound = undefined;
        store.getState().markGenerating(scope, round.roundNo);
      } else if (round.phase === 'COLLECTING' && round.lastFailure === 'GENERATION_FAILED') {
        failedRound = round.roundNo;
        failedCode = 'GENERATION_FAILED';
      }
    } catch {
      // Unavailable/malformed mock storage is handled by normal REST recovery.
    }
  }
  function invalidated() {
    if (useMock) {
      mockFeedback();
      resync();
    }
  }
  function storageChanged(event: StorageEvent) {
    if (event.key === null || event.key === `swipeat:session:${roomCode}`) {
      current();
      return;
    }
    if (useMock && ['swipeat:mock:context:v1', 'swipeat:mock:rooms:v1'].includes(event.key)) {
      mockFeedback();
      resync();
    }
  }
  function visible() {
    if (document.visibilityState === 'visible') {
      checkExpiry();
      resync();
    }
  }

  window.addEventListener('storage', storageChanged);
  document.addEventListener('visibilitychange', visible);
  if (useMock) window.addEventListener('swipeat:mock:context-changed', invalidated);
  if (socket) {
    for (const [event, listener] of handlers) socket.on(event, listener);
    socket.on('connect', connected);
    socket.on('disconnect', disconnected);
    socket.on('connect_error', connectionError);
    socket.on('session:ended', sessionEnded);
    socket.on('room:closed', roomClosed);
    socket.on('room:expired', roomExpired);
    if (options.observeLobby !== false) socket.on('lobby:state', lobbyChanged);
    if (!options.socket) socket.connect();
  }
  if (useMock) mockFeedback();
  void refresh();
  return {
    refresh: () => refresh(),
    reportError: report,
    stop: () => {
      stop();
      if (store.getState().scope === scope) store.getState().reset();
    },
  };
}
