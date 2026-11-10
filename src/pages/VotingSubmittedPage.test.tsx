import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import * as votingApi from '../api/voting';
import type { ParticipantVoteStatusDto } from '../api/types';
import * as ballotDraftLib from '../lib/ballot-draft';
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
    off: vi.fn(),
  };

  beforeEach(() => {
    localStorage.clear();
    socketListeners = {};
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

  const renderPage = () => {
    return render(
      <MemoryRouter initialEntries={[`/room/${roomCode}/voting/submitted`]}>
        <Routes>
          <Route path="/room/:roomCode/voting/submitted" element={<VotingSubmittedPage />} />
          <Route path="/room/:roomCode/voting" element={<div>Swipe Page</div>} />
          <Route path="/room/:roomCode" element={<div>Lobby Page</div>} />
          <Route path="/" element={<div>Home Page</div>} />
        </Routes>
      </MemoryRouter>,
    );
  };

  it('does NOT loop infinitely: calls getVotingStatus exactly once and connects socket once', async () => {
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

    // Ensure getVotingStatus was called only once (no infinite loop)
    expect(getStatusSpy).toHaveBeenCalledTimes(1);
    expect(getStatusSpy).toHaveBeenCalledWith(roomCode, myToken);
    expect(mockSocket.connect).toHaveBeenCalledTimes(1);
  });

  it('checks authoritative acceptance: redirects to voting screen if own status is PENDING (BR-14, BR-17)', async () => {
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

    // Should redirect to swipe/voting page
    expect(await screen.findByText('Swipe Page')).toBeInTheDocument();
  });

  it('maps DECK_INVALID to upstream-deck error view', async () => {
    vi.spyOn(votingApi, 'getVotingStatus').mockRejectedValue(
      new ApiError('DECK_INVALID', 'Places could not be loaded', 400),
    );

    renderPage();

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Unable to Load Places')).toBeInTheDocument();
  });

  it('maps NOT_ROUND_PARTICIPANT / 403 to late-joiner error view', async () => {
    vi.spyOn(votingApi, 'getVotingStatus').mockRejectedValue(
      new ApiError('NOT_ROUND_PARTICIPANT', 'Not in round', 403),
    );

    renderPage();

    expect(await screen.findByTestId('voting-error-state')).toBeInTheDocument();
    expect(screen.getByText('Round in Progress')).toBeInTheDocument();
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
});
