import { useEffect, useRef, useState } from 'react';
import { Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';

import { contextRoute } from '../lib/context-routing';
import { getErrorMessage, isGenerationFailure } from '../lib/errors';
import { watchContext } from '../lib/context-realtime';
import { useRoomTransport } from '../lib/room-transport';
import { getSession } from '../lib/session';
import { roomCodeSchema } from '../lib/validation';
import { useContextStore } from '../stores/context';
import { RoomErrorState } from './RoomErrorState';
import { RoundLeaveControl } from './RoundLeaveControl';

export function ContextBoundary() {
  const { roomCode } = useParams<{ roomCode: string }>();
  const parsed = roomCodeSchema.safeParse(roomCode);
  return parsed.success ? (
    <ContextConnection key={parsed.data} roomCode={parsed.data} />
  ) : (
    <RoomErrorState code="INVALID_ROOM_CODE" />
  );
}
function ContextConnection({ roomCode }: { roomCode: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const state = useContextStore((s) => s.state);
  const scope = useContextStore((s) => s.scope);
  // A Lobby snapshot can still describe a Guest immediately after Host transfer.
  // watchContext creates a new scope on activation; wait for this boundary's
  // recovery before making a route decision from an inherited snapshot.
  const [inheritedScope] = useState(scope);
  const ownsScope = scope?.roomCode === roomCode && scope !== inheritedScope;
  const error = useContextStore((s) => s.error);
  const reconnecting = useContextStore((s) => s.reconnecting);
  const recovering = useContextStore((s) => s.recovering);
  const controller = useRef<ReturnType<typeof watchContext> | null>(null);
  const transport = useRoomTransport();
  useEffect(() => {
    const session = getSession(roomCode);
    if (!session) {
      navigate(`/join/${roomCode}`, { replace: true });
      return;
    }
    const connection = watchContext({
      roomCode,
      session,
      socketFactory: transport?.socketFor,
      isReconnecting: transport?.isReconnecting,
      onTerminal: (code) => {
        transport?.disconnect();
        if (['INVALID_SESSION', 'NOT_A_PARTICIPANT'].includes(code))
          navigate(`/join/${roomCode}`, { replace: true });
      },
      onSessionEnded: () => {
        transport?.disconnect();
        navigate('/', { replace: true });
      },
    });
    controller.current = connection;
    return () => {
      connection.stop();
      controller.current = null;
    };
  }, [roomCode, navigate, transport]);

  const scopedError = ownsScope ? error : null;
  if (scopedError && ['ROOM_CLOSED', 'ROOM_EXPIRED'].includes(scopedError))
    return <RoomErrorState code={scopedError} />;
  if (!ownsScope || !state)
    return scopedError ? (
      <RoomErrorState
        code={scopedError}
        fallbackTitle="Unable to load this round"
        retrying={recovering || reconnecting}
        onRetry={() => void controller.current?.refresh()}
      />
    ) : (
      <p role="status">Loading your round…</p>
    );
  const params = new URLSearchParams(location.search);
  const editing = params.get('edit') === 'true';
  const viewingStatus = location.pathname.endsWith('/status') && params.get('view') === 'true';
  const target = contextRoute(roomCode, state, editing, viewingStatus);
  if (location.pathname !== target)
    return (
      <Navigate
        to={{
          pathname: target,
          search:
            target.endsWith('/status') && viewingStatus
              ? '?view=true'
              : target.endsWith('/criteria') && editing
                ? '?edit=true'
                : '',
        }}
        replace
        state={{ contextWaitingReason: state.me.waitingReason }}
      />
    );
  return (
    <>
      {(reconnecting || recovering) && (
        <p
          role="status"
          className="mb-4 rounded-xl border border-line bg-brand-50 p-4 text-sm"
          data-testid="context-recovery-notice"
        >
          {reconnecting
            ? 'Reconnecting… Your saved criteria are kept while we reconnect.'
            : 'Syncing your round… Actions will be available after recovery.'}
        </p>
      )}
      {error && !(isGenerationFailure(error) && target.endsWith('/status')) && (
        <div className="mb-4 space-y-3 rounded-xl border border-line bg-brand-50 p-4">
          <p role="alert">{getErrorMessage(error)}</p>
          <p className="text-sm text-muted">Recover the latest round state before continuing.</p>
          <button
            type="button"
            className="min-h-12 rounded-xl border border-line px-4 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={recovering || reconnecting}
            onClick={() => void controller.current?.refresh()}
          >
            Try again
          </button>
        </div>
      )}
      <Outlet
        context={{
          refresh: async () => {
            await controller.current?.refresh();
          },
          reportError: (code: string) => controller.current?.reportError(code),
        }}
      />
      <RoundLeaveControl roomCode={roomCode} inRound={state.me.inRound} />
    </>
  );
}
