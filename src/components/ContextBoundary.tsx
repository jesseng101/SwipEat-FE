import { useEffect, useRef } from 'react';
import { Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';

import { contextRoute } from '../lib/context-routing';
import { getErrorMessage } from '../lib/errors';
import { watchContext } from '../lib/context-realtime';
import { getSession } from '../lib/session';
import { roomCodeSchema } from '../lib/validation';
import { useContextStore } from '../stores/context';
import { RoomErrorState } from './RoomErrorState';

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
  const error = useContextStore((s) => s.error);
  const reconnecting = useContextStore((s) => s.reconnecting);
  const controller = useRef<ReturnType<typeof watchContext> | null>(null);
  useEffect(() => {
    const session = getSession(roomCode);
    if (!session) {
      navigate(`/join/${roomCode}`, { replace: true });
      return;
    }
    const connection = watchContext({
      roomCode,
      session,
      onTerminal: (code) => {
        if (['INVALID_SESSION', 'NOT_A_PARTICIPANT'].includes(code))
          navigate(`/join/${roomCode}`, { replace: true });
      },
      onSessionEnded: () => navigate('/', { replace: true }),
    });
    controller.current = connection;
    return () => {
      connection.stop();
      controller.current = null;
    };
  }, [roomCode, navigate]);

  const scopedError = scope?.roomCode === roomCode ? error : null;
  if (scopedError && ['ROOM_CLOSED', 'ROOM_EXPIRED'].includes(scopedError))
    return <RoomErrorState code={scopedError} />;
  if (scope?.roomCode !== roomCode || !state)
    return scopedError ? (
      <RoomErrorState
        code={scopedError}
        fallbackTitle="Unable to load this round"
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
      {reconnecting && <p role="status">Reconnecting…</p>}
      {error && !(error === 'GENERATION_FAILED' && target.endsWith('/status')) && (
        <div className="space-y-2">
          <p role="alert">{getErrorMessage(error)}</p>
          <button
            type="button"
            className="min-h-12 rounded-xl border border-line px-4"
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
    </>
  );
}
