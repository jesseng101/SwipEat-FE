import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as rooms from '../api/rooms';
import type { LobbyStateDto } from '../api/types';
import { env } from '../config/env';
import { getErrorMessage } from '../lib/errors';
import { clearSession, getSession, saveSession } from '../lib/session';
import * as socketModule from '../lib/socket';
import type { LobbySocket } from '../lib/socket';
import { mockRoomStore } from '../mocks/room-store';
import { routes } from '../routes';
import { useLobbyStore } from '../stores/lobby';
import { FakeLobbySocket } from '../test/lobby-socket';

vi.mock('../lib/socket', () => ({ connectLobby: vi.fn() }));
const dialogMethods = ['showModal', 'close'] as const;
const originalDialogMethods = dialogMethods.map((name) =>
  Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name),
);
beforeAll(() => {
  // jsdom does not implement the native dialog methods.
  for (const name of dialogMethods)
    Object.defineProperty(HTMLDialogElement.prototype, name, {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = name === 'showModal';
      },
    });
});
afterAll(() => {
  dialogMethods.forEach((name, index) => {
    const original = originalDialogMethods[index];
    if (original) Object.defineProperty(HTMLDialogElement.prototype, name, original);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  });
});
const host = {
  participantId: '00000000-0000-4000-8000-000000000101',
  participantToken: 'mock-token-FIVE00-1',
};
let socket: FakeLobbySocket;
let state: LobbyStateDto;
beforeEach(async () => {
  localStorage.clear();
  mockRoomStore.reset();
  useLobbyStore.getState().reset();
  vi.clearAllMocks();
  saveSession('FIVE00', host);
  state = await rooms.getLobby('FIVE00', host.participantToken);
  socket = new FakeLobbySocket();
  vi.mocked(socketModule.connectLobby).mockReturnValue(socket as unknown as LobbySocket);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  env.useMock = false;
});
function setup(strict = false) {
  const router = createMemoryRouter(routes, { initialEntries: ['/room/FIVE00'] });
  const content = <RouterProvider router={router} />;
  return { router, ...render(strict ? <StrictMode>{content}</StrictMode> : content) };
}
async function ready() {
  await screen.findByRole('heading', { name: 'Participants (5/10)' });
  if (!env.useMock) await waitFor(() => expect(socket.connect).toHaveBeenCalled());
}
function event(name: string, ...args: unknown[]) {
  act(() => socket.server(name, ...args));
}

