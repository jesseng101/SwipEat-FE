import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ApiError } from '../api/client';
import { getLobby, leaveRoom } from '../api/rooms';
import type { ParticipantDto } from '../api/types';
import { getErrorMessage } from '../lib/errors';
import { useRoomTransport } from '../lib/room-transport';
import { clearSession, getSession, type StoredSession } from '../lib/session';
import { useContextStore } from '../stores/context';
import { useLobbyStore } from '../stores/lobby';
import { LeaveRoomDialog, type LeaveMode } from './LeaveRoomDialog';

const invalidSessions = ['INVALID_SESSION', 'NOT_A_PARTICIPANT'];
const endedRooms = ['ROOM_CLOSED', 'ROOM_EXPIRED'];
const secondary =
  'min-h-12 w-full rounded-xl border border-line px-4 py-3 font-semibold hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-60';
const roundNote =
  'You are in the current round. Leaving removes your criteria from it, unless the host has already started generating places for the group.';

interface Members {
  mode: LeaveMode;
  candidates: ParticipantDto[];
}

function membersFor(participants: ParticipantDto[], myId: string): Members {
  const me = participants.find((person) => person.participantId === myId);
  if (me?.role !== 'HOST') return { mode: 'guest', candidates: [] };
  const candidates = participants.filter(
    (person) => person.participantId !== myId && person.connectionStatus === 'CONNECTED',
  );
  return { mode: candidates.length > 0 ? 'transfer' : 'close', candidates };
}

/**
 * Leave on the criteria, status and deck screens (contract §10.2 #15). The Lobby has its own
 * live-updating dialog; here the room members are read when the dialog opens and again when the
 * server says the chosen new Host is no longer valid.
 */
export function RoundLeaveControl({ roomCode, inRound }: { roomCode: string; inRound: boolean }) {
  const navigate = useNavigate();
  const transport = useRoomTransport();
  const [members, setMembers] = useState<Members | null>(null);
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [refreshRequired, setRefreshRequired] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  function finish(session: StoredSession, to: string) {
    transport?.disconnect();
    if (getSession(roomCode)?.participantToken === session.participantToken) clearSession(roomCode);
    useLobbyStore.getState().reset();
    useContextStore.getState().reset();
    navigate(to, { replace: true });
  }

  /** True when the error ended this participant's room session and navigation has started. */
  function terminal(code: string, session: StoredSession): boolean {
    if (invalidSessions.includes(code)) finish(session, `/join/${roomCode}`);
    else if (endedRooms.includes(code)) finish(session, '/');
    else return false;
    return true;
  }

  async function loadMembers(controller: AbortController, session: StoredSession) {
    const lobby = await getLobby(roomCode, session.participantToken, controller.signal);
    if (controller.signal.aborted) return;
    if (!lobby.participants.some((person) => person.participantId === session.participantId))
      throw new ApiError('INVALID_SESSION', 'Participant no longer present.', 401);
    setMembers(membersFor(lobby.participants, session.participantId));
    setSelected('');
    setRefreshRequired(false);
  }

  async function run(task: (controller: AbortController, session: StoredSession) => Promise<void>) {
    const session = getSession(roomCode);
    if (!session) {
      navigate(`/join/${roomCode}`, { replace: true });
      return;
    }
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError(undefined);
    try {
      await task(controller, session);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const code = cause instanceof ApiError ? cause.code : 'INTERNAL_ERROR';
      if (terminal(code, session)) return;
      setError(getErrorMessage(code));
      if (['NEW_HOST_REQUIRED', 'INVALID_NEW_HOST'].includes(code)) {
        setRefreshRequired(true);
        try {
          await loadMembers(controller, session);
        } catch (refreshCause) {
          const refreshCode =
            refreshCause instanceof ApiError ? refreshCause.code : 'INTERNAL_ERROR';
          if (!controller.signal.aborted && !terminal(refreshCode, session))
            setError(getErrorMessage(refreshCode));
        }
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) {
          setLoading(false);
          setBusy(false);
        }
      }
    }
  }

  function open() {
    setLoading(true);
    void run((controller, session) => loadMembers(controller, session));
  }

  function confirm() {
    if (!members || refreshRequired) return;
    if (
      members.mode === 'transfer' &&
      !members.candidates.some((person) => person.participantId === selected)
    )
      return;
    setBusy(true);
    void run(async (controller, session) => {
      try {
        await leaveRoom(
          roomCode,
          session.participantToken,
          members.mode === 'transfer' ? selected : undefined,
          controller.signal,
        );
      } catch (cause) {
        // The session is already gone on the server: the goal of Leave is met.
        if (!(cause instanceof ApiError && cause.code === 'INVALID_SESSION')) throw cause;
      }
      if (!controller.signal.aborted) finish(session, '/');
    });
  }

  return (
    <div className="mt-6 space-y-2">
      <button
        type="button"
        data-testid="round-leave-button"
        className={secondary}
        disabled={loading || busy}
        onClick={open}
      >
        Leave room
      </button>
      {!members && error && (
        <p role="alert" className="text-sm text-danger-600">
          {error}
        </p>
      )}
      {members && (
        <LeaveRoomDialog
          mode={members.mode}
          candidates={members.candidates}
          selected={selected}
          onSelect={setSelected}
          busy={busy}
          error={error}
          refreshRequired={refreshRequired}
          roundNote={inRound ? roundNote : undefined}
          onRefresh={() => void run((controller, session) => loadMembers(controller, session))}
          onConfirm={confirm}
          onCancel={() => {
            if (!busy) {
              setMembers(null);
              setError(undefined);
            }
          }}
        />
      )}
    </div>
  );
}
