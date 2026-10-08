import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import * as rooms from '../api/rooms';
import type { LobbyStateDto } from '../api/types';
import { getErrorMessage } from '../lib/errors';
import { getSession, saveSession } from '../lib/session';
import type { MockRoom } from '../mocks/fixtures';
import { MOCK_ROOMS_STORAGE_KEY, mockRoomStore } from '../mocks/room-store';
import { routes } from '../routes';
import { useLobbyStore } from '../stores/lobby';

// F6 checks REST/UI; realtime lifecycle and socket events have separate F7 coverage.
vi.mock('../lib/lobby-realtime', () => ({ watchLobby: vi.fn(() => () => {}) }));

const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const close = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
beforeAll(() => {
  // jsdom has no native dialog API; real-browser checks cover modality/focus trapping.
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
beforeEach(() => {
  localStorage.clear();
  mockRoomStore.reset();
  useLobbyStore.getState().reset();
});
afterEach(() => {
  vi.restoreAllMocks();
  if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
});
function credential(code = 'FIVE00', position = 1) {
  const base = code === 'FIVE00' ? 100 : code === 'FULL00' ? 200 : code === 'EXPIRE' ? 400 : 0;
  return {
    participantId: `00000000-0000-4000-8000-${String(base + position).padStart(12, '0')}`,
    participantToken: `mock-token-${code}-${position}`,
  };
}
function renderAt(path: string, strict = false) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const element = <RouterProvider router={router} />;
  return { router, ...render(strict ? <StrictMode>{element}</StrictMode> : element) };
}
function setup(code = 'FIVE00', position = 1, strict = false) {
  saveSession(code, credential(code, position));
  return renderAt(`/room/${code}`, strict);
}
async function loaded() {
  return screen.findByRole('heading', { name: /^Participants \(/ });
}
function changeRoom(code: string, change: (room: MockRoom) => void) {
  const snapshot = JSON.parse(localStorage.getItem(MOCK_ROOMS_STORAGE_KEY)!) as {
    rooms: MockRoom[];
  };
  const room = snapshot.rooms.find((candidate) => candidate.dto.roomCode === code)!;
  change(room);
  room.dto.participantCount = room.participants.length;
  localStorage.setItem(MOCK_ROOMS_STORAGE_KEY, JSON.stringify(snapshot));
}
async function openLeave() {
  await loaded();
  fireEvent.click(screen.getByRole('button', { name: 'Leave room' }));
  return screen.getByRole('dialog');
}
function confirm(dialog: HTMLElement) {
  fireEvent.submit(dialog.querySelector('form')!);
}

describe('Lobby and Leave (F6)', () => {
  it.each([
    ['AB12CD', 1],
    ['FIVE00', 5],
    ['FULL00', 10],
  ])('renders %s with %i participants and the Host/you indicators', async (code, count) => {
    const { unmount } = setup(String(code));
    expect(await loaded()).toHaveTextContent(`Participants (${count}/10)`);
    const list = screen.getByRole('list', { name: 'Participants' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(Number(count));
    expect(within(list).getAllByText('Host')).toHaveLength(1);
    expect(within(list).getAllByText('(you)')).toHaveLength(1);
    expect(screen.getByText(/HCMUT/)).toBeInTheDocument();
    expect(useLobbyStore.getState().state?.room.roomCode).toBe(code);
    expect(screen.queryByText(/mock-token/)).not.toBeInTheDocument();
    unmount();
    expect(useLobbyStore.getState().state).toBeNull();
  });
  it('counts grace-period members and greys their entries without removing them', async () => {
    setup();
    await loaded();
    const held = screen.getByText('Vy').closest('li')!;
    expect(held).toHaveClass('text-muted');
    expect(within(held).getByText('Reconnecting…')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();
  });
  it('redirects a missing session to Join without a protected Lobby request', async () => {
    const get = vi.spyOn(rooms, 'getLobby');
    const { router } = renderAt('/room/ab12cd');
    await waitFor(() => expect(router.state.location.pathname).toBe('/join/AB12CD'));
    expect(get).not.toHaveBeenCalled();
  });
  it('rejects a malformed room URL without making API requests', () => {
    const get = vi.spyOn(rooms, 'getLobby');
    renderAt('/room/BAD');
    expect(screen.getByRole('heading', { name: 'Invalid room code' })).toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });
  it.each(['INVALID_SESSION', 'NOT_A_PARTICIPANT'])(
    'clears %s credentials and returns to Join',
    async (code) => {
      vi.spyOn(rooms, 'getLobby').mockRejectedValue(new ApiError(code, 'Private text', 401));
      const { router } = setup();
      await waitFor(() => expect(router.state.location.pathname).toBe('/join/FIVE00'));
      expect(getSession('FIVE00')).toBeNull();
      expect(useLobbyStore.getState().state).toBeNull();
    },
  );
  it.each(['ROOM_CLOSED', 'ROOM_EXPIRED'])(
    'shows %s without automatic redirect or a retry action',
    async (code) => {
      vi.spyOn(rooms, 'getLobby').mockRejectedValue(new ApiError(code, 'Private text', 410));
      const { router } = setup();
      expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage(code));
      expect(router.state.location.pathname).toBe('/room/FIVE00');
      expect(screen.getByRole('link', { name: 'Back to Home' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    },
  );
  it.each(['NETWORK_ERROR', 'NOT_FOUND'])(
    'preserves the session on %s and retries loading',
    async (code) => {
      const get = vi
        .spyOn(rooms, 'getLobby')
        .mockRejectedValue(new ApiError(code, 'SQL private text', 0));
      setup();
      expect(
        await screen.findByRole('heading', { name: 'Unable to load lobby' }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/SQL/)).not.toBeInTheDocument();
      expect(getSession('FIVE00')).not.toBeNull();
      get.mockRestore();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await loaded();
    },
  );
  it('ignores a late snapshot after changing rooms and replaces the full store', async () => {
    const old = await rooms.getLobby('FIVE00', credential().participantToken);
    const actual = rooms.getLobby;
    let resolve!: (state: LobbyStateDto) => void;
    const get = vi
      .spyOn(rooms, 'getLobby')
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      )
      .mockImplementation(actual);
    const { router } = setup();
    saveSession('AB12CD', credential('AB12CD'));
    await waitFor(() => expect(get).toHaveBeenCalled());
    await act(() => router.navigate('/room/AB12CD'));
    await loaded();
    expect(get.mock.calls[0]![2]?.aborted).toBe(true);
    await act(async () => resolve(old));
    expect(useLobbyStore.getState().state?.room.roomCode).toBe('AB12CD');
    expect(screen.queryByText('Vy')).not.toBeInTheDocument();
  });
  it('does not display data from a response for another room', async () => {
    const wrong = await rooms.getLobby('AB12CD', credential('AB12CD').participantToken);
    vi.spyOn(rooms, 'getLobby').mockResolvedValue(wrong);
    setup();
    expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage('INVALID_RESPONSE'));
    expect(screen.queryByRole('list', { name: 'Participants' })).not.toBeInTheDocument();
    expect(getSession('FIVE00')).not.toBeNull();
  });
  it('does not clear a replacement credential when an old lookup fails', async () => {
    const actual = rooms.getLobby;
    vi.spyOn(rooms, 'getLobby')
      .mockImplementationOnce(async () => {
        saveSession('FIVE00', credential('FIVE00', 2));
        throw new ApiError('INVALID_SESSION', 'Old token', 401);
      })
      .mockImplementation(actual);
    setup();
    await loaded();
    expect(getSession('FIVE00')).toEqual(credential('FIVE00', 2));
    expect(within(screen.getByText('An').closest('li')!).getByText('(you)')).toBeInTheDocument();
  });
  it('uses a replacement session instead of a late successful lookup for the old participant', async () => {
    const old = await rooms.getLobby('FIVE00', credential().participantToken);
    const actual = rooms.getLobby;
    vi.spyOn(rooms, 'getLobby')
      .mockImplementationOnce(async () => {
        saveSession('FIVE00', credential('FIVE00', 2));
        return old;
      })
      .mockImplementation(actual);
    setup();
    await loaded();
    expect(within(screen.getByText('An').closest('li')!).getByText('(you)')).toBeInTheDocument();
    const dialog = await openLeave();
    expect(within(dialog).getByRole('heading', { name: 'Leave room?' })).toBeInTheDocument();
  });
  it('copies the invite link and code, announcing success only after clipboard resolves', async () => {
    let resolve!: () => void;
    const write = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((done) => {
            resolve = done;
          }),
      )
      .mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: write },
    });
    setup();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }));
    expect(screen.queryByText('Invite link copied.')).not.toBeInTheDocument();
    await act(async () => resolve());
    expect(screen.getByRole('status')).toHaveTextContent('Invite link copied.');
    expect(write).toHaveBeenCalledWith(useLobbyStore.getState().state!.room.shareUrl);
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await screen.findByText('Room code copied.');
    expect(write).toHaveBeenLastCalledWith('FIVE00');
  });
  it.each([false, true])(
    'provides manual copy when clipboard is missing/rejects (%s)',
    async (rejects) => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: rejects
          ? { writeText: vi.fn().mockRejectedValue(new Error('Browser private details')) }
          : undefined,
      });
      setup();
      await loaded();
      fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }));
      expect(await screen.findByRole('textbox', { name: 'Value to copy' })).toHaveValue(
        useLobbyStore.getState().state!.room.shareUrl,
      );
      expect(screen.queryByText(/private details/)).not.toBeInTheDocument();
    },
  );
  it('Guest cancel keeps membership; confirmed Leave removes membership and frees the nickname', async () => {
    const { router } = setup('FIVE00', 2);
    let dialog = await openLeave();
    expect(within(dialog).getByRole('heading', { name: 'Leave room?' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(getSession('FIVE00')).not.toBeNull();
    dialog = await openLeave();
    confirm(dialog);
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(getSession('FIVE00')).toBeNull();
    expect(useLobbyStore.getState().state).toBeNull();
    const state = await rooms.getLobby('FIVE00', credential().participantToken);
    expect(state.participants.some((person) => person.nickname === 'An')).toBe(false);
    expect(state.room.participantCount).toBe(4);
    expect((await rooms.joinRoom('FIVE00', { nickname: 'An' })).participant.role).toBe('GUEST');
  });
  it('treats INVALID_SESSION on Leave as successful cleanup', async () => {
    const { router } = setup('FIVE00', 2);
    const dialog = await openLeave();
    await mockRoomStore.run(() =>
      mockRoomStore.leave('FIVE00', credential('FIVE00', 2).participantToken, {}),
    );
    confirm(dialog);
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(getSession('FIVE00')).toBeNull();
  });
  it('Host selects only another CONNECTED member and transfers the Host role through Leave', async () => {
    const { router } = setup();
    const dialog = await openLeave();
    expect(within(dialog).getAllByRole('radio')).toHaveLength(3);
    expect(within(dialog).queryByRole('radio', { name: 'Thy' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('radio', { name: 'Vy' })).not.toBeInTheDocument();
    const leave = vi.spyOn(rooms, 'leaveRoom');
    confirm(dialog);
    expect(leave).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('button', { name: 'Transfer host and leave' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'An' }));
    confirm(dialog);
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(leave).toHaveBeenCalledWith(
      'FIVE00',
      credential().participantToken,
      credential('FIVE00', 2).participantId,
      expect.any(AbortSignal),
    );
    const state = await rooms.getLobby('FIVE00', credential('FIVE00', 2).participantToken);
    expect(state.participants[0]?.nickname).toBe('An');
    expect(state.participants[0]?.role).toBe('HOST');
    expect(state.room.participantCount).toBe(4);
    expect(getSession('FIVE00')).toBeNull();
  });
  it.each(['alone', 'others in grace'])(
    'warns before Host Leave closes a room (%s)',
    async (variant) => {
      if (variant === 'others in grace')
        changeRoom('AB12CD', (room) => {
          const guest = JSON.parse(localStorage.getItem(MOCK_ROOMS_STORAGE_KEY)!) as {
            rooms: MockRoom[];
          };
          const member = guest.rooms.find((r) => r.dto.roomCode === 'FIVE00')!.participants[1]!;
          room.participants.push({
            ...member,
            dto: { ...member.dto, connectionStatus: 'GRACE_PERIOD' },
          });
        });
      const { router } = setup('AB12CD');
      const dialog = await openLeave();
      expect(
        within(dialog).getByText('Leaving will close the room for everyone.'),
      ).toBeInTheDocument();
      confirm(dialog);
      await waitFor(() => expect(router.state.location.pathname).toBe('/'));
      await expect(rooms.getPreview('AB12CD')).rejects.toMatchObject({ code: 'ROOM_CLOSED' });
    },
  );
  it('retains session and membership on a Leave network failure and allows retry', async () => {
    const leave = vi
      .spyOn(rooms, 'leaveRoom')
      .mockRejectedValue(new ApiError('NETWORK_ERROR', 'SQL hidden', 0));
    const { router } = setup('FIVE00', 2);
    const dialog = await openLeave();
    confirm(dialog);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      getErrorMessage('NETWORK_ERROR'),
    );
    expect(getSession('FIVE00')).not.toBeNull();
    expect(router.state.location.pathname).toBe('/room/FIVE00');
    expect(screen.queryByText(/SQL/)).not.toBeInTheDocument();
    leave.mockRestore();
    confirm(dialog);
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
  it('refreshes a disconnected successor and requires a new explicit choice', async () => {
    setup();
    const dialog = await openLeave();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'An' }));
    changeRoom('FIVE00', (room) => {
      room.participants[1]!.dto.connectionStatus = 'GRACE_PERIOD';
    });
    confirm(dialog);
    await within(dialog).findByRole('alert');
    await waitFor(() =>
      expect(within(dialog).queryByRole('radio', { name: 'An' })).not.toBeInTheDocument(),
    );
    expect(within(dialog).getByRole('button', { name: 'Transfer host and leave' })).toBeDisabled();
    expect(getSession('FIVE00')).not.toBeNull();
  });
  it('refreshes NEW_HOST_REQUIRED when a Guest becomes Host before leaving', async () => {
    setup('FIVE00', 2);
    const dialog = await openLeave();
    changeRoom('FIVE00', (room) => {
      room.participants[0]!.dto.role = 'GUEST';
      room.participants[1]!.dto.role = 'HOST';
    });
    confirm(dialog);
    await within(dialog).findByRole('heading', { name: 'Choose the new host' });
    await waitFor(() => expect(within(dialog).getByRole('radio', { name: 'Thy' })).toBeEnabled());
    expect(within(dialog).getByRole('button', { name: 'Transfer host and leave' })).toBeDisabled();
    expect(getSession('FIVE00')).not.toBeNull();
  });
  it('does not leave using an old token if storage now holds a different participant', async () => {
    const { router } = setup();
    const dialog = await openLeave();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'An' }));
    const leave = vi.spyOn(rooms, 'leaveRoom');
    saveSession('FIVE00', credential('FIVE00', 2));
    confirm(dialog);
    await waitFor(() => expect(router.state.location.pathname).toBe('/room/FIVE00'));
    await waitFor(() =>
      expect(within(screen.getByText('An').closest('li')!).getByText('(you)')).toBeInTheDocument(),
    );
    expect(leave).not.toHaveBeenCalled();
    expect(getSession('FIVE00')).toEqual(credential('FIVE00', 2));
  });
  it.each(['ROOM_CLOSED', 'ROOM_EXPIRED', 'NOT_A_PARTICIPANT'])(
    'handles %s returned during Leave without showing stale membership',
    async (code) => {
      vi.spyOn(rooms, 'leaveRoom').mockRejectedValue(new ApiError(code, 'Private details', 410));
      const { router } = setup('FIVE00', 2);
      confirm(await openLeave());
      if (code === 'NOT_A_PARTICIPANT') {
        await waitFor(() => expect(router.state.location.pathname).toBe('/join/FIVE00'));
        expect(getSession('FIVE00')).toBeNull();
      } else {
        expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage(code));
        expect(router.state.location.pathname).toBe('/room/FIVE00');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.queryByRole('list', { name: 'Participants' })).not.toBeInTheDocument();
        expect(getSession('FIVE00')).not.toBeNull();
      }
      expect(useLobbyStore.getState().state).toBeNull();
    },
  );
  it('blocks another Leave if refreshing a rejected successor fails, then allows refresh', async () => {
    setup();
    const dialog = await openLeave();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'An' }));
    const leave = vi
      .spyOn(rooms, 'leaveRoom')
      .mockRejectedValue(new ApiError('INVALID_NEW_HOST', 'Private', 400));
    const get = vi
      .spyOn(rooms, 'getLobby')
      .mockRejectedValue(new ApiError('NETWORK_ERROR', 'Private', 0));
    confirm(dialog);
    await within(dialog).findByRole('button', { name: 'Refresh participants' });
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Refresh participants' })).toBeEnabled(),
    );
    confirm(dialog);
    expect(leave).toHaveBeenCalledTimes(1);
    get.mockRestore();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Refresh participants' }));
    await waitFor(() =>
      expect(
        within(dialog).queryByRole('button', { name: 'Refresh participants' }),
      ).not.toBeInTheDocument(),
    );
    expect(within(dialog).getByRole('button', { name: 'Transfer host and leave' })).toBeDisabled();
  });
  it('prevents duplicate Leave requests, keeps busy dialog open on Escape and ignores late completion after unmount', async () => {
    let resolve!: () => void;
    const leave = vi.spyOn(rooms, 'leaveRoom').mockImplementation(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    );
    const { unmount } = setup('FIVE00', 2);
    const dialog = await openLeave();
    confirm(dialog);
    confirm(dialog);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent(dialog, new Event('cancel', { bubbles: false, cancelable: true }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    unmount();
    expect(leave.mock.calls[0]![3]?.aborted).toBe(true);
    await act(async () => resolve());
    expect(getSession('FIVE00')).not.toBeNull();
    expect(useLobbyStore.getState().state).toBeNull();
  });
  it('keeps keyboard focus inside the modal after selecting a non-first successor', async () => {
    setup();
    const dialog = await openLeave();
    const selectedRadio = within(dialog).getByRole('radio', { name: 'Bảo' });
    fireEvent.click(selectedRadio);
    const submit = within(dialog).getByRole('button', { name: 'Transfer host and leave' });
    selectedRadio.focus();
    fireEvent.keyDown(selectedRadio, { key: 'Tab', shiftKey: true });
    expect(submit).toHaveFocus();
    fireEvent.keyDown(submit, { key: 'Tab' });
    expect(selectedRadio).toHaveFocus();
  });
  it('opens and cancels the native dialog under StrictMode, returning focus to Leave', async () => {
    setup('FIVE00', 2, true);
    await loaded();
    const trigger = screen.getByRole('button', { name: 'Leave room' });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog');
    const cancelButton = within(dialog).getByRole('button', { name: 'Cancel' });
    const confirmButton = within(dialog).getByRole('button', { name: 'Leave room' });
    confirmButton.focus();
    fireEvent.keyDown(confirmButton, { key: 'Tab' });
    expect(cancelButton).toHaveFocus();
    fireEvent.keyDown(cancelButton, { key: 'Tab', shiftKey: true });
    expect(confirmButton).toHaveFocus();
    cancelButton.focus();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
