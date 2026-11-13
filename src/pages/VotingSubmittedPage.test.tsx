import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import * as votingApi from '../api/voting';
import type { ParticipantVoteStatusDto, VotingStatusDto } from '../api/types';
import * as voteDraftLib from '../lib/vote-draft';
import { RoomTransportContext } from '../lib/room-transport';
import * as sessionLib from '../lib/session';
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
    roundId = '00000000-0000-4000-8000-000000000001',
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
        participantId: '00000000-0000-4000-8000-0000000000a1',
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
        roundId: '00000000-0000-4000-8000-000000000001',
        roster: [
          {
            participantId: '00000000-0000-4000-8000-0000000000a2',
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
        roundId: '00000000-0000-4000-8000-000000000001',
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

  it('direct navigation before voting is ready: 409 ROUND_NOT_READY on initial fetch redirects to Lobby and never renders submitted view or subscribes', async () => {
    vi.spyOn(votingApi, 'getVotingStatus').mockRejectedValue(
      new ApiError('ROUND_NOT_READY', 'Deck not ready for status query', 409),
    );

    renderPage();

    // Must redirect to Lobby and fail closed: must not claim submitted or subscribe as voter
    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
    expect(mockTransport.socketFor).not.toHaveBeenCalled();
    expect(mockSocket.connect).not.toHaveBeenCalled();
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
    const clearDraftSpy = vi.spyOn(voteDraftLib, 'clearVoteDrafts');
    const initialStatus = createStatusFixture();

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Emit room:closed on socket
    socketListeners['room:closed']?.forEach((cb) => cb({ roomCode }));

    await waitFor(() => {
      expect(screen.getByTestId('voting-error-state')).toBeInTheDocument();
    });

    expect(clearDraftSpy).toHaveBeenCalledWith(myParticipantId);
    expect(screen.getByText('Voting Session Ended')).toBeInTheDocument();
  });

  it('handles voting:terminated with ELIGIBILITY_LOST: clears ballot draft and transitions to distinct eligibility-lost error view', async () => {
    const clearDraftSpy = vi.spyOn(voteDraftLib, 'clearVoteDrafts');
    const initialStatus = createStatusFixture();

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Socket emits voting:terminated for matching active round with ELIGIBILITY_LOST
    socketListeners['voting:terminated']?.forEach((cb) =>
      cb({ roundId: '00000000-0000-4000-8000-000000000001', reason: 'ELIGIBILITY_LOST' }),
    );

    await waitFor(() => {
      expect(screen.getByTestId('voting-error-state')).toBeInTheDocument();
    });

    expect(clearDraftSpy).toHaveBeenCalledWith(myParticipantId);
    expect(screen.getByText('Voting Eligibility Ended')).toBeInTheDocument();
    expect(
      screen.getByText('You are no longer eligible to participate in this voting round.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Round in Progress')).not.toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('handles voting:terminated with ROUND_CANCELLED: clears ballot draft and navigates to Lobby without showing error state', async () => {
    const clearDraftSpy = vi.spyOn(voteDraftLib, 'clearVoteDrafts');
    const initialStatus = createStatusFixture();

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Socket emits voting:terminated for matching active round with ROUND_CANCELLED
    socketListeners['voting:terminated']?.forEach((cb) =>
      cb({ roundId: '00000000-0000-4000-8000-000000000001', reason: 'ROUND_CANCELLED' }),
    );

    // Navigates directly to Lobby, clears draft, and does NOT render error state
    expect(await screen.findByText('Lobby Page')).toBeInTheDocument();
    expect(clearDraftSpy).toHaveBeenCalledWith(myParticipantId);
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
    expect(screen.queryByTestId('voting-submitted-view')).not.toBeInTheDocument();
  });

  it('handles voting:terminated with ROUND_ADVANCED: clears local draft (VE-22, BR-24, FR-35) while preserving accepted Submitted/Waiting view without error', async () => {
    const clearDraftSpy = vi.spyOn(voteDraftLib, 'clearVoteDrafts');
    const initialStatus = createStatusFixture();

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Socket emits voting:terminated for matching active round with ROUND_ADVANCED
    socketListeners['voting:terminated']?.forEach((cb) =>
      cb({ roundId: '00000000-0000-4000-8000-000000000001', reason: 'ROUND_ADVANCED' }),
    );

    // Per BA VE-22, BR-24, and FR-35: device-local draft is erased on round change.
    expect(clearDraftSpy).toHaveBeenCalledWith(myParticipantId);
    // Server-accepted ballot remains immutable and accepted (BR-14, BR-18): UI keeps Submitted/Waiting view, no error state or lobby redirect
    expect(screen.getByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
  });

  it('ignores voting:terminated payload targeting a different round', async () => {
    const clearDraftSpy = vi.spyOn(voteDraftLib, 'clearVoteDrafts');
    const initialStatus = createStatusFixture();

    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();

    // Socket emits voting:terminated for a DIFFERENT round (round-2)
    socketListeners['voting:terminated']?.forEach((cb) =>
      cb({ roundId: '00000000-0000-4000-8000-000000000002', reason: 'ROUND_CANCELLED' }),
    );

    // Mismatched round must be ignored: no draft cleared, submitted view retained
    expect(clearDraftSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-error-state')).not.toBeInTheDocument();
  });

  it('keys/resets page by roomCode so stale session credentials cannot be reused across rooms', async () => {
    const initialStatus = createStatusFixture();
    const getStatusSpy = vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    saveSession('EF34GH', {
      participantId: '00000000-0000-4000-8000-000000000002',
      participantToken: 'token_ef34',
    });

    let navigateFn: (to: string) => void = () => {};

    function NavigationHelper() {
      const nav = useNavigate();
      navigateFn = nav;
      return null;
    }

    render(
      <MemoryRouter initialEntries={[`/room/${roomCode}/voting/submitted`]}>
        <RoomTransportContext.Provider value={mockTransport}>
          <NavigationHelper />
          <Routes>
            <Route path="/room/:roomCode/voting/submitted" element={<VotingSubmittedPage />} />
            <Route path="/room/:roomCode" element={<div>Lobby Page</div>} />
            <Route path="/" element={<div>Home Page</div>} />
          </Routes>
        </RoomTransportContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(getStatusSpy).toHaveBeenCalledWith('AB12CD', 'token_123');

    // Transition to room EF34GH
    act(() => {
      navigateFn('/room/EF34GH/voting/submitted');
    });

    await waitFor(() => {
      expect(getStatusSpy).toHaveBeenCalledWith('EF34GH', 'token_ef34');
    });

    // Transition to a room without stored session credentials redirects to home
    act(() => {
      navigateFn('/room/NO_SESSION/voting/submitted');
    });

    expect(await screen.findByText('Home Page')).toBeInTheDocument();
  });

  it('re-reads storage session on Retry so replacement tokens are used', async () => {
    const getStatusSpy = vi
      .spyOn(votingApi, 'getVotingStatus')
      .mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', 'Temporary glitch', 500));

    renderPage();

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(getStatusSpy).toHaveBeenCalledWith(roomCode, myToken);

    // Save replacement token to storage
    const replacementToken = 'token_replacement_789';
    saveSession(roomCode, {
      participantId: myParticipantId,
      participantToken: replacementToken,
    });

    // Next fetch succeeds
    getStatusSpy.mockResolvedValue(createStatusFixture());

    // Click retry
    const retryBtn = screen.getByTestId('voting-retry-button');
    act(() => {
      retryBtn.click();
    });

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();
    expect(getStatusSpy).toHaveBeenCalledWith(roomCode, replacementToken);
    expect(mockTransport.socketFor).toHaveBeenCalledWith(replacementToken);
  });

  it('does not re-read storage session on redundant render cycles', async () => {
    const getSessionSpy = vi.spyOn(sessionLib, 'getSession');
    const initialStatus = createStatusFixture();
    vi.spyOn(votingApi, 'getVotingStatus').mockResolvedValue(initialStatus);

    renderPage();

    expect(await screen.findByTestId('voting-submitted-view')).toBeInTheDocument();
    const initialCalls = getSessionSpy.mock.calls.length;

    // Simulate socket roster update causing component re-render
    act(() => {
      socketListeners['vote:status-changed']?.forEach((cb) =>
        cb({
          roundId: '00000000-0000-4000-8000-000000000001',
          roster: [
            {
              participantId: myParticipantId,
              displayName: 'Quang Huy',
              isHost: true,
              status: 'SUBMITTED',
            },
            {
              participantId: '00000000-0000-4000-8000-000000000002',
              displayName: 'Guest 2',
              isHost: false,
              status: 'SUBMITTED',
            },
          ],
          updatedAt: '2026-11-10T14:32:00.000Z',
        }),
      );
    });

    // Re-render happened, but getSession was NOT called again during render
    expect(getSessionSpy.mock.calls.length).toBe(initialCalls);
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
    expect(mockSocket.off).toHaveBeenCalledWith('voting:terminated', expect.any(Function));

    // Shared transport socket is NOT disconnected by individual page unmount
    expect(mockSocket.disconnect).not.toHaveBeenCalled();
  });
});
