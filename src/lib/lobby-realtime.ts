import { z } from 'zod';
import { ApiError } from '../api/client';
import { contextStartedSchema, roundEventSchema } from '../api/context-schemas';
import { getLobby } from '../api/rooms';
import { lobbyStateDtoSchema } from '../api/schemas';
import type { ContextStatusDto, LobbyStateDto } from '../api/types';
import { getSession } from './session';
import type { StoredSession } from './session';
import { connectLobby, type LobbySocket } from './socket';

const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
const roomEventSchema = z.object({ roomCode: z.string() });
const endedSchema = z.object({ reason: z.literal('LEFT') });
const terminalCodes = ['INVALID_SESSION', 'NOT_A_PARTICIPANT', 'ROOM_CLOSED', 'ROOM_EXPIRED'];

interface Options {
  /** The room route owns this transport across Lobby/context navigation. */
  socketFactory?: (token: string) => LobbySocket;
  roomCode: string;
  session: StoredSession;
  onState: (state: LobbyStateDto) => void;
  onError: (code: string) => void;
  onSessionEnded: () => void;
  onReconnecting: (reconnecting: boolean) => void;
  onNotice: (notice: { message: string } | { code: string }) => void;
  onContextStarted?: (payload: { status: ContextStatusDto }) => void;
  onContextCancelled?: (payload: { roundNo: number }) => void;
  onSync?: () => void;
}

function eventMessage(state: LobbyStateDto): string | undefined {
  const event = state.lastEvent;
  const name = event.nickname ?? 'A participant';
  switch (event.type) {
    case 'PARTICIPANT_JOINED':
      return `${name} joined.`;
    case 'PARTICIPANT_LEFT':
      return `${name} left.`;
    case 'PARTICIPANT_DISCONNECTED':
      return `${name} is reconnecting.`;
    case 'PARTICIPANT_RECONNECTED':
      return `${name} reconnected.`;
    case 'PARTICIPANT_TIMED_OUT':
      return `${name} left after losing connection.`;
    case 'HOST_CHANGED': {
      const host = state.participants.find((p) => p.participantId === event.newHostParticipantId);
      return host ? `${host.nickname} is now the host.` : 'The host changed.';
    }
    case 'SNAPSHOT':
      return undefined;
  }
}

