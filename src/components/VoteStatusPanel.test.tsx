import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { ParticipantVoteStatusDto } from '../api/types';
import { VoteStatusPanel } from './VoteStatusPanel';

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
  {
    participantId: 'p-3',
    displayName: 'Bao Tran',
    isHost: false,
    status: 'SUBMITTED',
  },
];

describe('VoteStatusPanel (WF-06 Group Vote Status)', () => {
  describe('Inline variant', () => {
    it('renders all participants with text + icon (not colour alone)', () => {
      render(<VoteStatusPanel roster={mockRoster} myParticipantId="p-1" variant="inline" />);

      // Check title and summary
      expect(screen.getByTestId('vote-status-panel')).toBeInTheDocument();
      expect(screen.getByTestId('vote-status-summary')).toHaveTextContent('2 of 3 submitted');

      // Check participants
      expect(screen.getByText('Quang Huy')).toBeInTheDocument();
      expect(screen.getByTestId('badge-host-p-1')).toHaveTextContent('Host');
      expect(screen.getByTestId('badge-you-p-1')).toHaveTextContent('(You)');

      expect(screen.getByText('Thao Vy')).toBeInTheDocument();
      expect(screen.getByText('Bao Tran')).toBeInTheDocument();

      // Check text + icon (not colour alone)
      const statusP1 = screen.getByTestId('status-p-1');
      expect(statusP1).toHaveTextContent('✓');
      expect(statusP1).toHaveTextContent('Submitted');

      const statusP2 = screen.getByTestId('status-p-2');
      expect(statusP2).toHaveTextContent('⏳');
      expect(statusP2).toHaveTextContent('Pending');
    });

    it('enforces privacy: does not reveal swipe progress, counts of likes, or Super Like', () => {
      const { container } = render(<VoteStatusPanel roster={mockRoster} variant="inline" />);

      // Ensure no progress bars or counts exist in the panel
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      expect(container.textContent).not.toMatch(/super\s*like/i);
      expect(container.textContent).not.toMatch(/liked/i);
      expect(container.textContent).not.toMatch(/disliked/i);
      expect(container.textContent).not.toMatch(/card \d/i);
    });
  });

  describe('Drawer variant', () => {
    it('renders trigger button and opens drawer on click', () => {
      render(<VoteStatusPanel roster={mockRoster} myParticipantId="p-2" variant="drawer" />);

      // Drawer is initially closed
      expect(screen.queryByTestId('vote-status-drawer')).not.toBeInTheDocument();

      // Trigger button with badge
      const trigger = screen.getByTestId('vote-status-drawer-trigger');
      expect(trigger).toHaveTextContent('Group Votes');
      expect(screen.getByTestId('vote-status-trigger-badge')).toHaveTextContent('2/3');

      // Click to open
      fireEvent.click(trigger);

      // Drawer is open
      const drawer = screen.getByTestId('vote-status-drawer');
      expect(drawer).toBeInTheDocument();
      expect(screen.getByTestId('drawer-summary')).toHaveTextContent(
        '2 of 3 participants have submitted',
      );
      expect(screen.getByText('Quang Huy')).toBeInTheDocument();
    });

    it('closes drawer on close button click and restores focus to trigger button', () => {
      render(<VoteStatusPanel roster={mockRoster} variant="drawer" />);

      const trigger = screen.getByTestId('vote-status-drawer-trigger');
      trigger.focus();
      fireEvent.click(trigger);

      expect(screen.getByTestId('vote-status-drawer')).toBeInTheDocument();

      // Click close button
      const closeBtn = screen.getByTestId('vote-status-drawer-close');
      fireEvent.click(closeBtn);

      // Drawer closed
      expect(screen.queryByTestId('vote-status-drawer')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('closes drawer on Escape key and restores focus to trigger button', () => {
      render(<VoteStatusPanel roster={mockRoster} variant="drawer" />);

      const trigger = screen.getByTestId('vote-status-drawer-trigger');
      trigger.focus();
      fireEvent.click(trigger);

      const drawer = screen.getByTestId('vote-status-drawer');
      fireEvent.keyDown(drawer, { key: 'Escape' });

      expect(screen.queryByTestId('vote-status-drawer')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });
  });

  describe('Live update handling', () => {
    it('reflects updated roster state when prop updates and announces via aria-live', () => {
      const { rerender } = render(<VoteStatusPanel roster={mockRoster} variant="inline" />);

      expect(screen.getByTestId('status-p-2')).toHaveTextContent('Pending');
      expect(screen.getByTestId('vote-status-summary')).toHaveTextContent('2 of 3 submitted');

      // Update participant 2 from PENDING to SUBMITTED
      const updatedRoster: ParticipantVoteStatusDto[] = mockRoster.map((p) =>
        p.participantId === 'p-2' ? { ...p, status: 'SUBMITTED' } : p,
      );

      rerender(<VoteStatusPanel roster={updatedRoster} variant="inline" />);

      expect(screen.getByTestId('status-p-2')).toHaveTextContent('Submitted');
      expect(screen.getByTestId('vote-status-summary')).toHaveTextContent('3 of 3 submitted');
      expect(
        screen.getByText('3 of 3 participants have submitted their vote.', {
          selector: '.sr-only',
        }),
      ).toBeInTheDocument();
    });
  });
});
