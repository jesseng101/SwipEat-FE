import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import * as rooms from '../api/rooms';
import type { RoomPreviewDto, SessionDto } from '../api/types';
import { env } from '../config/env';
import { getErrorMessage } from '../lib/errors';
import { getSession, saveSession } from '../lib/session';
import { mockRoomStore } from '../mocks/room-store';
import { server } from '../mocks/server';
import { onboardingRoutes } from '../test/onboarding-routes';

const locksDescriptor = Object.getOwnPropertyDescriptor(navigator, 'locks');
beforeEach(() => {
  localStorage.clear();
  mockRoomStore.reset();
});
afterEach(() => {
  vi.restoreAllMocks();
  if (locksDescriptor) Object.defineProperty(navigator, 'locks', locksDescriptor);
  else Reflect.deleteProperty(navigator, 'locks');
});

function renderJoin(path = '/join/AB12CD', strict = false) {
  const router = createMemoryRouter(onboardingRoutes, { initialEntries: [path] });
  const element = <RouterProvider router={router} />;
  return { router, ...render(strict ? <StrictMode>{element}</StrictMode> : element) };
}
async function ready() {
  return screen.findByRole('textbox', { name: 'Display Nickname' });
}
function enter(input: HTMLElement, value = 'Bảo') {
  fireEvent.change(input, { target: { value } });
}
function submit(input: HTMLElement) {
  fireEvent.submit(input.closest('form')!);
}
function fixtureSession(code = 'AB12CD') {
  const index = code === 'FULL00' ? 201 : code === 'FIVE00' ? 101 : code === 'EXPIRE' ? 401 : 1;
  return {
    participantId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    participantToken: `mock-token-${code}-1`,
  };
}
const preview: RoomPreviewDto = {
  roomCode: 'AB12CD',
  referencePoint: { lat: 10.77, lng: 106.66, label: 'HCMUT' },
  participantCount: 1,
  maxParticipants: 10,
  expiresAt: '2026-10-08T08:00:00.000Z',
};
const joined: SessionDto = {
  room: {
    ...preview,
    status: 'ACTIVE',
    shareUrl: 'http://localhost:5173/join/AB12CD',
    createdAt: '2026-10-07T08:00:00.000Z',
    participantCount: 2,
  },
  participant: {
    participantId: '00000000-0000-4000-8000-000000000002',
    nickname: 'Bảo',
    role: 'GUEST',
    connectionStatus: 'CONNECTED',
    joinedAt: '2026-10-07T08:00:00.000Z',
  },
  participantToken: 'joined-test-token',
};

