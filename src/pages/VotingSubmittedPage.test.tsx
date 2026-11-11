import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import * as votingApi from '../api/voting';
import type { ParticipantVoteStatusDto, VotingStatusDto } from '../api/types';
import * as ballotDraftLib from '../lib/ballot-draft';
import { RoomTransportContext } from '../lib/room-transport';
import { saveSession } from '../lib/session';
import * as socketLib from '../lib/socket';
import { VotingSubmittedPage } from './VotingSubmittedPage';

describe('VotingSubmittedPage', () => {
  const roomCode = 'AB12CD';
  const myParticipantId = '00000000-0000-4000-8000-000000000001';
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

  const createStatusFixture = (
    roster: ParticipantVoteStatusDto[] = [
      {
        participantId: myParticipantId,
        displayName: 'Quang Huy',
        isHost: true,
        status: 'SUBMITTED',
      },
    ],
    roundId = 'round-1',
    updatedAt = '2026-11-10T14:30:00.000Z',
  ): VotingStatusDto => ({
    roundId,
    roster,
    updatedAt,
  });

  beforeEach(() => {
    localStorage.clear();
    socketListeners = {};
    mockSocket.connect.mockReset();
    mockSocket.disconnect.mockReset();
    mockSocket.on.mockClear();
    mockSocket.off.mockClear();
    mockTransport.socketFor.mockClear();
    mockTransport.disconnect.mockClear();

    saveSession(roomCode, {
      participantId: myParticipantId,
      participantToken: myToken,
    });

    vi.spyOn(socketLib, 'connectLobby').mockReturnValue(
      mockSocket as unknown as socketLib.LobbySocket,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const renderPage = (transport = mockTransport) => {
    return render(
      <MemoryRouter initialEntries={[`/room/${roomCode}/voting/submitted`]}>
        <RoomTransportContext.Provider value={transport}>
          <Routes>
            <Route path="/room/:roomCode/voting/submitted" element={<VotingSubmittedPage />} />
            <Route path="/room/:roomCode" element={<div>Lobby Page</div>} />
            <Route path="/" element={<div>Home Page</div>} />
          </Routes>
        </RoomTransportContext.Provider>
      </MemoryRouter>,
    );
  };

  it('reuses shared transport, consumes BE-shaped status {roundId, roster, updatedAt}, and reconciles without infinite reconnect loop', async () => {
    const mockStatus = createStatusFixture();
    const getStatusSpy = vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(mockStatus);

    renderPage();

    // Verify view is displayed
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Proves shared RoomConnectionBoundary transport was used
    expect(mockTransport.socketFor).toHaveBeenCalledWith(myToken);
    // Proves no standalone connectLobby socket was created
    expect(socketLib.connectLobby).not.toHaveBeenCalled();

    // Initial fetch was executed
    expect(getStatusSpy).toHaveBeenCalledTimes(1);
    expect(getStatusSpy).toHaveBeenCalledWith(roomCode, myToken);
    expect(mockSocket.connect).toHaveBeenCalledTimes(1);

    // Trigger initial connect to simulate socket connecting after initial GET (reconciles gap)
    mockSocket.connected = true;
    socketListeners['connect']?.forEach((cb) => cb());

    // Allow reconciliation to resolve
    await waitFor(() => {
      expect(getStatusSpy).toHaveBeenCalledTimes(2);
    });

    // Ensure it does not trigger an infinite reconnect/re-render loop
    expect(mockSocket.connect).toHaveBeenCalledTimes(1);
  });

  it('fails closed on initial load: redirects to Lobby when own status is PENDING', async () => {
    const pendingStatus = createStatusFixture([
      {
        participantId: myParticipantId,
        displayName: 'Quang Huy',
        isHost: true,
        status: 'PENDING',
      },
    ]);

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(pendingStatus);

    renderPage();

    // Must navigate to the safest existing Lobby route, not a nonexistent route (TODO T09)
    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('fails closed on initial load: redirects to Lobby when participant is absent from roster', async () => {
    const rosterWithoutMe = createStatusFixture([
      {
        participantId: 'other-participant-id',
        displayName: 'Other User',
        isHost: true,
        status: 'SUBMITTED',
      },
    ]);

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(rosterWithoutMe);

    renderPage();

    // Fail closed: absent participant must NOT see submitted view; navigate to Lobby
    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('fails closed on socket update: redirects to Lobby if participant is removed from roster', async () => {
    const initialStatus = createStatusFixture();
    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Socket emits BE-shaped payload where current participant is absent
    socketListeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: 'round-1',
        roster: [
          {
            participantId: 'other-user',
            displayName: 'Other',
            isHost: true,
            status: 'SUBMITTED',
          },
        ],
        updatedAt: '2026-11-10T14:31:00.000Z',
      }),
    );

    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('preserves submitted status on socket update if payload carries PENDING (absorbing merge per BR-14, contract §4.2)', async () => {
    const initialStatus = createStatusFixture();
    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Socket emits a status payload with PENDING for current user; absorbing merge preserves SUBMITTED
    socketListeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roundId: 'round-1',
        roster: [
          {
            participantId: myParticipantId,
            displayName: 'Quang Huy',
            isHost: true,
            status: 'PENDING',
          },
        ],
        updatedAt: '2026-11-10T14:31:00.000Z',
      }),
    );

    // Submitted view is preserved; user does NOT get redirected to Lobby or see failure
    expect(screen.getByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.queryByText('Lobby Page')).not.toBeInTheDocument();
  });

  it('maps terminal codes and expired/invalid 401 to terminal error state (not late-joiner)', async () => {
    // 401 with INVALID_SESSION code
    vi.spyOn(votingApi, 'getVotingStatus').mockRejectedValueOnce(
      new ApiError('INVALID_SESSION', 'Session invalid', 401),
    );

    const { unmount } = renderPage();

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Voting Session Ended')).toBeInTheDocument();
    expect(screen.queryByText('Round in Progress')).not.toBeInTheDocument();

    unmount();

    // Plain 401 with UNAUTHORIZED code must also be terminal
    vi.spyOn(votingApi, 'getVotingStatus').mockRejectedValueOnce(
      new ApiError('UNAUTHORIZED', 'Expired token', 401),
    );

    renderPage();

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Voting Session Ended')).toBeInTheDocument();
    expect(screen.queryByText('Round in Progress')).not.toBeInTheDocument();
  });

  it('maps NOT_ROUND_PARTICIPANT / 403 to late-joiner error view on initial load', async () => {
    vi.spyOn(votingApi, 'getVotingStatus').mockRejectedValue(
      new ApiError('NOT_ROUND_PARTICIPANT', 'Not in round', 403),
    );

    renderPage();

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Round in Progress')).toBeInTheDocument();
  });

  it('maps DECK_INVALID to upstream-deck error view on initial load', async () => {
    vi.spyOn(votingApi, 'getVotingStatus').mockRejectedValue(
      new ApiError('DECK_INVALID', 'Places could not be loaded', 400),
    );

    renderPage();

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Unable to Load Places')).toBeInTheDocument();
  });

  it('handles first refresh in later Epic phase: 409 ROUND_NOT_READY preserves waiting view without false failure or pending claim', async () => {
    // Initial load returns 409 ROUND_NOT_READY when page is refreshed in a later phase
    vi.spyOn(votingApi, 'getVotingStatus').mockRejectedValue(
      new ApiError('ROUND_NOT_READY', 'Deck not ready for status query', 409),
    );

    renderPage();

    // Must show truthful waiting view, avoiding false "Submission Failed" or redirect to Lobby as pending
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
    expect(screen.queryByText('Submission Failed')).not.toBeInTheDocument();
    expect(screen.queryByText('Lobby Page')).not.toBeInTheDocument();
  });

  it('preserves truthful waiting transition when GET /voting/status returns 409 ROUND_NOT_READY after submission', async () => {
    const initialStatus = createStatusFixture();
    const getStatusSpy = vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Later reconnect / status call returns 409 ROUND_NOT_READY as Epic 4 begins
    getStatusSpy.mockRejectedValue(
      new ApiError('ROUND_NOT_READY', 'Deck not ready for status query', 409),
    );

    // Simulate socket reconnect trigger
    socketListeners['disconnect']?.forEach((cb) => cb());
    socketListeners['connect']?.forEach((cb) => cb());

    // Allow async error handler to process
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Must KEEP the waiting view, and MUST NOT show Submission Failed/Retry
    expect(screen.getByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
    expect(screen.queryByText('Submission Failed')).not.toBeInTheDocument();
  });

  it('once authoritative submission is known, background reconcile and network errors never replace Submitted screen with generic Submission Failed (BR-14, FR-24)', async () => {
    const initialStatus = createStatusFixture();
    const getStatusSpy = vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // 1. Simulate background network drop during reconcile
    getStatusSpy.mockRejectedValue(new Error('Failed to fetch / network drop'));

    socketListeners['disconnect']?.forEach((cb) => cb());
    socketListeners['connect']?.forEach((cb) => cb());

    await new Promise((resolve) => setTimeout(resolve, 50));

    // Must NOT replace the Submitted screen with Submission Failed
    expect(screen.getByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
    expect(screen.queryByText('Submission Failed')).not.toBeInTheDocument();

    // 2. Simulate 409 conflict or 500 server error during background reconcile
    getStatusSpy.mockRejectedValue(new ApiError('VOTE_CONFLICT', 'Conflict during sync', 409));

    socketListeners['connect']?.forEach((cb) => cb());
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Must STILL keep Submitted screen
    expect(screen.getByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
  });

  it('once authoritative submission is known, terminal room/session errors still transition to terminal screen', async () => {
    const initialStatus = createStatusFixture();
    const getStatusSpy = vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Simulate terminal 401 INVALID_SESSION during reconnect
    getStatusSpy.mockRejectedValue(new ApiError('INVALID_SESSION', 'Session ended', 401));

    socketListeners['connect']?.forEach((cb) => cb());

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Voting Session Ended')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('handles room:closed socket event by clearing draft and transitioning to terminal error state (BR-18, FR-34)', async () => {
    const clearDraftSpy = vi.spyOn(ballotDraftLib, 'clearBallotDraft');
    const initialStatus = createStatusFixture();

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Emit room:closed on socket
    socketListeners['room:closed']?.forEach((cb) => cb({ roomCode }));

    await waitFor(() => {
      expect(screen.getByTestId('voting-error-state')).toBeInTheDocument();
    });

    expect(clearDraftSpy).toHaveBeenCalledWith(roomCode);
    expect(screen.getByText('Voting Session Ended')).toBeInTheDocument();
  });

  it('unmounts cleanly and removes socket listeners without disconnecting shared transport', async () => {
    const initialStatus = createStatusFixture();

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    const { unmount } = renderPage();
    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    unmount();

    // Listeners removed
    expect(mockSocket.off).toHaveBeenCalledWith('room:closed', expect.any(Function));
    expect(mockSocket.off).toHaveBeenCalledWith('room:expired', expect.any(Function));
    expect(mockSocket.off).toHaveBeenCalledWith('session:ended', expect.any(Function));

    // Shared transport socket is NOT disconnected by individual page unmount
    expect(mockSocket.disconnect).not.toHaveBeenCalled();
  });
});
