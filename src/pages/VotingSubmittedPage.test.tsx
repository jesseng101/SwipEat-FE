import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import * as votingApi from '../api/voting';
import type { ParticipantVoteStatusDto } from '../api/types';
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

  it('reuses shared transport, reconciles without infinite reconnect loop', async () => {
    const mockRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: myParticipantId,
        displayName: 'Quang Huy',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    const getStatusSpy = vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(mockRoster);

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
    const pendingRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: myParticipantId,
        displayName: 'Quang Huy',
        isHost: true,
        status: 'PENDING',
      },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(pendingRoster);

    renderPage();

    // Must navigate to the safest existing Lobby route, not a nonexistent route
    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('fails closed on initial load: redirects to Lobby when participant is absent from roster', async () => {
    const rosterWithoutMe: ParticipantVoteStatusDto[] = [
      {
        participantId: 'other-participant-id',
        displayName: 'Other User',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(rosterWithoutMe);

    renderPage();

    // Fail closed: absent participant must NOT see submitted view; navigate to Lobby
    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('fails closed on socket update: redirects to Lobby if participant status changes to PENDING', async () => {
    const submittedRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: myParticipantId,
        displayName: 'Quang Huy',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(submittedRoster);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Now socket emits a roster update where current participant is PENDING
    socketListeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roster: [
          {
            participantId: myParticipantId,
            displayName: 'Quang Huy',
            isHost: true,
            status: 'PENDING',
          },
        ],
      }),
    );

    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('fails closed on socket update: redirects to Lobby if participant is removed from roster', async () => {
    const submittedRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: myParticipantId,
        displayName: 'Quang Huy',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(submittedRoster);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Socket emits roster where current participant is absent
    socketListeners['vote:status-changed']?.forEach((cb) =>
      cb({
        roster: [
          {
            participantId: 'other-user',
            displayName: 'Other',
            isHost: true,
            status: 'SUBMITTED',
          },
        ],
      }),
    );

    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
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

  it('maps NOT_ROUND_PARTICIPANT / 403 to late-joiner error view', async () => {
    vi.spyOn(votingApi, 'getVotingStatus').mockRejectedValue(
      new ApiError('NOT_ROUND_PARTICIPANT', 'Not in round', 403),
    );

    renderPage();

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Round in Progress')).toBeInTheDocument();
  });

  it('maps DECK_INVALID to upstream-deck error view', async () => {
    vi.spyOn(votingApi, 'getVotingStatus').mockRejectedValue(
      new ApiError('DECK_INVALID', 'Places could not be loaded', 400),
    );

    renderPage();

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Unable to Load Places')).toBeInTheDocument();
  });

  it('regression: keeps truthful waiting/results transition when GET /voting/status returns 409 ROUND_NOT_READY after submission', async () => {
    const submittedRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: myParticipantId,
        displayName: 'Quang Huy',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    // Initial load succeeds and establishes authoritative SUBMITTED status
    const getStatusSpy = vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(submittedRoster);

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

  it('regression: unrelated 409 reaches the appropriate error state while ROUND_NOT_READY remains waiting', async () => {
    const submittedRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: myParticipantId,
        displayName: 'Quang Huy',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    // Initial load succeeds and establishes authoritative SUBMITTED status
    const getStatusSpy = vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(submittedRoster);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Later reconnect / status call returns an unrelated 409 conflict error (NOT ROUND_NOT_READY)
    getStatusSpy.mockRejectedValue(
      new ApiError('VOTE_CONFLICT', 'Vote already recorded conflict', 409),
    );

    // Simulate socket reconnect trigger
    socketListeners['disconnect']?.forEach((cb) => cb());
    socketListeners['connect']?.forEach((cb) => cb());

    // Unrelated 409 must NOT be silently swallowed; must reach error state
    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Submission Failed')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('handles room:closed socket event by clearing draft and transitioning to terminal error state (BR-18, FR-34)', async () => {
    const clearDraftSpy = vi.spyOn(ballotDraftLib, 'clearBallotDraft');
    const mockRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: myParticipantId,
        displayName: 'Quang Huy',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(mockRoster);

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
    const mockRoster: ParticipantVoteStatusDto[] = [
      {
        participantId: myParticipantId,
        displayName: 'Quang Huy',
        isHost: true,
        status: 'SUBMITTED',
      },
    ];

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(mockRoster);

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
