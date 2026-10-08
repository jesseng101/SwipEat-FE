import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as places from '../api/places';
import * as rooms from '../api/rooms';
import type { SessionDto } from '../api/types';
import { env } from '../config/env';
import { presetPlaces } from '../data/preset-places';
import { getErrorMessage } from '../lib/errors';
import { getSession } from '../lib/session';
import { mockRoomStore } from '../mocks/room-store';
import { server } from '../mocks/server';
import { onboardingRoutes } from '../test/onboarding-routes';

beforeEach(() => {
  localStorage.clear();
  mockRoomStore.reset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function renderCreate() {
  const router = createMemoryRouter(onboardingRoutes, { initialEntries: ['/create'] });
  return { router, ...render(<RouterProvider router={router} />) };
}
function nickname(value = 'Bảo') {
  fireEvent.change(screen.getByRole('textbox', { name: 'Display Nickname' }), {
    target: { value },
  });
}
function preset() {
  fireEvent.click(screen.getByRole('button', { name: presetPlaces[0]!.label }));
}
function form() {
  return screen.getByRole('textbox', { name: 'Display Nickname' }).closest('form')!;
}
function search(value: string) {
  fireEvent.change(screen.getByRole('searchbox'), { target: { value } });
}
const selected = { lat: 10.77, lng: 106.66, label: 'Search result campus' };
const sampleSession: SessionDto = {
  room: {
    roomCode: 'NEW123',
    shareUrl: 'http://localhost:5173/join/NEW123',
    referencePoint: selected,
    status: 'ACTIVE',
    maxParticipants: 10,
    participantCount: 1,
    createdAt: '2026-10-07T08:00:00.000Z',
    expiresAt: '2026-10-08T08:00:00.000Z',
  },
  participant: {
    participantId: '00000000-0000-4000-8000-000000000001',
    nickname: 'Bảo',
    role: 'HOST',
    connectionStatus: 'CONNECTED',
    joinedAt: '2026-10-07T08:00:00.000Z',
  },
  participantToken: 'test-participant-token',
};

describe('Create room screen (F4)', () => {
  it('shows WF-02 fields and five presets; requires an actual selected place', () => {
    renderCreate();
    expect(screen.getByRole('heading', { name: 'Create room', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
    nickname();
    search('An address without a selection');
    expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
    expect(
      within(screen.getByRole('group', { name: 'Or choose a preset' })).getAllByRole('button'),
    ).toHaveLength(5);
  });
  it.each([
    ['A', 'at least 2'],
    ['x'.repeat(21), 'at most 20'],
    ['An😀', 'letters, numbers'],
    ['An!', 'letters, numbers'],
    ['   ', 'Enter a nickname'],
  ])('validates nickname %j live and blocks sending', (value, message) => {
    renderCreate();
    preset();
    nickname(value);
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    const spy = vi.spyOn(rooms, 'createRoom');
    fireEvent.submit(form());
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
  });
  it.each(['An', 'x'.repeat(20), 'Bảo Nguyễn'])('accepts nickname boundary/Unicode %j', (value) => {
    renderCreate();
    nickname(value);
    preset();
    expect(screen.getByRole('button', { name: 'Create room' })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('creates through the mock API, normalizes the nickname, stores the session and enters Lobby', async () => {
    const { router } = renderCreate();
    nickname('  Bảo   Nguyễn  ');
    preset();
    const spy = vi.spyOn(rooms, 'createRoom');
    fireEvent.submit(form());
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/room\/[A-Z0-9]{6}$/));
    const code = router.state.location.pathname.split('/').at(-1)!;
    const saved = getSession(code);
    expect(saved).not.toBeNull();
    const lobby = await rooms.getLobby(code, saved!.participantToken);
    expect(lobby.participants[0]?.nickname).toBe('Bảo Nguyễn');
    expect(lobby.participants[0]?.role).toBe('HOST');
    expect(lobby.room.referencePoint).toEqual({
      lat: presetPlaces[0]!.lat,
      lng: presetPlaces[0]!.lng,
      label: presetPlaces[0]!.label,
    });
    expect(spy).toHaveBeenCalledTimes(1);
  });
  it('debounces 300ms, lets a keyboard user select a suggestion and creates with its coordinates', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(places, 'searchPlaces').mockResolvedValue([selected]);
    const create = vi.spyOn(rooms, 'createRoom').mockResolvedValue(sampleSession);
    const { router } = renderCreate();
    nickname();
    search('cam');
    await act(() => vi.advanceTimersByTimeAsync(200));
    search('campus');
    await act(() => vi.advanceTimersByTimeAsync(299));
    expect(spy).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('campus', expect.any(AbortSignal));
    const suggestion = within(screen.getByRole('list', { name: 'Place suggestions' })).getByRole(
      'button',
      { name: selected.label },
    );
    suggestion.focus();
    expect(suggestion).toHaveFocus();
    fireEvent.click(suggestion);
    expect(screen.getByText('Selected:')).toBeInTheDocument();
    await act(async () => fireEvent.submit(form()));
    expect(create).toHaveBeenCalledWith(
      { nickname: 'Bảo', referencePoint: selected },
      expect.any(AbortSignal),
    );
    expect(router.state.location.pathname).toBe('/room/NEW123');
  });
  it('clears a selected preset immediately when typing again; Enter cannot submit unselected text', () => {
    renderCreate();
    nickname();
    preset();
    expect(screen.getByRole('button', { name: 'Create room' })).toBeEnabled();
    search('Edited address');
    expect(screen.queryByText('Selected:')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
    expect(fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' })).toBe(false);
  });
  it('ignores a late response from an old query even when the transport ignores cancellation', async () => {
    vi.useFakeTimers();
    let resolveOld!: (value: (typeof selected)[]) => void;
    const spy = vi
      .spyOn(places, 'searchPlaces')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValueOnce([{ ...selected, label: 'New result' }]);
    renderCreate();
    search('old');
    await act(() => vi.advanceTimersByTimeAsync(300));
    const oldSignal = spy.mock.calls[0]![1];
    search('new');
    expect(oldSignal.aborted).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(300));
    await act(async () => resolveOld([{ ...selected, label: 'Old result' }]));
    expect(screen.queryByRole('button', { name: 'Old result' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New result' })).toBeInTheDocument();
  });
  it('cancels search when selecting a preset and does not let a late result replace it', async () => {
    vi.useFakeTimers();
    let resolve!: (value: (typeof selected)[]) => void;
    const spy = vi.spyOn(places, 'searchPlaces').mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    renderCreate();
    nickname();
    search('campus');
    await act(() => vi.advanceTimersByTimeAsync(300));
    preset();
    expect(spy.mock.calls[0]![1].aborted).toBe(true);
    await act(async () => resolve([selected]));
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create room' })).toBeEnabled();
  });
  it('Escape clears suggestions and cancels a pending search without selecting a place', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(places, 'searchPlaces').mockResolvedValue([selected]);
    renderCreate();
    search('campus');
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(screen.getByRole('list')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(spy.mock.calls[0]![1].aborted).toBe(true);
    expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
  });
  it('cancels a pending debounce on page departure and ignores an in-flight search after unmount', async () => {
    vi.useFakeTimers();
    let resolve!: (points: (typeof selected)[]) => void;
    const spy = vi.spyOn(places, 'searchPlaces').mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const first = renderCreate();
    search('campus');
    first.unmount();
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(spy).not.toHaveBeenCalled();
    const second = renderCreate();
    search('campus');
    await act(() => vi.advanceTimersByTimeAsync(300));
    second.unmount();
    expect(spy.mock.calls[0]![1].aborted).toBe(true);
    await act(async () => resolve([selected]));
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });
  it.each([false, true])(
    'handles empty results/search failure (%s) while presets still work',
    async (fails) => {
      vi.useFakeTimers();
      const spy = vi.spyOn(places, 'searchPlaces');
      if (fails) spy.mockRejectedValue(new Error('Private implementation details'));
      else spy.mockResolvedValue([]);
      renderCreate();
      nickname();
      search('campus');
      await act(() => vi.advanceTimersByTimeAsync(300));
      expect(
        screen.getByText(fails ? /Could not search places/ : /No places found/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Private implementation/)).not.toBeInTheDocument();
      preset();
      expect(screen.getByRole('button', { name: 'Create room' })).toBeEnabled();
    },
  );
  it('maps server validation details to the matching fields and clears them on correction', async () => {
    server.use(
      http.post(`${env.apiUrl}/api/v1/rooms`, () =>
        HttpResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'SQL private details',
              details: [
                { field: 'nickname', rule: 'charset' },
                { field: 'referencePoint.lat', rule: 'too_big' },
              ],
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderCreate();
    nickname();
    preset();
    fireEvent.submit(form());
    await screen.findByText('Use letters, numbers and spaces only.');
    expect(screen.getByRole('textbox', { name: 'Display Nickname' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByRole('searchbox')).toHaveAttribute('aria-invalid', 'true');
    expect(
      screen.getByText('Please select a valid place from the suggestions or preset list.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/SQL/)).not.toBeInTheDocument();
    nickname('An');
    preset();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it.each(['ROOM_CODE_UNAVAILABLE', 'INTERNAL_ERROR', 'NETWORK_ERROR'])(
    'shows safe %s feedback and allows retry',
    async (code) => {
      const { ApiError } = await import('../api/client');
      vi.spyOn(rooms, 'createRoom').mockRejectedValue(
        new ApiError(code, 'Private details', code === 'NETWORK_ERROR' ? 0 : 503),
      );
      const { router } = renderCreate();
      nickname();
      preset();
      fireEvent.submit(form());
      expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage(code));
      expect(router.state.location.pathname).toBe('/create');
      expect(screen.getByRole('button', { name: 'Create room' })).toBeEnabled();
      expect(screen.queryByText(/Private/)).not.toBeInTheDocument();
    },
  );
  it('prevents duplicate create requests and ignores a success received after leaving the page', async () => {
    let resolve!: (session: SessionDto) => void;
    const spy = vi.spyOn(rooms, 'createRoom').mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const { router } = renderCreate();
    nickname();
    preset();
    const submit = form();
    fireEvent.submit(submit);
    fireEvent.submit(submit);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Creating room…' })).toBeDisabled();
    expect(screen.getByRole('searchbox')).toBeDisabled();
    fireEvent.click(screen.getByRole('link', { name: 'Back' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(spy.mock.calls[0]![1]?.aborted).toBe(true);
    await act(async () => resolve(sampleSession));
    expect(router.state.location.pathname).toBe('/');
    expect(getSession('NEW123')).toBeNull();
  });
  it('retries storage for the already-created room without another POST or exposing its token', async () => {
    const create = vi.spyOn(rooms, 'createRoom').mockResolvedValue(sampleSession);
    const storage = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    const { router } = renderCreate();
    nickname();
    preset();
    fireEvent.submit(form());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      getErrorMessage('SESSION_STORAGE_UNAVAILABLE'),
    );
    expect(router.state.location.pathname).toBe('/create');
    expect(screen.queryByText(sampleSession.participantToken)).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Display Nickname' })).toBeDisabled();
    storage.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Continue to room' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/room/NEW123'));
    expect(create).toHaveBeenCalledTimes(1);
    expect(getSession('NEW123')?.participantId).toBe(sampleSession.participant.participantId);
  });
});