describe('Join room (F5)', () => {
  it.each(['/join/ab12cd', '/join/%20ab12cd%20'])(
    'normalizes %s and shows the available room before onboarding',
    async (path) => {
      const lookup = vi.spyOn(rooms, 'getLobby');
      renderJoin(path);
      const input = await ready();
      expect(screen.getByText('AB12CD')).toBeInTheDocument();
      expect(screen.getByText('1/10 people')).toBeInTheDocument();
      expect(screen.getByText(/HCMUT/)).toBeInTheDocument();
      expect(input).toHaveValue('');
      expect(lookup).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Join room' })).toBeDisabled();
    },
  );
  it('counts grace-period members in the preview', async () => {
    renderJoin('/join/FIVE00');
    await ready();
    expect(screen.getByText('5/10 people')).toBeInTheDocument();
  });
  it('keeps onboarding hidden while availability is being checked', async () => {
    let resolve!: (value: RoomPreviewDto) => void;
    const lookup = vi.spyOn(rooms, 'getPreview').mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    renderJoin();
    expect(screen.getByRole('status')).toHaveTextContent('Checking your room');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await waitFor(() => expect(lookup).toHaveBeenCalled());
    await act(async () => resolve(preview));
    await ready();
  });
  it.each(['AB 2CD', 'AB-2CD', 'AB12C'])(
    'rejects malformed share code %s without sending requests',
    (code) => {
      const request = vi.spyOn(globalThis, 'fetch');
      renderJoin(`/join/${encodeURIComponent(code)}`);
      expect(screen.getByRole('heading', { name: 'Invalid room code' })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(getErrorMessage('INVALID_ROOM_CODE'));
      expect(request).not.toHaveBeenCalled();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    },
  );
  it.each([
    ['NOTFND', 'ROOM_NOT_FOUND', 'Room not found'],
    ['CLOSED', 'ROOM_CLOSED', 'Room closed'],
    ['EXPIRE', 'ROOM_EXPIRED', 'Room expired'],
    ['FULL00', 'ROOM_FULL', 'Room full'],
  ])('shows the %s mock error page with an explicit Home action', async (code, error, title) => {
    const { router } = renderJoin(`/join/${code}`);
    expect(await screen.findByRole('heading', { name: title, level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(getErrorMessage(error));
    expect(router.state.location.pathname).toBe(`/join/${code}`);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Back to Home' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
  it.each(['AB12CD', 'FULL00'])(
    'restores a valid session in %s without preview or another join',
    async (code) => {
      saveSession(code, fixtureSession(code));
      const preview = vi.spyOn(rooms, 'getPreview');
      const join = vi.spyOn(rooms, 'joinRoom');
      const { router } = renderJoin(`/join/${code}`);
      await waitFor(() => expect(router.state.location.pathname).toBe(`/room/${code}`));
      expect(preview).not.toHaveBeenCalled();
      expect(join).not.toHaveBeenCalled();
      expect(getSession(code)).toEqual(fixtureSession(code));
    },
  );
  it.each(['INVALID_SESSION', 'NOT_A_PARTICIPANT'])(
    'clears a %s credential before onboarding',
    async (code) => {
      saveSession('AB12CD', fixtureSession());
      server.use(
        http.get(`${env.apiUrl}/api/v1/rooms/AB12CD/lobby`, () =>
          HttpResponse.json(
            { error: { code, message: 'Private details' } },
            { status: code === 'INVALID_SESSION' ? 401 : 403 },
          ),
        ),
      );
      renderJoin();
      await ready();
      expect(getSession('AB12CD')).toBeNull();
    },
  );
  it('discards corrupt saved JSON and continues through the normal preview', async () => {
    localStorage.setItem('swipeat:session:AB12CD', '{bad json');
    renderJoin();
    await ready();
    expect(getSession('AB12CD')).toBeNull();
  });
  it.each([
    ['NETWORK_ERROR', 0],
    ['NOT_FOUND', 404],
  ])(
    'preserves a stored session on %s and retries without creating membership',
    async (code, status) => {
      saveSession('AB12CD', fixtureSession());
      const lobby = vi
        .spyOn(rooms, 'getLobby')
        .mockRejectedValue(new ApiError(code, 'Private details', status));
      const preview = vi.spyOn(rooms, 'getPreview');
      const join = vi.spyOn(rooms, 'joinRoom');
      const { router } = renderJoin();
      await screen.findByRole('heading', { name: 'Unable to join room' });
      expect(screen.getByRole('alert')).toHaveTextContent(getErrorMessage(code));
      expect(getSession('AB12CD')).toEqual(fixtureSession());
      expect(preview).not.toHaveBeenCalled();
      expect(join).not.toHaveBeenCalled();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      lobby.mockRestore();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(router.state.location.pathname).toBe('/room/AB12CD'));
      expect(join).not.toHaveBeenCalled();
    },
  );
  it.each(['ROOM_CLOSED', 'ROOM_EXPIRED'])(
    'shows %s from session lookup and blocks onboarding',
    async (code) => {
      saveSession('AB12CD', fixtureSession());
      vi.spyOn(rooms, 'getLobby').mockRejectedValue(new ApiError(code, 'Private details', 410));
      const preview = vi.spyOn(rooms, 'getPreview');
      const { router } = renderJoin();
      expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage(code));
      expect(preview).not.toHaveBeenCalled();
      expect(router.state.location.pathname).toBe('/join/AB12CD');
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    },
  );
  it('does not remove a replacement session when an older lookup reports invalid', async () => {
    saveSession('AB12CD', { ...fixtureSession(), participantToken: 'old-invalid-token' });
    const actual = rooms.getLobby;
    const lookup = vi
      .spyOn(rooms, 'getLobby')
      .mockImplementationOnce(async () => {
        saveSession('AB12CD', fixtureSession());
        throw new ApiError('INVALID_SESSION', 'Invalid', 401);
      })
      .mockImplementation((...args) => actual(...args));
    const { router } = renderJoin();
    await waitFor(() => expect(router.state.location.pathname).toBe('/room/AB12CD'));
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(getSession('AB12CD')).toEqual(fixtureSession());
  });
  it.each([
    ['A', 'at least 2'],
    ['x'.repeat(21), 'at most 20'],
    ['An😀', 'letters, numbers'],
    ['An!', 'letters, numbers'],
    ['   ', 'Enter a nickname'],
  ])('blocks nickname %j with live feedback', async (value, message) => {
    renderJoin();
    const input = await ready();
    const join = vi.spyOn(rooms, 'joinRoom');
    enter(input, value);
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Join room' })).toBeDisabled();
    submit(input);
    expect(join).not.toHaveBeenCalled();
  });
  it.each(['An', 'x'.repeat(20), 'Bảo Nguyễn'])(
    'accepts boundary/Unicode nickname %j',
    async (value) => {
      renderJoin();
      const input = await ready();
      enter(input, value);
      expect(screen.getByRole('button', { name: 'Join room' })).toBeEnabled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    },
  );
  it('joins with a normalized nickname, saves membership and restores the same participant on reopening', async () => {
    const first = renderJoin();
    const input = await ready();
    enter(input, '  Bảo   Nguyễn  ');
    submit(input);
    await waitFor(() => expect(first.router.state.location.pathname).toBe('/room/AB12CD'));
    const saved = getSession('AB12CD')!;
    expect(saved).not.toBeNull();
    const state = await rooms.getLobby('AB12CD', saved.participantToken);
    expect(state.room.participantCount).toBe(2);
    expect(state.participants.find((p) => p.participantId === saved.participantId)).toMatchObject({
      nickname: 'Bảo Nguyễn',
      role: 'GUEST',
    });
    first.unmount();
    const join = vi.spyOn(rooms, 'joinRoom');
    const second = renderJoin();
    await waitFor(() => expect(second.router.state.location.pathname).toBe('/room/AB12CD'));
    expect(join).not.toHaveBeenCalled();
    expect((await rooms.getLobby('AB12CD', saved.participantToken)).room.participantCount).toBe(2);
  });
  it.each([
    ['AB12CD', ' tHy '],
    ['FIVE00', ' vY '],
  ])(
    'rejects a duplicate nickname in %s including grace-period names, preserving input for correction',
    async (code, name) => {
      const { router } = renderJoin(`/join/${code}`);
      const input = await ready();
      enter(input, name);
      submit(input);
      expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage('NICKNAME_TAKEN'));
      expect(input).toHaveValue(name);
      expect(input).toHaveFocus();
      expect(router.state.location.pathname).toBe(`/join/${code}`);
      enter(input, 'New Guest');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      submit(input);
      await waitFor(() => expect(router.state.location.pathname).toBe(`/room/${code}`));
    },
  );
  it.each(['ROOM_FULL', 'ROOM_CLOSED', 'ROOM_EXPIRED', 'ROOM_NOT_FOUND'])(
    'switches to the %s error page if availability changes before the join',
    async (code) => {
      const { router } = renderJoin();
      const input = await ready();
      vi.spyOn(rooms, 'joinRoom').mockRejectedValue(new ApiError(code, 'SQL private details', 409));
      enter(input);
      submit(input);
      expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage(code));
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(router.state.location.pathname).toBe('/join/AB12CD');
      expect(screen.queryByText(/SQL/)).not.toBeInTheDocument();
    },
  );
  it('maps server nickname validation details safely and preserves the entered value', async () => {
    renderJoin();
    const input = await ready();
    vi.spyOn(rooms, 'joinRoom').mockRejectedValue(
      new ApiError('VALIDATION_ERROR', 'SQL private', 400, [
        { field: 'nickname', rule: 'charset' },
      ]),
    );
    enter(input, 'Bảo');
    submit(input);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Use letters, numbers and spaces only.',
    );
    expect(input).toHaveValue('Bảo');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveFocus();
    expect(screen.queryByText(/SQL/)).not.toBeInTheDocument();
  });
  it.each(['NETWORK_ERROR', 'INTERNAL_ERROR', 'VALIDATION_ERROR', 'RATE_LIMITED'])(
    'keeps onboarding recoverable on %s and shows no raw error',
    async (code) => {
      renderJoin();
      const input = await ready();
      vi.spyOn(rooms, 'joinRoom').mockRejectedValue(new ApiError(code, 'Private SQL details', 500));
      enter(input);
      submit(input);
      expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage(code));
      expect(input).toHaveValue('Bảo');
      expect(screen.getByRole('button', { name: 'Join room' })).toBeEnabled();
      expect(screen.queryByText(/Private SQL/)).not.toBeInTheDocument();
    },
  );
  it('rechecks a session saved by another tab before sending a join', async () => {
    const { router } = renderJoin();
    const input = await ready();
    enter(input, 'Bảo');
    const other = await rooms.joinRoom('AB12CD', { nickname: 'An' });
    saveSession('AB12CD', {
      participantId: other.participant.participantId,
      participantToken: other.participantToken,
    });
    const join = vi.spyOn(rooms, 'joinRoom');
    submit(input);
    await waitFor(() => expect(router.state.location.pathname).toBe('/room/AB12CD'));
    expect(join).not.toHaveBeenCalled();
    expect((await rooms.getLobby('AB12CD', other.participantToken)).room.participantCount).toBe(2);
  });
  it('does not join again if a newly stored session lookup fails temporarily', async () => {
    renderJoin();
    const input = await ready();
    enter(input);
    saveSession('AB12CD', fixtureSession());
    vi.spyOn(rooms, 'getLobby').mockRejectedValue(new ApiError('NETWORK_ERROR', 'Network', 0));
    const join = vi.spyOn(rooms, 'joinRoom');
    submit(input);
    expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage('NETWORK_ERROR'));
    expect(join).not.toHaveBeenCalled();
    expect(getSession('AB12CD')).toEqual(fixtureSession());
  });
  it('prevents duplicate submits and ignores a join success received after leaving', async () => {
    let resolve!: (value: SessionDto) => void;
    const join = vi.spyOn(rooms, 'joinRoom').mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const { router } = renderJoin();
    const input = await ready();
    enter(input);
    submit(input);
    submit(input);
    await waitFor(() => expect(join).toHaveBeenCalledTimes(1));
    expect(input).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Joining room…' })).toBeDisabled();
    fireEvent.click(screen.getByRole('link', { name: 'Back' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(join.mock.calls[0]![2]?.aborted).toBe(true);
    await act(async () => resolve(joined));
    expect(router.state.location.pathname).toBe('/');
    expect(getSession('AB12CD')).toBeNull();
  });
  it('aborts and ignores an old preview when navigating to another room', async () => {
    let resolve!: (value: RoomPreviewDto) => void;
    const actual = rooms.getPreview;
    const spy = vi
      .spyOn(rooms, 'getPreview')
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      )
      .mockImplementation((...args) => actual(...args));
    const { router } = renderJoin();
    await waitFor(() => expect(spy).toHaveBeenCalled());
    await act(() => router.navigate('/join/FIVE00'));
    await ready();
    expect(spy.mock.calls[0]![1]?.aborted).toBe(true);
    await act(async () =>
      resolve({
        ...preview,
        referencePoint: { ...preview.referencePoint, label: 'Old room point' },
      }),
    );
    expect(screen.getByText('FIVE00')).toBeInTheDocument();
    expect(screen.getByText('5/10 people')).toBeInTheDocument();
    expect(screen.queryByText('Old room point')).not.toBeInTheDocument();
  });
  it('ignores a stored-session lookup that returns after leaving the page', async () => {
    saveSession('AB12CD', fixtureSession());
    const state = await rooms.getLobby('AB12CD', fixtureSession().participantToken);
    let resolve!: (value: typeof state) => void;
    const spy = vi.spyOn(rooms, 'getLobby').mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const { router } = renderJoin();
    await waitFor(() => expect(spy).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('link', { name: 'Back' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    await act(async () => resolve(state));
    expect(router.state.location.pathname).toBe('/');
    expect(getSession('AB12CD')).toEqual(fixtureSession());
  });
  it('recovers session storage after a successful join without sending another join request', async () => {
    const { router } = renderJoin();
    const input = await ready();
    enter(input);
    const original = localStorage.setItem.bind(localStorage);
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key.startsWith('swipeat:session:')) throw new DOMException('Blocked', 'SecurityError');
      original(key, value);
    });
    const join = vi.spyOn(rooms, 'joinRoom');
    submit(input);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      getErrorMessage('SESSION_STORAGE_UNAVAILABLE'),
    );
    expect(input).toBeDisabled();
    expect(router.state.location.pathname).toBe('/join/AB12CD');
    expect(screen.queryByText(/mock-token/)).not.toBeInTheDocument();
    write.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Continue to room' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/room/AB12CD'));
    expect(join).toHaveBeenCalledTimes(1);
    expect(
      (await rooms.getLobby('AB12CD', getSession('AB12CD')!.participantToken)).room
        .participantCount,
    ).toBe(2);
  });
  it('works under React StrictMode without creating duplicate participants', async () => {
    const { router } = renderJoin('/join/AB12CD', true);
    const input = await ready();
    const join = vi.spyOn(rooms, 'joinRoom');
    enter(input);
    submit(input);
    await waitFor(() => expect(router.state.location.pathname).toBe('/room/AB12CD'));
    expect(join).toHaveBeenCalledTimes(1);
    expect(
      (await rooms.getLobby('AB12CD', getSession('AB12CD')!.participantToken)).room
        .participantCount,
    ).toBe(2);
  });
  it('serializes two simultaneous tab submissions using the room session lock', async () => {
    const first = renderJoin();
    const firstInput = await ready();
    const second = renderJoin();
    // Separate tabs have separate documents; this test renders two roots in one document.
    const secondInput = await within(second.container).findByPlaceholderText('Your nickname');
    // Model the native Web Locks queue; actual browser verification also uses native locks.
    const tails = new Map<string, Promise<unknown>>();
    const lock = vi.fn(
      (
        name: string,
        optionsOrAction: LockOptions | (() => Promise<unknown>),
        callback?: () => Promise<unknown>,
      ) => {
        const action = typeof optionsOrAction === 'function' ? optionsOrAction : callback!;
        const signal = typeof optionsOrAction === 'function' ? undefined : optionsOrAction.signal;
        const result = (tails.get(name) ?? Promise.resolve()).then(() => {
          signal?.throwIfAborted();
          return action();
        });
        tails.set(
          name,
          result.catch(() => undefined),
        );
        return result;
      },
    );
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: lock } });
    const join = vi.spyOn(rooms, 'joinRoom');
    enter(firstInput, 'Bảo');
    enter(secondInput, 'An');
    submit(firstInput);
    submit(secondInput);
    await waitFor(() => {
      expect(first.router.state.location.pathname).toBe('/room/AB12CD');
      expect(second.router.state.location.pathname).toBe('/room/AB12CD');
    });
    expect(join).toHaveBeenCalledTimes(1);
    expect(lock.mock.calls.filter(([name]) => name === 'swipeat:join:AB12CD')).toHaveLength(2);
    const state = await rooms.getLobby('AB12CD', getSession('AB12CD')!.participantToken);
    expect(state.room.participantCount).toBe(2);
    // Router state can update before React commits the destination screen.
    // Wait for both rendered tabs as well as the route and membership checks above.
    for (const tab of [first, second]) {
      expect(
        await within(tab.container).findByRole('heading', { name: 'Lobby' }),
      ).toBeInTheDocument();
    }
  });
});
