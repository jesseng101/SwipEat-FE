import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { VotingErrorState } from './VotingErrorState';

describe('VotingErrorState (WF-04)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders timed-out view with Check submission status and Retry submission (FR-26, VE-26, AC-09.4)', () => {
    const onRetry = vi.fn();
    const onCheckStatus = vi.fn();
    const onBackToLobby = vi.fn();

    render(
      <MemoryRouter>
        <VotingErrorState
          kind="timed-out"
          roomCode="AB12CD"
          onRetry={onRetry}
          onCheckStatus={onCheckStatus}
          onBackToLobby={onBackToLobby}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Submission Timed Out')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Submission timed out without server confirmation. Your choices are saved. Please check status or retry.',
      ),
    ).toBeInTheDocument();

    // Check submission status button
    const checkBtn = screen.getByTestId('voting-check-status-button');
    expect(checkBtn).toHaveTextContent('Check submission status');
    fireEvent.click(checkBtn);
    expect(onCheckStatus).toHaveBeenCalledTimes(1);

    // Retry submission button is offered (FR-26, AC-09.4)
    const retryBtn = screen.getByTestId('voting-retry-button');
    expect(retryBtn).toHaveTextContent('Retry submission');
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Return to Lobby button is present
    const backLobbyBtn = screen.getByTestId('voting-back-to-lobby-button');
    fireEvent.click(backLobbyBtn);
    expect(onBackToLobby).toHaveBeenCalledTimes(1);
  });

  it('renders rejected view with Retry button and safe message', () => {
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
    expect(retryBtn).toHaveTextContent('Try again');
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders conflict view showing vote already recorded with NO retry-to-overwrite button (FR-25, VE-17)', () => {
    const onRetry = vi.fn();
    const onCheckStatus = vi.fn();
    const onBackToLobby = vi.fn();

    render(
      <MemoryRouter>
        <VotingErrorState
          kind="conflict"
          roomCode="AB12CD"
          onRetry={onRetry}
          onCheckStatus={onCheckStatus}
          onBackToLobby={onBackToLobby}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Vote Already Recorded')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Your vote has already been submitted and recorded for this round. Choices are locked and cannot be overwritten.',
      ),
    ).toBeInTheDocument();

    // MUST NOT offer retry button (cannot overwrite submitted ballot)
    expect(screen.queryByTestId('voting-retry-button')).not.toBeInTheDocument();

    // Offers Check submission status / view results
    const checkBtn = screen.getByTestId('voting-check-status-button');
    fireEvent.click(checkBtn);
    expect(onCheckStatus).toHaveBeenCalledTimes(1);

    const backLobbyBtn = screen.getByTestId('voting-back-to-lobby-button');
    fireEvent.click(backLobbyBtn);
    expect(onBackToLobby).toHaveBeenCalledTimes(1);
  });

  it('terminal view shows safe non-sensitive message (FR-34) and is a pure presentational component', () => {
    render(
      <MemoryRouter>
        <VotingErrorState kind="terminal" roomCode="AB12CD" errorCode="ROOM_CLOSED" />
      </MemoryRouter>,
    );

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

  it('renders distinct eligibility-lost state with Return to Lobby', () => {
    const onBackToLobby = vi.fn();

    render(
      <MemoryRouter>
        <VotingErrorState kind="eligibility-lost" roomCode="AB12CD" onBackToLobby={onBackToLobby} />
      </MemoryRouter>,
    );

    expect(screen.getByText('Voting Eligibility Ended')).toBeInTheDocument();
    expect(
      screen.getByText('You are no longer eligible to participate in this voting round.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Round in Progress')).not.toBeInTheDocument();

    const backLobbyBtn = screen.getByTestId('voting-back-to-lobby-button');
    fireEvent.click(backLobbyBtn);
    expect(onBackToLobby).toHaveBeenCalledTimes(1);
  });

  it('associates aria-labelledby with the unique heading id (useId)', () => {
    render(
      <MemoryRouter>
        <VotingErrorState kind="rejected" roomCode="AB12CD" />
      </MemoryRouter>,
    );

    const section = screen.getByTestId('voting-error-state');
    const heading = screen.getByRole('heading', { level: 1, name: 'Submission Failed' });

    expect(section.getAttribute('aria-labelledby')).toBeTruthy();
    expect(section.getAttribute('aria-labelledby')).toBe(heading.getAttribute('id'));
  });
});
