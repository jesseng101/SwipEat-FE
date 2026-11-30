import { ApiError } from '../api/client';
import { getVoting, getVotingStatus } from '../api/voting';
import { votingStatusSchema, votingTerminatedSchema } from '../api/voting-schemas';
import { getLobby } from '../api/rooms';
import { env } from '../config/env';
import { useVotingStore, type VotingStore } from '../stores/voting';
import { clearSession, getSession, type StoredSession } from './session';
import type { LobbySocket } from './socket';
import { votingErrorState } from './voting-errors';
import { watchVotingDraft } from './voting-draft-sync';
import { clearVoteDrafts, shouldDeleteDraftAfterFailure } from './vote-draft';

interface Options {
  scopeId?: string;
  roomCode: string;
  session: StoredSession;
  store?: VotingStore;
  useMock?: boolean;
  socket?: LobbySocket;
  onWaiting?: () => void;
  onRoundEnded?: () => void;
  /** Called for every voting:terminated of the current round, after the store was updated. */
  onTerminated?: (reason: string) => void;
  onSessionEnded?: () => void;
}
/** One scoped observer; events are hints, REST verifies entry/eligibility on recovery. */
export function watchVoting({
  scopeId,
  roomCode,
  session,
  store = useVotingStore,
  useMock = env.useMock,
  socket,
  onWaiting,
  onRoundEnded,
  onTerminated,
  onSessionEnded,
}: Options) {
  const scope = { id: scopeId, roomCode, participantId: session.participantId };
  store.getState().activate(scope);
  let stopped = false,
    revision = 0,
    controller: AbortController | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let expiresAt: number | undefined;
  let lastSyncedAt: number | undefined;
  const own = () => !stopped && store.getState().scope === scope;
  const stopDraft = watchVotingDraft(store, scope, () => {
    const current = getSession(roomCode);
    return (
      current?.participantId === session.participantId &&
      current.participantToken === session.participantToken
    );
  });
  function valid() {
    if (!own()) return false;
    const current = getSession(roomCode);
    if (
      current?.participantId === session.participantId &&
      current.participantToken === session.participantToken
    )
      return true;
    store.getState().terminate(scope, 'INVALID_SESSION');
    controller?.abort();
    if (!current) onSessionEnded?.();
    return false;
  }
  function deadline() {
    clearTimeout(expiry);
    if (!valid() || expiresAt === undefined) return;
    if (expiresAt <= Date.now()) store.getState().terminate(scope, 'ROOM_EXPIRED');
    else expiry = setTimeout(deadline, Math.min(expiresAt - Date.now(), 2_147_483_647));
  }
  function report(code: string, httpStatus?: number) {
    if (!own()) return;
    if (code === 'ROUND_NOT_READY') {
      if (store.getState().phase === 'SUBMITTED') return;
      if (!store.getState().entry && onWaiting) {
        onWaiting();
        return;
      }
    }
    if (onRoundEnded && ['ROUND_NOT_VOTING', 'ROUND_NOT_READY'].includes(code)) {
      onRoundEnded();
      return;
    }
    if (shouldDeleteDraftAfterFailure(httpStatus)) clearVoteDrafts(scope.participantId);
    if (votingErrorState(code) === 'TERMINATED') {
      store.getState().terminate(scope, code);
      if (code === 'NOT_ROUND_PARTICIPANT') onWaiting?.();
    } else if (httpStatus === 401) {
      // Whatever the code, a 401 means the session is gone for good.
      store.getState().terminate(scope, 'INVALID_SESSION');
    } else store.getState().fail(scope, code, httpStatus);
  }
  async function refresh() {
    if (
      !valid() ||
      ['TERMINATED', 'ROUND_RECONCILING', 'ROUND_ENDED'].includes(store.getState().phase)
    )
      return;
    controller?.abort();
    const request = new AbortController();
    controller = request;
    const stamp = ++revision;
    store.getState().setConnection(scope, false, true);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      request.abort();
    }, 10_000);
    try {
      const [entry, status, lobby] = await Promise.all([
        getVoting(roomCode, session.participantToken, request.signal),
        getVotingStatus(roomCode, session.participantToken, request.signal),
        getLobby(roomCode, session.participantToken, request.signal),
      ]);
      if (request.signal.aborted || !valid() || stamp !== revision) return;
      if (
        entry.me.participantId !== session.participantId ||
        status.roundId !== entry.roundId ||
        lobby.room.roomCode !== roomCode ||
        !lobby.participants.some((p) => p.participantId === session.participantId)
      ) {
        report('INVALID_RESPONSE');
        return;
      }
      if (lobby.room.status !== 'ACTIVE') {
        report(`ROOM_${lobby.room.status}`);
        return;
      }
      expiresAt = Date.parse(lobby.room.expiresAt);
      deadline();
      if (store.getState().phase === 'TERMINATED') return;
      store.getState().recover(scope, entry, status);
      lastSyncedAt = Date.now();
    } catch (error) {
      if (valid() && stamp === revision && (!request.signal.aborted || timedOut))
        report(
          timedOut ? 'NETWORK_ERROR' : error instanceof ApiError ? error.code : 'INTERNAL_ERROR',
          error instanceof ApiError ? error.status : undefined,
        );
    } finally {
      clearTimeout(timer);
      request.abort();
      if (controller === request) {
        controller = undefined;
        if (own())
          store
            .getState()
            .setConnection(scope, Boolean(!useMock && socket && !socket.connected), false);
      }
    }
  }
  function statusChanged(payload: unknown) {
    if (!valid()) return;
    const parsed = votingStatusSchema.safeParse(payload);
    if (!parsed.success) {
      report('INVALID_RESPONSE');
      return;
    }
    store.getState().status(scope, parsed.data);
  }
  function terminated(payload: unknown) {
    if (!valid()) return;
    const parsed = votingTerminatedSchema.safeParse(payload);
    if (!parsed.success) {
      report('INVALID_RESPONSE');
      return;
    }
    if (parsed.data.roundId === store.getState().entry?.roundId) {
      const { reason } = parsed.data;
      if (onRoundEnded && ['ROUND_ADVANCED', 'ROUND_CANCELLED'].includes(reason)) {
        controller?.abort();
        revision++;
        onRoundEnded();
        return;
      }
      // The round moved on to Epic 4: an accepted ballot stays accepted (BR-18), so a
      // Submitted voter keeps the Submitted/Waiting view instead of a terminal screen.
      const keepSubmitted = reason === 'ROUND_ADVANCED' && store.getState().phase === 'SUBMITTED';
      if (!keepSubmitted) {
        controller?.abort();
        store.getState().terminate(scope, reason);
      }
      if (reason === 'ROUND_CANCELLED') onWaiting?.();
      onTerminated?.(reason);
    }
  }
  function closed(payload: unknown) {
    if (
      valid() &&
      typeof payload === 'object' &&
      payload !== null &&
      'roomCode' in payload &&
      payload.roomCode === roomCode
    )
      report('ROOM_CLOSED');
  }
  function expired(payload: unknown) {
    if (
      valid() &&
      typeof payload === 'object' &&
      payload !== null &&
      'roomCode' in payload &&
      payload.roomCode === roomCode
    )
      report('ROOM_EXPIRED');
  }
  function ended() {
    if (own()) {
      controller?.abort();
      if (getSession(roomCode)?.participantToken === session.participantToken)
        clearSession(roomCode);
      store.getState().terminate(scope, 'INVALID_SESSION');
      onSessionEnded?.();
    }
  }
  function disconnected() {
    if (valid()) {
      revision++;
      controller?.abort();
      store.getState().setConnection(scope, true, false);
    }
  }
  function connected() {
    void refresh();
  }
  function connectionError() {
    if (valid()) store.getState().setConnection(scope, true, false);
  }
  function invalidated() {
    if (useMock) void refresh();
  }
  function storage(event: StorageEvent) {
    if (event.key === null || event.key === `swipeat:session:${roomCode}`) {
      valid();
      return;
    }
    if (
      useMock &&
      ['swipeat:mock:ballots:v1', 'swipeat:mock:context:v1', 'swipeat:mock:rooms:v1'].includes(
        event.key ?? '',
      )
    )
      void refresh();
  }
  function visible() {
    if (document.visibilityState === 'visible') {
      deadline();
      if (
        !controller &&
        (store.getState().reconnecting ||
          lastSyncedAt === undefined ||
          Date.now() - lastSyncedAt >= 30_000)
      )
        void refresh();
    }
  }
  function hostChanged() {
    void refresh();
  }
  if (!useMock && socket) {
    socket.on('vote:status-changed', statusChanged);
    socket.on('voting:terminated', terminated);
    socket.on('room:closed', closed);
    socket.on('room:expired', expired);
    socket.on('session:ended', ended);
    socket.on('connect', connected);
    socket.on('disconnect', disconnected);
    socket.on('connect_error', connectionError);
    socket.on('context:status-changed', hostChanged);
    if (!socket.connected) socket.connect();
  }
  window.addEventListener('storage', storage);
  document.addEventListener('visibilitychange', visible);
  if (useMock) {
    window.addEventListener('swipeat:mock:voting-changed', invalidated);
    window.addEventListener('swipeat:mock:context-changed', invalidated);
  }
  void refresh();
  return {
    refresh,
    suspend() {
      revision++;
      controller?.abort();
    },
    scope,
    stop() {
      if (stopped) return;
      // Explicit Leave clears the room session before route unmount; ordinary
      // navigation/refresh keeps it and must retain the unfinished draft.
      if (
        store.getState().scope === scope &&
        getSession(roomCode)?.participantToken !== session.participantToken
      )
        clearVoteDrafts(scope.participantId);
      stopped = true;
      stopDraft();
      revision++;
      controller?.abort();
      clearTimeout(expiry);
      window.removeEventListener('storage', storage);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('swipeat:mock:voting-changed', invalidated);
      window.removeEventListener('swipeat:mock:context-changed', invalidated);
      if (socket && !useMock) {
        socket.off('vote:status-changed', statusChanged);
        socket.off('voting:terminated', terminated);
        socket.off('room:closed', closed);
        socket.off('room:expired', expired);
        socket.off('session:ended', ended);
        socket.off('connect', connected);
        socket.off('disconnect', disconnected);
        socket.off('connect_error', connectionError);
        socket.off('context:status-changed', hostChanged);
      }
      // Transport belongs to RoomConnectionBoundary, not this observer.
      if (store.getState().scope === scope) store.getState().reset();
    },
  };
}