describe('Lobby realtime UI (F7)', () => {
  it('lets the Host close the room when every successor disconnects while Leave is open', async () => {
    vi.spyOn(rooms, 'getLobby').mockResolvedValue(state);
    setup();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Leave room' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Choose the new host');
    const next = structuredClone(state);
    for (const person of next.participants) {
      if (person.participantId !== host.participantId) person.connectionStatus = 'GRACE_PERIOD';
    }
    next.lastEvent = { type: 'PARTICIPANT_DISCONNECTED', nickname: 'An' };
    event('lobby:state', next);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Leaving will close the room for everyone.');
    expect(within(dialog).getByRole('button', { name: 'Close room and leave' })).toBeEnabled();
    event('lobby:state', {
      ...state,
      lastEvent: { type: 'PARTICIPANT_RECONNECTED', nickname: 'An' },
    });
    expect(dialog).toHaveTextContent('Choose the new host');
    expect(within(dialog).getByRole('button', { name: 'Transfer host and leave' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'An' }));
    expect(within(dialog).getByRole('button', { name: 'Transfer host and leave' })).toBeEnabled();
  });

  it('shows a reconnect banner, resyncs and replaces the list without refreshing', async () => {
    setup();
    await ready();
    // The first connection is not a reconnect, so no banner yet.
    expect(screen.queryByText(/Your room membership is kept briefly/)).not.toBeInTheDocument();
    event('connect');
    expect(screen.queryByText(/Your room membership is kept briefly/)).not.toBeInTheDocument();
    const next: LobbyStateDto = {
      ...state,
      room: { ...state.room, participantCount: 4 },
      participants: state.participants.filter((p) => p.nickname !== 'An'),
      lastEvent: { type: 'PARTICIPANT_LEFT', nickname: 'An' },
    };
    event('lobby:state', next);
    expect(screen.getByRole('heading', { name: 'Participants (4/10)' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Participants' })).queryByText('An'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('An left.')).toBeInTheDocument();
    event('disconnect');
    expect(screen.getByText(/Your room membership is kept briefly/)).toBeInTheDocument();
    event('connect');
    act(() => socket.ack(next));
    expect(socket.emit).toHaveBeenCalledTimes(2);
  });
  it('updates Host badges and uses the new Host name in the toast', async () => {
    setup();
    await ready();
    const next = structuredClone(state);
    next.participants[0]!.role = 'GUEST';
    next.participants[1]!.role = 'HOST';
    next.lastEvent = {
      type: 'HOST_CHANGED',
      nickname: 'Thy',
      newHostParticipantId: next.participants[1]!.participantId,
    };
    event('lobby:state', next);
    const list = screen.getByRole('list', { name: 'Participants' });
    expect(
      within(within(list).getByText('An').closest('li')!).getByText('Host'),
    ).toBeInTheDocument();
    expect(
      within(within(list).getByText('Thy').closest('li')!).queryByText('Host'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('An is now the host.')).toBeInTheDocument();
  });
  it('does not replace valid membership with a sync error or show raw server text', async () => {
    vi.spyOn(rooms, 'getLobby').mockResolvedValue(state);
    setup();
    await ready();
    event('connect');
    const readsBeforeFallback = vi.mocked(rooms.getLobby).mock.calls.length;
    act(() => socket.ack({ error: { code: 'INTERNAL_ERROR', message: 'SELECT private token' } }));
    // Context recovery also reads Lobby now; this failed sync must add one REST fallback.
    await waitFor(() => expect(rooms.getLobby).toHaveBeenCalledTimes(readsBeforeFallback + 1));
    expect(screen.getByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();
    // REST recovered, so the failed sync shows no notice.
    expect(screen.queryByText(getErrorMessage('INTERNAL_ERROR'))).not.toBeInTheDocument();
    expect(screen.queryByText(/SELECT/)).not.toBeInTheDocument();
  });
  it.each(['ROOM_CLOSED', 'ROOM_EXPIRED'])(
    'shows %s from connect_error without auto redirect',
    async (code) => {
      const { router } = setup();
      await ready();
      event('connect_error', { data: { error: { code, message: 'SQL private' } } });
      expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage(code));
      expect(router.state.location.pathname).toBe('/room/FIVE00');
      expect(screen.getByRole('link', { name: 'Back to Home' })).toBeInTheDocument();
      expect(useLobbyStore.getState().state).toBeNull();
      expect(socket.disconnect).toHaveBeenCalledTimes(1);
    },
  );
  it('clears an invalid socket session and returns to nickname onboarding', async () => {
    const { router } = setup();
    await ready();
    event('connect_error', { data: { error: { code: 'INVALID_SESSION', message: 'private' } } });
    await screen.findByRole('textbox', { name: 'Display Nickname' });
    expect(router.state.location.pathname).toBe('/join/FIVE00');
    expect(getSession('FIVE00')).toBeNull();
  });
  it('session:ended clears storage/store and sends this tab Home', async () => {
    const { router } = setup();
    await ready();
    event('session:ended', { reason: 'LEFT' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(getSession('FIVE00')).toBeNull();
    expect(useLobbyStore.getState().state).toBeNull();
  });
  it('Leave from another tab sends this tab Home even when its socket is offline', async () => {
    const { router } = setup();
    await ready();
    event('disconnect');
    clearSession('FIVE00');
    fireEvent(
      window,
      new StorageEvent('storage', { key: 'swipeat:session:FIVE00', newValue: null }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
  });
  it('goes Home if another tab leaves while the initial Lobby request is still pending', async () => {
    let resolve!: (state: LobbyStateDto) => void;
    const get = vi.spyOn(rooms, 'getLobby').mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const { router } = setup();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    clearSession('FIVE00');
    fireEvent(
      window,
      new StorageEvent('storage', { key: 'swipeat:session:FIVE00', newValue: null }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    await act(async () => resolve(state));
    expect(router.state.location.pathname).toBe('/');
    expect(socketModule.connectLobby).not.toHaveBeenCalled();
    expect(useLobbyStore.getState().state).toBeNull();
  });
  it.each(['room:closed', 'room:expired'] as const)(
    'keeps the %s reason visible despite late events',
    async (name) => {
      const { router } = setup();
      await ready();
      event(name, { roomCode: 'FIVE00' });
      event('lobby:state', state);
      event('disconnect');
      expect(await screen.findByRole('alert')).toHaveTextContent(
        getErrorMessage(name === 'room:closed' ? 'ROOM_CLOSED' : 'ROOM_EXPIRED'),
      );
      expect(router.state.location.pathname).toBe('/room/FIVE00');
      expect(screen.queryByRole('list', { name: 'Participants' })).not.toBeInTheDocument();
    },
  );
  it('expires locally without a server event and cancels the socket', async () => {
    vi.useFakeTimers();
    vi.spyOn(rooms, 'getLobby').mockResolvedValue({
      ...state,
      room: { ...state.room, expiresAt: new Date(Date.now() + 1_000).toISOString() },
    });
    const { router } = setup();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.getByRole('heading', { name: 'Room expired' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/room/FIVE00');
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
  });
  it('rechecks expiration on visibility after a background tab was throttled', async () => {
    setup();
    await ready();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(state.room.expiresAt) + 1);
    fireEvent(document, new Event('visibilitychange'));
    expect(screen.getByRole('heading', { name: 'Room expired' })).toBeInTheDocument();
  });
  it('keeps the closed reason when closure and the expiry visibility check occur together', async () => {
    const { router } = setup();
    await ready();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(state.room.expiresAt) + 1);
    act(() => {
      socket.server('room:closed', { roomCode: 'FIVE00' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByRole('heading', { name: 'Room closed' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/room/FIVE00');
  });
  it('hides event toasts after five seconds and disconnects on unmount under StrictMode', async () => {
    const { unmount } = setup(true);
    await ready();
    vi.useFakeTimers();
    event('lobby:state', { ...state, lastEvent: { type: 'PARTICIPANT_JOINED', nickname: 'An' } });
    expect(screen.getByText('An joined.')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(5_000));
    expect(screen.queryByText('An joined.')).not.toBeInTheDocument();
    unmount();
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
    expect(useLobbyStore.getState().state).toBeNull();
  });
  it('keeps mocks as REST snapshots without trying real socket authentication', async () => {
    env.useMock = true;
    setup();
    await ready();
    expect(socketModule.connectLobby).not.toHaveBeenCalled();
    expect(screen.queryByText(/Your room membership is kept briefly/)).not.toBeInTheDocument();
  });
});
