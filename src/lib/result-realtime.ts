import { z } from 'zod';

import { ApiError } from '../api/client';
import type { ContextStateDto } from '../api/types';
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
  onState?: (result: Awaited<ReturnType<typeof getRoundResult>>, context: ContextStateDto) => void,
  scope = {},
  connect = true,
  onSignal?: () => void,
  onTerminal?: (code: string) => void,
) {
  let request: AbortController | undefined;
  let active = true;
  let minimumVersion = -1;
  let pendingVersion = -1;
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
      let result = await getRoundResult(roomCode, token, controller.signal);
      if (controller.signal.aborted) return;
      if (
        ['RESOLVED', 'NO_POSITIVE', 'FINALIZING', 'TIE_ROULETTE', 'CANCELLED'].includes(
          result.phase,
        )
      )
        onSignal?.();
      let state = await getContextState(roomCode, token, controller.signal);
      const aligned = () =>
        (result.phase === 'CANCELLED' && state.round === null) ||
        (state.round?.roundId === result.roundId &&
          state.round.roomStateVersion === result.roomStateVersion &&
          state.round.phase === result.phase);
      if (!aligned()) {
        result = await getRoundResult(roomCode, token, controller.signal);
        if (controller.signal.aborted) return;
        if (
          ['RESOLVED', 'NO_POSITIVE', 'FINALIZING', 'TIE_ROULETTE', 'CANCELLED'].includes(
            result.phase,
          )
        )
          onSignal?.();
        state = await getContextState(roomCode, token, controller.signal);
      }
      if (
        controller.signal.aborted ||
        result.roomStateVersion < Math.max(minimumVersion, pendingVersion)
      )
        return;
      if (result.phase === 'CANCELLED' && state.round === null) {
        minimumVersion = result.roomStateVersion;
        updateResult(scope, { result, epic4: null, version: minimumVersion, error: null });
        onState?.(result, state);
        return;
      }
      if (
        state.round?.roundId !== result.roundId ||
        state.round.roomStateVersion !== result.roomStateVersion ||
        state.round.phase !== result.phase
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
      onState?.(result, state);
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
    if (!event.success || event.data.roomStateVersion <= Math.max(minimumVersion, pendingVersion))
      return;
    pendingVersion = event.data.roomStateVersion;
    onSignal?.();
    void refresh();
  }

  function onStarted(payload: { status: { round: unknown } }) {
    onEvent(payload?.status?.round);
  }

  function terminate(code: string) {
    active = false;
    request?.abort();
    updateResult(scope, { result: null, epic4: null, error: code });
    onTerminal?.(code);
  }

  const expired = () => terminate('ROOM_EXPIRED');
  const closed = () => terminate('ROOM_CLOSED');
  const left = () => terminate('INVALID_SESSION');
  const onConnect = () => void refresh();
  const visible = () => {
    if (document.visibilityState === 'visible') void refresh();
  };
  document.addEventListener('visibilitychange', visible);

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
      document.removeEventListener('visibilitychange', visible);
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
