import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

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
  it('renders locked view with Undo/edit disabled (AC-04.3)', () => {
    render(<VotingSubmittedView roomCode="AB12CD" roster={mockRoster} myParticipantId="p-1" />);

    // Header & success state
    expect(screen.getByTestId('voting-submitted-title')).toHaveTextContent('Votes Submitted!');

    // Check Undo button is explicitly disabled
    const undoButton = screen.getByTestId('undo-vote-button');
    expect(undoButton).toBeDisabled();
    expect(undoButton).toHaveTextContent('Undo vote (Locked)');

    // Explanatory note
    expect(
      screen.getByText('Submitted votes are final and cannot be edited or undone.'),
    ).toBeInTheDocument();
  });

  it('renders Epic 4 handoff waiting message when participants are still pending', () => {
    render(<VotingSubmittedView roomCode="AB12CD" roster={mockRoster} myParticipantId="p-1" />);

    const handoffStatus = screen.getByTestId('voting-handoff-status');
    expect(handoffStatus).toHaveTextContent('Waiting for the rest of the group (1 of 2 submitted)');
    expect(handoffStatus).toHaveTextContent('Results will appear once everyone finishes.');
  });

  it('renders ready message when all participants have submitted', () => {
    const allSubmittedRoster: ParticipantVoteStatusDto[] = mockRoster.map((p) => ({
      ...p,
      status: 'SUBMITTED',
    }));

    render(
      <VotingSubmittedView roomCode="AB12CD" roster={allSubmittedRoster} myParticipantId="p-1" />,
    );

    const handoffStatus = screen.getByTestId('voting-handoff-status');
    expect(handoffStatus).toHaveTextContent('Everyone has voted! Preparing group results…');
  });

  it('embeds Group Vote Status panel (T15)', () => {
    render(<VotingSubmittedView roomCode="AB12CD" roster={mockRoster} myParticipantId="p-1" />);

    // VoteStatusPanel is embedded inline
    expect(screen.getByTestId('vote-status-panel')).toBeInTheDocument();
    expect(screen.getByText('Quang Huy')).toBeInTheDocument();
    expect(screen.getByText('Thao Vy')).toBeInTheDocument();
  });
});
