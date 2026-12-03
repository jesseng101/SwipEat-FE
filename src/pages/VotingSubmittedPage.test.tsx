import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import * as contextApi from '../api/context';
import * as resultApi from '../api/result';
import * as roomsApi from '../api/rooms';
import type {
  LobbyStateDto,
  ParticipantVoteStatusDto,
  VotingEntryDto,
  VotingStatusDto,
} from '../api/types';
import * as votingApi from '../api/voting';
import { RoomTransportContext } from '../lib/room-transport';
import * as sessionLib from '../lib/session';
import { getSession, saveSession } from '../lib/session';
import * as socketLib from '../lib/socket';
import * as voteDraftLib from '../lib/vote-draft';
import { useVotingStore } from '../stores/voting';
import { stateFixture } from '../test/context-fixtures';
import { acceptedBallot, votingEntry } from '../test/voting-fixtures';
import { VotingSubmittedPage } from './VotingSubmittedPage';

describe('VotingSubmittedPage (on the shared voting observer and store)', () => {
  const roomCode = 'AB12CD';
  const myParticipantId = '00000000-0000-4000-8000-000000000001';
  const otherId = '00000000-0000-4000-8000-0000000000a2';
  const roundId = '5e1d7c3a-0b2f-4c8e-9d61-0123456789ab';
  const myToken = 'token_123';

  let socketListeners: Record<string, ((...args: unknown[]) => void)[]> = {};
  const mockSocket = {
    connected: false,
    connect: vi.fn(),
    disconnect: vi.fn(),
    on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
      socketListeners[event] = socketListeners[event] || [];
      socketListeners[event].push(fn);
    }),
    off: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
      if (socketListeners[event]) {
        socketListeners[event] = socketListeners[event].filter((cb) => cb !== fn);
      }
    }),
  };
  const mockTransport = {
    socketFor: vi.fn().mockReturnValue(mockSocket),
    isReconnecting: vi.fn().mockReturnValue(false),
    disconnect: vi.fn(),
  };
  const emit = (event: string, payload?: unknown) =>
    act(() => {
      socketListeners[event]?.forEach((cb) => cb(payload));
    });

  const row = (
    participantId: string,
    status: 'PENDING' | 'SUBMITTED',
    displayName = 'Quang Huy',
  ): ParticipantVoteStatusDto => ({ participantId, displayName, isHost: true, status });
  const statusFixture = (
    roster: ParticipantVoteStatusDto[] = [row(myParticipantId, 'SUBMITTED')],
    updatedAt = '2026-11-10T14:30:00.000Z',
  ): VotingStatusDto => ({ roundId, roster, updatedAt });

  /** What the fake BE answers on every voting/lobby call; tests change it between calls. */
  const backend: { status: VotingStatusDto | Error } = { status: statusFixture() };
  const answer = () => {
    if (backend.status instanceof Error) return Promise.reject(backend.status);
    return Promise.resolve(backend.status);
  };
  const entryFor = (code: string, status: VotingStatusDto): VotingEntryDto => {
    const me = getSession(code)!.participantId;
    const mine = status.roster.find((p) => p.participantId === me);
    return {
      ...votingEntry(3),
      roundId: status.roundId,
      me: { participantId: me },
      myStatus: mine?.status ?? 'PENDING',
      roster: status.roster,
    };
  };

  let getVotingSpy: ReturnType<typeof vi.spyOn>;
  let getStatusSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    localStorage.clear();
    useVotingStore.getState().reset();
    socketListeners = {};
    mockSocket.connected = false;
    mockSocket.connect.mockReset();
    mockSocket.disconnect.mockReset();
    mockSocket.on.mockClear();
    mockSocket.off.mockClear();
    mockTransport.socketFor.mockClear();
    mockTransport.disconnect.mockClear();
    backend.status = statusFixture();

    saveSession(roomCode, { participantId: myParticipantId, participantToken: myToken });
    saveSession('EF34GH', {
      participantId: '00000000-0000-4000-8000-000000000002',
      participantToken: 'token_ef34',
    });

    vi.spyOn(socketLib, 'connectLobby').mockReturnValue(
      mockSocket as unknown as socketLib.LobbySocket,
    );
    getStatusSpy = vi.spyOn(votingApi, 'getVotingStatus').mockImplementation(async () => {
      const s = await answer();
      return s;
    });
    getVotingSpy = vi.spyOn(votingApi, 'getVoting').mockImplementation(async (code) => {
      const s = await answer();
      return entryFor(code, s);
    });
    // This route now owns a result observer for every participant, not just the Host.
    // Keep its REST snapshot in the same participant/round scope as the voting fake.
    vi.spyOn(resultApi, 'getRoundResult').mockResolvedValue({
      roundId,
      roomStateVersion: 0,
      phase: 'VOTING',
    });
    vi.spyOn(contextApi, 'getContextState').mockImplementation(async (code) => {
      const base = stateFixture();
      return {
        ...base,
        me: { ...base.me, participantId: getSession(code)!.participantId },
        round: { ...base.round!, roundId, roomStateVersion: 0, phase: 'VOTING' },
      };
    });
    vi.spyOn(votingApi, 'getMyBallot').mockImplementation(async (code) => {
      const status = await answer();
      const entry = entryFor(code, status);
      return entry.myStatus === 'SUBMITTED'
        ? { roundId: entry.roundId, myStatus: 'SUBMITTED' as const, ballot: acceptedBallot(entry) }
        : { roundId: entry.roundId, myStatus: 'PENDING' as const, ballot: null };
    });
    vi.spyOn(roomsApi, 'getLobby').mockImplementation(async (code) => {
      const me = getSession(code)!.participantId;
      return {
        room: { roomCode: code, status: 'ACTIVE', expiresAt: '2099-01-01T00:00:00.000Z' },
        participants: [{ participantId: me }],
      } as unknown as LobbyStateDto;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const tree = (initial: string) => (
    <MemoryRouter initialEntries={[initial]}>
      <RoomTransportContext.Provider value={mockTransport}>
        <Routes>
          <Route path="/room/:roomCode/vote/submitted" element={<VotingSubmittedPage />} />
          <Route path="/room/:roomCode/result" element={<div>Result Page</div>} />
          <Route path="/room/:roomCode" element={<div>Lobby Page</div>} />
          <Route path="/" element={<div>Home Page</div>} />
        </Routes>
      </RoomTransportContext.Provider>
    </MemoryRouter>
  );
  const renderPage = () => render(tree(`/room/${roomCode}/vote/submitted`));
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

  it('uses the shared transport, shows Submitted with the store roster and does not loop', async () => {
    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(mockTransport.socketFor).toHaveBeenCalledWith(myToken);
    expect(socketLib.connectLobby).not.toHaveBeenCalled();
    expect(getVotingSpy).toHaveBeenCalledTimes(1);
    expect(getStatusSpy).toHaveBeenCalledTimes(1);
    expect(mockSocket.connect).toHaveBeenCalledTimes(1);

    // A roster update re-renders the page without any new fetch or reconnect.
    emit('vote:status-changed', {
      roundId,
      roster: [row(myParticipantId, 'SUBMITTED'), row(otherId, 'PENDING', 'Guest 2')],
      updatedAt: '2026-11-10T14:32:00.000Z',
    });
    await settle();
    expect(getVotingSpy).toHaveBeenCalledTimes(1);
    expect(mockSocket.connect).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Guest 2')).toBeInTheDocument();
  });

  it('refetches the authoritative result on round:resolved and ignores an older event', async () => {
    const phase = { roundId, roomStateVersion: 2, phase: 'VOTING' } as const;
    const result = {
      ...phase,
      roomStateVersion: 3,
      phase: 'NO_POSITIVE',
      resultId: 'result-1',
      deckId: votingEntry(3).deckId,
      trigger: 'ALL_SUBMITTED',
      method: 'NONE',
      includedVoterCount: 3,
      acceptedVoterCount: 3,
      winnerPlaceId: null,
      winnerPlaceSnapshotRef: null,
      tiedTopPlaceIds: [],
    } as const;
    const getResult = vi.spyOn(resultApi, 'getRoundResult').mockResolvedValue(phase);
    const response = stateFixture();
    const context = vi.spyOn(contextApi, 'getContextState').mockResolvedValue({
      ...response,
      round: { ...response.round!, ...phase },
    });
    renderPage();
    await screen.findByTestId('voting-submitted-view');
    await waitFor(() => expect(context).toHaveBeenCalledTimes(1));
    await settle();
    emit('round:resolved', { roundId, roomStateVersion: 1 });
    expect(getResult).toHaveBeenCalledTimes(1);

    getResult.mockResolvedValue({ ...result, tiedTopPlaceIds: [] });
    context.mockResolvedValue({
      ...response,
      round: { ...response.round!, roundId, roomStateVersion: 3, phase: 'NO_POSITIVE' },
    });
    emit('round:resolved', { roundId, roomStateVersion: 3 });
    expect(await screen.findByText('Result Page')).toBeInTheDocument();
  });

  it('fails closed on initial load: Lobby when own status is PENDING', async () => {
    backend.status = statusFixture([row(myParticipantId, 'PENDING')]);
    renderPage();
    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('fails closed on initial load: Lobby when the participant is absent from the roster', async () => {
    backend.status = statusFixture([row(otherId, 'SUBMITTED', 'Other')]);
    renderPage();
    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('keeps Submitted when a later roster no longer lists me: the accepted ballot stays accepted', async () => {
    renderPage();
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    emit('vote:status-changed', {
      roundId,
      roster: [row(otherId, 'SUBMITTED', 'Other')],
      updatedAt: '2026-11-10T14:31:00.000Z',
    });
    await settle();

    expect(screen.getByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.queryByText('Lobby Page')).not.toBeInTheDocument();
  });

  it('keeps Submitted when a delayed socket payload carries PENDING for me (absorbing, contract 4.2)', async () => {
    renderPage();
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    emit('vote:status-changed', {
      roundId,
      roster: [row(myParticipantId, 'PENDING')],
      updatedAt: '2026-11-10T14:30:00.000Z',
    });
    await settle();

    expect(screen.getByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.getByText('Submitted')).toBeInTheDocument();
    expect(screen.queryByText('Lobby Page')).not.toBeInTheDocument();
  });

  it.each([
    ['INVALID_SESSION', 401],
    ['UNAUTHORIZED', 401],
    ['ROOM_EXPIRED', 410],
    ['ROOM_CLOSED', 410],
  ])('maps %s (%i) on initial load to the terminal view, not late-joiner', async (code, status) => {
    backend.status = new ApiError(code, 'ended', status);
    renderPage();

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Voting Session Ended')).toBeInTheDocument();
    expect(screen.queryByText('Round in Progress')).not.toBeInTheDocument();
  });

  it('sends NOT_ROUND_PARTICIPANT on initial load back to the Lobby', async () => {
    backend.status = new ApiError('NOT_ROUND_PARTICIPANT', 'Not in round', 403);
    renderPage();
    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('maps DECK_INVALID to the upstream-deck error view on initial load', async () => {
    backend.status = new ApiError('DECK_INVALID', 'Places could not be loaded', 409);
    renderPage();
    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Unable to Load Places')).toBeInTheDocument();
  });

  it('direct navigation before voting is ready: 409 ROUND_NOT_READY goes to the Lobby, never Submitted', async () => {
    backend.status = new ApiError('ROUND_NOT_READY', 'Deck not ready', 409);
    renderPage();

    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
  });

  it('keeps Submitted when a later status call returns 409 ROUND_NOT_READY (Epic 4 started)', async () => {
    renderPage();
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    backend.status = new ApiError('ROUND_NOT_READY', 'Deck not ready', 409);
    emit('disconnect');
    emit('connect');
    await settle();

    expect(screen.getByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
  });

  it('background network and server errors never replace the Submitted screen (BR-14, FR-24)', async () => {
    renderPage();
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    backend.status = new Error('Failed to fetch');
    emit('disconnect');
    emit('connect');
    await settle();
    expect(screen.getByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.queryByText('Submission Failed')).not.toBeInTheDocument();

    backend.status = new ApiError('VOTE_CONFLICT', 'Conflict during sync', 409);
    emit('connect');
    await settle();
    expect(screen.getByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
  });

  it('terminal session errors still win after Submitted', async () => {
    renderPage();
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    backend.status = new ApiError('INVALID_SESSION', 'Session ended', 401);
    emit('connect');

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Voting Session Ended')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it.each(['room:closed', 'room:expired'])(
    'handles %s by clearing the draft and showing the terminal view (BR-18, FR-34)',
    async (event) => {
      const clearSpy = vi.spyOn(voteDraftLib, 'deleteVoteDraft');
      renderPage();
      expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

      emit(event, { roomCode });

      expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
      expect(screen.getByText('Voting Session Ended')).toBeInTheDocument();
      expect(clearSpy).toHaveBeenCalledWith(myParticipantId, roundId);
    },
  );

  it('handles voting:terminated ELIGIBILITY_LOST with its own view and clears the draft', async () => {
    const clearSpy = vi.spyOn(voteDraftLib, 'deleteVoteDraft');
    renderPage();
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    emit('voting:terminated', { roundId, reason: 'ELIGIBILITY_LOST' });

    expect(await screen.findByText('Voting Eligibility Ended')).toBeInTheDocument();
    expect(screen.queryByText('Round in Progress')).not.toBeInTheDocument();
    expect(clearSpy).toHaveBeenCalledWith(myParticipantId, roundId);
  });

  it('handles voting:terminated ROUND_CANCELLED: clears the draft and goes to the Lobby without an error', async () => {
    const clearSpy = vi.spyOn(voteDraftLib, 'deleteVoteDraft');
    renderPage();
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    vi.mocked(resultApi.getRoundResult).mockResolvedValue({
      roundId,
      roomStateVersion: 1,
      phase: 'CANCELLED',
    });
    vi.mocked(contextApi.getContextState).mockResolvedValue({
      ...stateFixture(),
      round: null,
      status: null,
      deck: null,
      myCriteria: null,
    });
    emit('voting:terminated', { roundId, reason: 'ROUND_CANCELLED' });

    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
    expect(clearSpy).toHaveBeenCalledWith(myParticipantId, roundId);
  });

  it('reconciles ROUND_ADVANCED through the own accepted ballot and opens Result without WF-06', async () => {
    const clearSpy = vi.spyOn(voteDraftLib, 'deleteVoteDraft');
    renderPage();
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    vi.mocked(resultApi.getRoundResult).mockResolvedValue({
      roundId,
      roomStateVersion: 1,
      phase: 'NO_POSITIVE',
      resultId: 'resolved-1',
      deckId: votingEntry(3).deckId,
      trigger: 'ALL_SUBMITTED',
      method: 'NONE',
      includedVoterCount: 1,
      acceptedVoterCount: 1,
      winnerPlaceId: null,
      winnerPlaceSnapshotRef: null,
      tiedTopPlaceIds: [],
    });
    const base = stateFixture();
    vi.mocked(contextApi.getContextState).mockResolvedValue({
      ...base,
      round: { ...base.round!, roundId, roomStateVersion: 1, phase: 'NO_POSITIVE' },
    });
    emit('voting:terminated', { roundId, reason: 'ROUND_ADVANCED' });
    await settle();

    expect(await screen.findByText('Result Page')).toBeInTheDocument();
    expect(screen.queryByTestId('round-ended')).not.toBeInTheDocument();
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
    expect(clearSpy).toHaveBeenCalledWith(myParticipantId, roundId);
  });

  it('ignores voting:terminated for a different round', async () => {
    const clearSpy = vi.spyOn(voteDraftLib, 'deleteVoteDraft');
    renderPage();
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();
    // The draft observer clears drafts once Submitted is known, so compare against that baseline.
    await settle();
    const clearsBefore = clearSpy.mock.calls.length;

    emit('voting:terminated', {
      roundId: '00000000-0000-4000-8000-0000000000ff',
      reason: 'ROUND_CANCELLED',
    });
    await settle();

    expect(screen.getByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.queryByText('Lobby Page')).not.toBeInTheDocument();
    expect(clearSpy.mock.calls.length).toBe(clearsBefore);
  });

  it('keys the page by roomCode so credentials of another room are never reused', async () => {
    let navigateFn: (to: string) => void = () => {};
    function NavigationHelper() {
      navigateFn = useNavigate();
      return null;
    }
    render(
      <MemoryRouter initialEntries={[`/room/${roomCode}/vote/submitted`]}>
        <RoomTransportContext.Provider value={mockTransport}>
          <NavigationHelper />
          <Routes>
            <Route path="/room/:roomCode/vote/submitted" element={<VotingSubmittedPage />} />
            <Route path="/room/:roomCode/result" element={<div>Result Page</div>} />
            <Route path="/room/:roomCode" element={<div>Lobby Page</div>} />
            <Route path="/" element={<div>Home Page</div>} />
          </Routes>
        </RoomTransportContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(getStatusSpy).toHaveBeenCalledWith(roomCode, myToken, expect.anything());

    // Room EF34GH has its own participant, who is not in the fake roster, so it fails closed;
    // what matters here is that its own token is the one used.
    act(() => navigateFn('/room/EF34GH/vote/submitted'));
    await waitFor(() =>
      expect(getStatusSpy).toHaveBeenCalledWith('EF34GH', 'token_ef34', expect.anything()),
    );

    act(() => navigateFn('/room/NO_SESSION/vote/submitted'));
    expect(await screen.findByText('Home Page')).toBeInTheDocument();
  });

  it('re-reads the stored session on Retry so a replacement token is used', async () => {
    backend.status = new ApiError('INTERNAL_ERROR', 'Temporary glitch', 500);
    renderPage();

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(getStatusSpy).toHaveBeenCalledWith(roomCode, myToken, expect.anything());

    const replacementToken = 'token_replacement_789';
    saveSession(roomCode, { participantId: myParticipantId, participantToken: replacementToken });
    backend.status = statusFixture();

    act(() => {
      screen.getByTestId('voting-retry-button').click();
    });

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(getStatusSpy).toHaveBeenCalledWith(roomCode, replacementToken, expect.anything());
    expect(mockTransport.socketFor).toHaveBeenCalledWith(replacementToken);
  });

  it('does not re-read storage from the render body on redundant renders', async () => {
    const getSessionSpy = vi.spyOn(sessionLib, 'getSession');
    renderPage();
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();
    await settle();
    const initialCalls = getSessionSpy.mock.calls.length;

    // A re-render without any observer activity must not touch storage.
    act(() => {
      useVotingStore.setState({ error: null });
    });
    await settle();
    expect(getSessionSpy.mock.calls.length).toBe(initialCalls);
  });

  it('unmounts cleanly: removes its socket listeners and leaves the shared transport connected', async () => {
    const { unmount } = renderPage();
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    unmount();

    for (const event of [
      'room:closed',
      'room:expired',
      'session:ended',
      'voting:terminated',
      'vote:status-changed',
    ]) {
      expect(mockSocket.off).toHaveBeenCalledWith(event, expect.any(Function));
    }
    expect(mockSocket.disconnect).not.toHaveBeenCalled();
    expect(mockTransport.disconnect).not.toHaveBeenCalled();
  });
});
