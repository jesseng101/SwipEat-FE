import { fireEvent, render, screen } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ParticipantDto } from '../api/types';
import { LeaveRoomDialog } from './LeaveRoomDialog';

const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const close = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');

beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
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

const mockCandidates: ParticipantDto[] = [
  {
    participantId: 'p-1',
    nickname: 'Bảo',
    role: 'GUEST',
    connectionStatus: 'CONNECTED',
    joinedAt: '2026-10-01T08:00:00.000Z',
  },
  {
    participantId: 'p-2',
    nickname: 'Huy',
    role: 'GUEST',
    connectionStatus: 'CONNECTED',
    joinedAt: '2026-10-01T08:05:00.000Z',
  },
];

describe('UI Component: LeaveRoomDialog', () => {
  it('renders guest mode with confirmation and cancel buttons', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <LeaveRoomDialog
        mode="guest"
        candidates={[]}
        selected=""
        onSelect={vi.fn()}
        busy={false}
        refreshRequired={false}
        onRefresh={vi.fn()}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Leave room?' })).toBeInTheDocument();
    expect(
      screen.getByText('You will leave this room. To return, join again with a nickname.'),
    ).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: 'Leave room' });
    expect(confirmBtn).toBeEnabled();
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    fireEvent.click(cancelBtn);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders transfer mode: requires selecting a successor before confirming', () => {
    const onSelect = vi.fn();
    const onConfirm = vi.fn();

    const { rerender } = render(
      <LeaveRoomDialog
        mode="transfer"
        candidates={mockCandidates}
        selected=""
        onSelect={onSelect}
        busy={false}
        refreshRequired={false}
        onRefresh={vi.fn()}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Choose the new host' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Transfer host and leave' })).toBeDisabled();

    // Select candidate
    const radioBao = screen.getByRole('radio', { name: 'Bảo' });
    fireEvent.click(radioBao);
    expect(onSelect).toHaveBeenCalledWith('p-1');

    // Rerender with candidate selected
    rerender(
      <LeaveRoomDialog
        mode="transfer"
        candidates={mockCandidates}
        selected="p-1"
        onSelect={onSelect}
        busy={false}
        refreshRequired={false}
        onRefresh={vi.fn()}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    const confirmBtn = screen.getByRole('button', { name: 'Transfer host and leave' });
    expect(confirmBtn).toBeEnabled();
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('renders close mode with warning when the host is alone', () => {
    const onConfirm = vi.fn();

    render(
      <LeaveRoomDialog
        mode="close"
        candidates={[]}
        selected=""
        onSelect={vi.fn()}
        busy={false}
        refreshRequired={false}
        onRefresh={vi.fn()}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Close room?' })).toBeInTheDocument();
    expect(screen.getByText('Leaving will close the room for everyone.')).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: 'Close room and leave' });
    expect(confirmBtn).toBeEnabled();
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
