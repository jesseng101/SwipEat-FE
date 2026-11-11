import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import { getLobby, leaveRoom } from '../api/rooms';
import type { LobbyStateDto, ParticipantDto } from '../api/types';
import { getSession, saveSession } from '../lib/session';
import { RoundLeaveControl } from './RoundLeaveControl';

vi.mock('../api/rooms', () => ({ getLobby: vi.fn(), leaveRoom: vi.fn() }));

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

const ROOM = 'AB12CD';
const ME = '00000000-0000-4000-8000-000000000001';
const TOKEN = 'a'.repeat(32);

function person(id: string, nickname: string, over: Partial<ParticipantDto> = {}): ParticipantDto {
  return {
    participantId: id,
    nickname,
    role: 'GUEST',
    connectionStatus: 'CONNECTED',
    joinedAt: '2026-10-30T08:00:00.000Z',
    ...over,
  };
}
const BAO = '00000000-0000-4000-8000-000000000002';
const AN = '00000000-0000-4000-8000-000000000003';

function lobby(participants: ParticipantDto[]): LobbyStateDto {
  return { room: { roomCode: ROOM, status: 'ACTIVE' }, participants } as unknown as LobbyStateDto;
}

function renderControl(inRound = true) {
  const router = createMemoryRouter(
    [
      { path: '/', element: <p>Home</p> },
      { path: '/join/:roomCode', element: <p>Join</p> },
      {
        path: '/room/:roomCode/status',
        element: <RoundLeaveControl roomCode={ROOM} inRound={inRound} />,
      },
    ],
    { initialEntries: [`/room/${ROOM}/status`] },
  );
  return render(<RouterProvider router={router} />);
}

beforeEach(() => {
  vi.mocked(getLobby).mockReset();
  vi.mocked(leaveRoom).mockReset();
  localStorage.clear();
  saveSession(ROOM, { participantId: ME, participantToken: TOKEN });
});

describe('RoundLeaveControl (contract §10.2 #15)', () => {
  it('a Guest leaves from a round screen after a confirmation that names the effect', async () => {
    vi.mocked(getLobby).mockResolvedValue(
      lobby([person(ME, 'Minh'), person(BAO, 'Bao', { role: 'HOST' })]),
    );
    vi.mocked(leaveRoom).mockResolvedValue(undefined);
    renderControl();

    fireEvent.click(screen.getByTestId('round-leave-button'));
    expect(await screen.findByRole('heading', { name: 'Leave room?' })).toBeInTheDocument();
    expect(screen.getByText(/Leaving removes your criteria/)).toBeInTheDocument();
    expect(leaveRoom).not.toHaveBeenCalled();

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Leave room' }));
    expect(await screen.findByText('Home')).toBeInTheDocument();
    expect(leaveRoom).toHaveBeenCalledWith(ROOM, TOKEN, undefined, expect.any(AbortSignal));
    expect(getSession(ROOM)).toBeNull();
  });

  it('a waiting participant sees no round note', async () => {
    vi.mocked(getLobby).mockResolvedValue(lobby([person(ME, 'Minh')]));
    renderControl(false);
    fireEvent.click(screen.getByTestId('round-leave-button'));
    await screen.findByRole('heading', { name: 'Leave room?' });
    expect(screen.queryByText(/Leaving removes your criteria/)).not.toBeInTheDocument();
  });

  it('cancel closes the dialog without leaving', async () => {
    vi.mocked(getLobby).mockResolvedValue(lobby([person(ME, 'Minh')]));
    renderControl();
    fireEvent.click(screen.getByTestId('round-leave-button'));
    await screen.findByRole('heading', { name: 'Leave room?' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Leave room?' })).not.toBeInTheDocument(),
    );
    expect(leaveRoom).not.toHaveBeenCalled();
    expect(getSession(ROOM)).not.toBeNull();
  });

  it('a Host must choose a connected participant to take over, then leaves', async () => {
    vi.mocked(getLobby).mockResolvedValue(
      lobby([
        person(ME, 'Thy', { role: 'HOST' }),
        person(BAO, 'Bao'),
        person(AN, 'An', { connectionStatus: 'GRACE_PERIOD' }),
      ]),
    );
    vi.mocked(leaveRoom).mockResolvedValue(undefined);
    renderControl();

    fireEvent.click(screen.getByTestId('round-leave-button'));
    expect(await screen.findByRole('heading', { name: 'Choose the new host' })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'An' })).not.toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Transfer host and leave' });
    expect(confirm).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: 'Bao' }));
    fireEvent.click(confirm);
    expect(await screen.findByText('Home')).toBeInTheDocument();
    expect(leaveRoom).toHaveBeenCalledWith(ROOM, TOKEN, BAO, expect.any(AbortSignal));
  });

  it('a Host with nobody else connected closes the room', async () => {
    vi.mocked(getLobby).mockResolvedValue(lobby([person(ME, 'Thy', { role: 'HOST' })]));
    vi.mocked(leaveRoom).mockResolvedValue(undefined);
    renderControl();
    fireEvent.click(screen.getByTestId('round-leave-button'));
    expect(await screen.findByRole('heading', { name: 'Close room?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close room and leave' }));
    expect(await screen.findByText('Home')).toBeInTheDocument();
    expect(leaveRoom).toHaveBeenCalledWith(ROOM, TOKEN, undefined, expect.any(AbortSignal));
  });

  it('INVALID_SESSION from the server still counts as left', async () => {
    vi.mocked(getLobby).mockResolvedValue(lobby([person(ME, 'Minh')]));
    vi.mocked(leaveRoom).mockRejectedValue(new ApiError('INVALID_SESSION', 'gone', 401));
    renderControl();
    fireEvent.click(screen.getByTestId('round-leave-button'));
    await screen.findByRole('heading', { name: 'Leave room?' });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Leave room' }));
    expect(await screen.findByText('Home')).toBeInTheDocument();
    expect(getSession(ROOM)).toBeNull();
  });

  it('a failed Leave keeps the dialog open with a readable message', async () => {
    vi.mocked(getLobby).mockResolvedValue(lobby([person(ME, 'Minh')]));
    vi.mocked(leaveRoom).mockRejectedValue(new ApiError('INTERNAL_ERROR', 'boom', 500));
    renderControl();
    fireEvent.click(screen.getByTestId('round-leave-button'));
    await screen.findByRole('heading', { name: 'Leave room?' });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Leave room' }));
    expect(await screen.findByRole('alert')).not.toHaveTextContent(/INTERNAL_ERROR/);
    expect(screen.getByRole('heading', { name: 'Leave room?' })).toBeInTheDocument();
    expect(getSession(ROOM)).not.toBeNull();
  });

  it('a lost session while opening the dialog goes to the join page', async () => {
    vi.mocked(getLobby).mockRejectedValue(new ApiError('INVALID_SESSION', 'gone', 401));
    renderControl();
    fireEvent.click(screen.getByTestId('round-leave-button'));
    expect(await screen.findByText('Join')).toBeInTheDocument();
  });
});
