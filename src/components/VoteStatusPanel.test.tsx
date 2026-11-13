import { fireEvent, render, screen } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ParticipantVoteStatusDto } from '../api/types';
import { VoteStatusPanel } from './VoteStatusPanel';

const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const close = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');

beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.open = true;
    }),
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.open = false;
    }),
  });
});

afterAll(() => {
  for (const [key, descriptor] of [
    ['showModal', showModal],
    ['close', close],
  ] as const) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, key, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, key);
  }
});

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

      // Check text + icon (not colour alone) and documented warn/ok tokens
      const statusP1 = screen.getByTestId('status-p-1');
      expect(statusP1).toHaveTextContent('✓');
      expect(statusP1).toHaveTextContent('Submitted');
      expect(statusP1).toHaveClass('text-ok-600', 'bg-ok-600/10', 'border-ok-600/30');
      expect(statusP1.className).not.toContain('green-50');

      const statusP2 = screen.getByTestId('status-p-2');
      expect(statusP2).toHaveTextContent('⏳');
      expect(statusP2).toHaveTextContent('Pending');
      expect(statusP2).toHaveClass('text-warn-700', 'bg-warn-50', 'border-warn-700/30');
      expect(statusP2.className).not.toContain('amber-');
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
    it('renders trigger button and opens drawer on click with native showModal', () => {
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
      expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalled();
      expect(screen.getByTestId('drawer-summary')).toHaveTextContent(
        '2 of 3 participants have submitted',
      );
      expect(screen.getByText('Quang Huy')).toBeInTheDocument();
    });

    it('closes drawer on close button click and restores focus to trigger button via cleanup', () => {
      render(<VoteStatusPanel roster={mockRoster} variant="drawer" />);

      const trigger = screen.getByTestId('vote-status-drawer-trigger');
      trigger.focus();
      fireEvent.click(trigger);

      expect(screen.getByTestId('vote-status-drawer')).toBeInTheDocument();

      // Click close button
      const closeBtn = screen.getByTestId('vote-status-drawer-close');
      fireEvent.click(closeBtn);

      // Drawer closed, dialog.close was called in effect cleanup, focus restored
      expect(screen.queryByTestId('vote-status-drawer')).not.toBeInTheDocument();
      expect(HTMLDialogElement.prototype.close).toHaveBeenCalled();
      expect(trigger).toHaveFocus();
    });

    it('closes drawer on dialog cancel event (Escape) and restores focus to trigger button', () => {
      render(<VoteStatusPanel roster={mockRoster} variant="drawer" />);

      const trigger = screen.getByTestId('vote-status-drawer-trigger');
      trigger.focus();
      fireEvent.click(trigger);

      const drawer = screen.getByTestId('vote-status-drawer');
      // Native <dialog> triggers onCancel upon Escape key; tested directly via cancel event
      fireEvent(drawer, new Event('cancel', { cancelable: true }));

      expect(screen.queryByTestId('vote-status-drawer')).not.toBeInTheDocument();
      expect(HTMLDialogElement.prototype.close).toHaveBeenCalled();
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

    it('announces polite message when a participant leaves the roster', () => {
      const { rerender } = render(<VoteStatusPanel roster={mockRoster} variant="inline" />);

      // Participant 3 (Bao Tran) leaves
      const rosterAfterLeave = mockRoster.filter((p) => p.participantId !== 'p-3');

      rerender(<VoteStatusPanel roster={rosterAfterLeave} variant="inline" />);

      expect(
        screen.getByText(
          'Bao Tran left the group. 1 of 2 participants have submitted their vote.',
          {
            selector: '.sr-only',
          },
        ),
      ).toBeInTheDocument();
    });

    it('announces polite message when a participant joins the roster', () => {
      const { rerender } = render(<VoteStatusPanel roster={mockRoster} variant="inline" />);

      // New participant joins
      const rosterAfterJoin: ParticipantVoteStatusDto[] = [
        ...mockRoster,
        {
          participantId: 'p-4',
          displayName: 'Minh',
          isHost: false,
          status: 'PENDING',
        },
      ];

      rerender(<VoteStatusPanel roster={rosterAfterJoin} variant="inline" />);

      expect(
        screen.getByText('Minh joined the group. 2 of 4 participants have submitted their vote.', {
          selector: '.sr-only',
        }),
      ).toBeInTheDocument();
    });
  });
});
