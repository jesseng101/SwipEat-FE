import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as ballotDraftLib from '../lib/ballot-draft';
import { VotingErrorState } from './VotingErrorState';

describe('VotingErrorState (WF-04)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders timed-out view with Return to Lobby and no Retry button', () => {
    const onRetry = vi.fn();
    const onBackToLobby = vi.fn();

    render(
      <MemoryRouter>
        <VotingErrorState
          kind="timed-out"
          roomCode="AB12CD"
          onRetry={onRetry}
          onBackToLobby={onBackToLobby}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Voting Timed Out')).toBeInTheDocument();
    expect(
      screen.getByText('Voting time has expired. This voting round has ended.'),
    ).toBeInTheDocument();

    // No retry button should be offered
    expect(screen.queryByTestId('voting-retry-button')).not.toBeInTheDocument();

    // Return to Lobby button is present
    const backLobbyBtn = screen.getByTestId('voting-back-to-lobby-button');
    fireEvent.click(backLobbyBtn);
    expect(onBackToLobby).toHaveBeenCalledTimes(1);
  });

  it('renders rejected view with Retry button', () => {
    const onRetry = vi.fn();

    render(
      <MemoryRouter>
        <VotingErrorState
          kind="rejected"
          roomCode="AB12CD"
          errorCode="VALIDATION_ERROR"
          onRetry={onRetry}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Submission Failed')).toBeInTheDocument();
    expect(
      screen.getByText('Please check the highlighted fields and try again.'),
    ).toBeInTheDocument();

    const retryBtn = screen.getByTestId('voting-retry-button');
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders conflict view with Retry button', () => {
    const onRetry = vi.fn();

    render(
      <MemoryRouter>
        <VotingErrorState kind="conflict" roomCode="AB12CD" onRetry={onRetry} />
      </MemoryRouter>,
    );

    expect(screen.getByText('Voting Conflict')).toBeInTheDocument();
    expect(
      screen.getByText('Your voting state was out of sync with the room. Please try again.'),
    ).toBeInTheDocument();

    const retryBtn = screen.getByTestId('voting-retry-button');
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('terminal view clears ballot draft (T10) and shows safe non-sensitive message (FR-34)', () => {
    const clearDraftSpy = vi.spyOn(ballotDraftLib, 'clearBallotDraft');

    render(
      <MemoryRouter>
        <VotingErrorState kind="terminal" roomCode="AB12CD" errorCode="ROOM_CLOSED" />
      </MemoryRouter>,
    );

    // Clears draft immediately on mount
    expect(clearDraftSpy).toHaveBeenCalledWith('AB12CD');

    // Safe, non-sensitive message (no stack traces)
    expect(screen.getByText('Voting Session Ended')).toBeInTheDocument();
    expect(screen.getByText('This room has been closed.')).toBeInTheDocument();

    // Back to home button
    expect(screen.getByTestId('voting-back-home-button')).toBeInTheDocument();
  });

  it('renders upstream-deck state for DECK_INVALID with Return to Lobby', () => {
    const onBackToLobby = vi.fn();

    render(
      <MemoryRouter>
        <VotingErrorState kind="upstream-deck" roomCode="AB12CD" onBackToLobby={onBackToLobby} />
      </MemoryRouter>,
    );

    expect(screen.getByText('Unable to Load Places')).toBeInTheDocument();
    expect(
      screen.getByText('The group’s places could not be loaded. No votes were recorded.'),
    ).toBeInTheDocument();

    const backLobbyBtn = screen.getByTestId('voting-back-to-lobby-button');
    fireEvent.click(backLobbyBtn);
    expect(onBackToLobby).toHaveBeenCalledTimes(1);
  });

  it('renders late-joiner waiting message (AC-01.2)', () => {
    render(
      <MemoryRouter>
        <VotingErrorState kind="late-joiner" roomCode="AB12CD" />
      </MemoryRouter>,
    );

    expect(screen.getByText('Round in Progress')).toBeInTheDocument();
    expect(
      screen.getByText('A round is in progress. You will join the next one.'),
    ).toBeInTheDocument();
  });
});
