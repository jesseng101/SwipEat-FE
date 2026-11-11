import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ParticipantVoteStatusDto } from '../api/types';
import { VotingSubmittedView } from './VotingSubmittedView';

const mockRoster: ParticipantVoteStatusDto[] = [
  {
    participantId: 'p-1',
    displayName: 'Quang Huy',
    isHost: true,
    status: 'SUBMITTED',
  },
  {
    participantId: 'p-2',
    displayName: 'Thao Vy',
    isHost: false,
    status: 'PENDING',
  },
];

describe('VotingSubmittedView (WF-03 Submitted / Waiting for Results)', () => {
  it('renders locked view with spec title and non-editable indicator (AC-04.3, FR-27, D-10)', () => {
    const onBackToLobby = vi.fn();
    render(
      <VotingSubmittedView
        roster={mockRoster}
        myParticipantId="p-1"
        onBackToLobby={onBackToLobby}
      />,
    );

    // Spec title (FR-27, D-10)
    expect(screen.getByTestId('voting-submitted-title')).toHaveTextContent(
      'Submitted / Waiting for Results',
    );

    // Locked indicator (AC-04.3)
    const lockedIndicator = screen.getByTestId('voting-locked-indicator');
    expect(lockedIndicator).toHaveTextContent('Votes locked — choices cannot be edited');

    // Return to Lobby button
    const backBtn = screen.getByTestId('voting-submitted-back-lobby');
    fireEvent.click(backBtn);
    expect(onBackToLobby).toHaveBeenCalledTimes(1);
  });

  it('renders neutral waiting message when participants are still pending (compatible with Force Finish)', () => {
    render(<VotingSubmittedView roster={mockRoster} myParticipantId="p-1" />);

    const handoffStatus = screen.getByTestId('voting-handoff-status');
    expect(handoffStatus).toHaveTextContent('Waiting for the rest of the group (1 of 2 submitted)');
    expect(handoffStatus).toHaveTextContent('Waiting for results.');
    expect(handoffStatus).not.toHaveTextContent('Results will appear once everyone finishes');
  });

  it('renders neutral waiting message when all participants have submitted', () => {
    const allSubmittedRoster: ParticipantVoteStatusDto[] = mockRoster.map((p) => ({
      ...p,
      status: 'SUBMITTED',
    }));

    render(
      <VotingSubmittedView roster={allSubmittedRoster} myParticipantId="p-1" />,
    );

    const handoffStatus = screen.getByTestId('voting-handoff-status');
    expect(handoffStatus).toHaveTextContent(
      'All participants have submitted! Waiting for results…',
    );
  });

  it('embeds Group Vote Status panel (T15)', () => {
    render(<VotingSubmittedView roster={mockRoster} myParticipantId="p-1" />);

    // VoteStatusPanel is embedded inline
    expect(screen.getByTestId('vote-status-panel')).toBeInTheDocument();
    expect(screen.getByText('Quang Huy')).toBeInTheDocument();
    expect(screen.getByText('Thao Vy')).toBeInTheDocument();
  });
});