/** One connection per mounted Lobby, with late-response guards and explicit cleanup. */
export function watchLobby(options: Options): () => void {
  const {
    roomCode,
    session,
    onState,
    onError,
    onSessionEnded,
    onReconnecting,
    onNotice,
    onContextStarted,
    onContextCancelled,
    onSync,
  } = options;
  const socket = (options.socketFactory ?? connectLobby)(session.participantToken);
  let stopped = false;
  let revision = 0;
  let generation = 0;
  let syncing = false;
  let lastNotice: string | undefined;
  let liveSinceConnect = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let fallback: AbortController | undefined;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(reconnectTimer);
    clearTimeout(fallbackTimer);
    fallback?.abort();
    document.removeEventListener('visibilitychange', visible);
    socket.off('connect', connected);
    socket.off('disconnect', disconnected);
    socket.off('connect_error', connectionError);
    socket.off('lobby:state', broadcast);
    socket.off('session:ended', sessionEnded);
    socket.off('room:closed', roomClosed);
    socket.off('room:expired', roomExpired);
    socket.off('context:started', contextStarted);
    socket.off('context:cancelled', contextCancelled);
    if (!options.socketFactory) socket.disconnect();
  }
  function fail(code: string) {
    if (stopped) return;
    if (terminalCodes.includes(code)) {
      stop();
      onError(code);
    } else onNotice({ code });
  }
  function current() {
    if (stopped) return false;
    const saved = getSession(roomCode);
    if (saved?.participantToken === session.participantToken) return true;
    if (!saved) {
      // Storage and socket events use different queues; either may arrive first on Leave.
      stop();
      onSessionEnded();
    } else fail('INVALID_SESSION');
    return false;
  }
  function accept(payload: unknown, toast: boolean) {
    if (!current()) return;
    const parsed = lobbyStateDtoSchema.safeParse(payload);
    if (!parsed.success) {
      onNotice({ code: 'INVALID_RESPONSE' });
      return;
    }
    const state = parsed.data;
    if (state.room.roomCode !== roomCode) return;
    if (state.room.status === 'CLOSED') {
      fail('ROOM_CLOSED');
      return;
    }
    if (state.room.status === 'EXPIRED' || Date.parse(state.room.expiresAt) <= Date.now()) {
      fail('ROOM_EXPIRED');
      return;
    }
    if (!state.participants.some((p) => p.participantId === session.participantId)) {
      fail('INVALID_SESSION');
      return;
    }
    // An initial SNAPSHOT may arrive after a newer membership broadcast.
    if (toast && state.lastEvent.type === 'SNAPSHOT' && liveSinceConnect) return;
    if (toast && state.lastEvent.type !== 'SNAPSHOT') liveSinceConnect = true;
    revision++;
    onState(state);
    if (toast) {
      const message = eventMessage(state);
      const signature = JSON.stringify([state.lastEvent, state.participants]);
      if (message && signature !== lastNotice) {
        onNotice({ message });
        lastNotice = signature;
      }
    }
  }
  function retryConnection() {
    if (stopped || socket.active || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      if (current()) socket.connect();
    }, 2_000);
  }
  /** `syncCode` is reported only if REST cannot recover, so one failure shows one notice. */
  async function restFallback(stamp: number, cycle: number, syncCode: string) {
    const controller = new AbortController();
    fallback = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10_000);
    fallbackTimer = timer;
    try {
      const state = await getLobby(roomCode, session.participantToken, controller.signal);
      if (!controller.signal.aborted && !stopped && cycle === generation && stamp === revision)
        accept(state, false);
    } catch (cause) {
      if (
        (!controller.signal.aborted || timedOut) &&
        !stopped &&
        cycle === generation &&
        stamp === revision
      ) {
        const code = !timedOut && cause instanceof ApiError ? cause.code : syncCode;
        // NOT_FOUND: the Lobby REST endpoint is not deployed yet, so keep the sync failure.
        fail(code === 'NOT_FOUND' ? syncCode : code);
      }
    } finally {
      clearTimeout(timer);
      if (fallback === controller) fallback = undefined;
      if (cycle === generation) syncing = false;
    }
  }
  function sync() {
    if (!current() || !socket.connected || syncing) return;
    syncing = true;
    const stamp = revision;
    const cycle = generation;
    onSync?.();
    socket.timeout(5_000).emit('lobby:sync', {}, (timeout, payload: unknown) => {
      if (stopped || cycle !== generation) return;
      if (stamp !== revision) {
        syncing = false;
        return;
      }
      const error = errorSchema.safeParse(payload);
      if (timeout || error.success || !lobbyStateDtoSchema.safeParse(payload).success) {
        const code = error.success
          ? error.data.error.code
          : timeout
            ? 'NETWORK_ERROR'
            : 'INVALID_RESPONSE';
        // Terminal codes end the Lobby now; anything else tries REST before showing a notice.
        if (terminalCodes.includes(code)) fail(code);
        else void restFallback(stamp, cycle, code);
      } else {
        syncing = false;
        accept(payload, false);
      }
    });
  }
  function connected() {
    if (!current()) return;
    generation++;
    syncing = false;
    liveSinceConnect = false;
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    onReconnecting(false);
    sync();
  }
  function disconnected() {
    if (!current()) return;
    generation++;
    syncing = false;
    fallback?.abort();
    onReconnecting(true);
    retryConnection();
  }
  function connectionError(error: unknown) {
    if (!current()) return;
    const parsed = errorSchema.safeParse(
      typeof error === 'object' && error !== null && 'data' in error ? error.data : undefined,
    );
    if (parsed.success) fail(parsed.data.error.code);
    if (!stopped) {
      onReconnecting(true);
      retryConnection();
    }
  }
  function broadcast(payload: unknown) {
    accept(payload, true);
  }
  function sessionEnded(payload: unknown) {
    if (stopped || !endedSchema.safeParse(payload).success) return;
    // Another tab can clear storage before this socket receives the LEFT event.
    const saved = getSession(roomCode);
    if (saved && saved.participantToken !== session.participantToken) {
      fail('INVALID_SESSION');
      return;
    }
    stop();
    onSessionEnded();
  }
  function roomEnded(payload: unknown, code: string) {
    const parsed = roomEventSchema.safeParse(payload);
    if (parsed.success && parsed.data.roomCode === roomCode && current()) fail(code);
  }
  function roomClosed(payload: unknown) {
    roomEnded(payload, 'ROOM_CLOSED');
  }
  function roomExpired(payload: unknown) {
    roomEnded(payload, 'ROOM_EXPIRED');
  }
  function visible() {
    if (document.visibilityState === 'visible') sync();
  }

  function contextStarted(payload: unknown) {
    if (!current()) return;
    const parsed = contextStartedSchema.safeParse(payload);
    if (!parsed.success) {
      onNotice({ code: 'INVALID_RESPONSE' });
      return;
    }
    onContextStarted?.(parsed.data);
  }
  function contextCancelled(payload: unknown) {
    if (!current()) return;
    const parsed = roundEventSchema.safeParse(payload);
    if (!parsed.success) {
      onNotice({ code: 'INVALID_RESPONSE' });
      return;
    }
    onContextCancelled?.(parsed.data);
  }

  socket.on('connect', connected);
  socket.on('disconnect', disconnected);
  socket.on('connect_error', connectionError);
  socket.on('lobby:state', broadcast);
  socket.on('session:ended', sessionEnded);
  socket.on('room:closed', roomClosed);
  socket.on('room:expired', roomExpired);
  // A caller using watchContext must not register a second context-event owner.
  if (onContextStarted) socket.on('context:started', contextStarted);
  if (onContextCancelled) socket.on('context:cancelled', contextCancelled);
  document.addEventListener('visibilitychange', visible);
  // No banner for the first connection: nothing was lost yet. connect_error still shows it.
  if (socket.connected) connected();
  else socket.connect();
  return stop;
}
