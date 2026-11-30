import { z } from 'zod';

import { ApiError } from '../api/client';
import { getContextState } from '../api/context';
import { getRoundResult } from '../api/result';
import { env } from '../config/env';
import { activateResult, clearResult, updateResult } from '../stores/result';
import type { LobbySocket } from './socket';

const versionedEvent = z.object({
  roundId: z.string().min(1),
  roomStateVersion: z.number().int().nonnegative(),
});

const resultEvents = [
  'round:resolved',
  'round:phase-changed',
  'round:abandoned',
  'rematch:requested',
  'rematch:declined',
] as const;

export function watchResult(
  roomCode: string,
  token: string,
  socket?: LobbySocket,
  onState?: (result: Awaited<ReturnType<typeof getRoundResult>>) => void,
  scope = {},
  connect = true,
) {
  let request: AbortController | undefined;
  let active = true;
  let minimumVersion = -1;
  const useMock = env.useMock;
  activateResult(scope);

  async function refresh() {
    if (!active) return;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const timer = setTimeout(() => {
      if (controller.signal.aborted) return;
      controller.abort();
      updateResult(scope, { result: null, epic4: null, error: 'NETWORK_ERROR' });
    }, 10_000);
    try {
      const result = await getRoundResult(roomCode, token, controller.signal);
      const state = await getContextState(roomCode, token, controller.signal);
      if (controller.signal.aborted || result.roomStateVersion < minimumVersion) return;
      if (result.phase === 'CANCELLED' && state.round === null) {
        minimumVersion = result.roomStateVersion;
        updateResult(scope, { result, epic4: null, version: minimumVersion, error: null });
        onState?.(result);
        return;
      }
      if (
        state.round?.roundId !== result.roundId ||
        state.round.roomStateVersion !== result.roomStateVersion
      ) {
        updateResult(scope, { result: null, epic4: null, error: 'ROUND_CHANGED' });
        return;
      }
      minimumVersion = result.roomStateVersion;
      updateResult(scope, {
        result,
        epic4: state.epic4
          ? {
              ...state.epic4,
              hostActions: state.me.role === 'HOST' ? state.epic4.hostActions : null,
            }
          : null,
        role: state.me.role,
        deckSize: state.epic4?.rematchExcludedPlaceCount ?? state.deck?.size ?? null,
        inRound: state.me.inRound,
        version: result.roomStateVersion,
        error: null,
      });
      onState?.(result);
    } catch (error) {
      if (controller.signal.aborted) return;
      updateResult(scope, {
        result: null,
        epic4: null,
        error: error instanceof ApiError ? error.code : 'NETWORK_ERROR',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  function onEvent(payload: unknown) {
    const event = versionedEvent.safeParse(payload);
    if (!event.success || event.data.roomStateVersion <= minimumVersion) return;
    minimumVersion = event.data.roomStateVersion;
    updateResult(scope, { result: null, epic4: null, version: minimumVersion, error: null });
    void refresh();
  }

  function onStarted(payload: { status: { round: unknown } }) {
    onEvent(payload?.status?.round);
  }

  function terminate(code: string) {
    active = false;
    request?.abort();
    updateResult(scope, { result: null, epic4: null, error: code });
  }

  const expired = () => terminate('ROOM_EXPIRED');
  const closed = () => terminate('ROOM_CLOSED');
  const left = () => terminate('INVALID_SESSION');
  const onConnect = () => void refresh();

  const onMock = (event: Event) => {
    if ((event as CustomEvent<unknown>).detail === roomCode.toUpperCase()) void refresh();
  };
  const mockEvent = 'swipeat:mock:result-changed';
  if (useMock) window.addEventListener(mockEvent, onMock);

  if (socket && !useMock) {
    for (const event of resultEvents) socket.on(event, onEvent);
    socket.on('context:started', onStarted);
    socket.on('connect', onConnect);
    socket.on('vote:status-changed', onConnect);
    socket.on('lobby:state', onConnect);
    socket.on('room:expired', expired);
    socket.on('room:closed', closed);
    socket.on('session:ended', left);
    if (connect && !socket.connected) socket.connect();
  }
  void refresh();

  return {
    scope,
    refresh,
    stop() {
      active = false;
      request?.abort();
      if (socket && !useMock) {
        for (const event of resultEvents) socket.off(event, onEvent);
        socket.off('context:started', onStarted);
        socket.off('connect', onConnect);
        socket.off('vote:status-changed', onConnect);
        socket.off('lobby:state', onConnect);
        socket.off('room:expired', expired);
        socket.off('room:closed', closed);
        socket.off('session:ended', left);
      }
      if (useMock) window.removeEventListener(mockEvent, onMock);
      clearResult(scope);
    },
  };
}
