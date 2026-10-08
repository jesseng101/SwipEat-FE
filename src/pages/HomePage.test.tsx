import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { env } from '../config/env';
import { getErrorMessage } from '../lib/errors';
import { mockRoomStore } from '../mocks/room-store';
import { server } from '../mocks/server';
import { routes } from '../routes';

beforeEach(() => mockRoomStore.reset());
afterEach(() => vi.restoreAllMocks());

function renderHome() {
  const router = createMemoryRouter(routes, { initialEntries: ['/'] });
  const view = render(<RouterProvider router={router} />);
  return { router, ...view };
}

function enterCode(value: string) {
  const input = screen.getByRole('textbox', { name: 'Room Code' });
  fireEvent.change(input, { target: { value } });
  return input;
}

describe('Home screen', () => {
  it('matches WF-01 and navigates to room creation', async () => {
    const { router } = renderHome();
    expect(screen.getByRole('heading', { level: 1, name: 'SwipEat' })).toBeInTheDocument();
    expect(screen.getByText('Decide together, faster.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join room' })).toBeDisabled();
    fireEvent.click(screen.getByRole('link', { name: 'Create room' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/create'));
  });

  it.each(['', 'AB12C', 'AB12CDE', 'AB 2CD', 'AB-2CD', 'AB😀CD'])(
    'blocks invalid input %j without sending a request',
    (code) => {
      renderHome();
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const input = enterCode(code);
      fireEvent.blur(input);
      expect(screen.getByRole('button', { name: 'Join room' })).toBeDisabled();
      fireEvent.submit(input.closest('form')!);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toHaveTextContent(getErrorMessage('INVALID_ROOM_CODE'));
    },
  );

  it('uppercases, trims outer spaces and checks availability before navigating', async () => {
    const { router } = renderHome();
    const input = enterCode(' ab12cd ');
    expect(input).toHaveValue(' AB12CD ');
    fireEvent.blur(input);
    expect(input).toHaveValue('AB12CD');
    expect(screen.getByRole('button', { name: 'Join room' })).toBeEnabled();
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(router.state.location.pathname).toBe('/join/AB12CD'));
  });

  it.each([
    ['NOTFND', 'ROOM_NOT_FOUND'],
    ['CLOSED', 'ROOM_CLOSED'],
    ['EXPIRE', 'ROOM_EXPIRED'],
    ['FULL00', 'ROOM_FULL'],
  ])('shows the %s mock error below the input and stays on Home', async (code, error) => {
    const { router } = renderHome();
    const input = enterCode(code);
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage(error));
    expect(router.state.location.pathname).toBe('/');
    expect(input).toHaveValue(code);
    expect(input).toHaveAttribute('aria-describedby', 'room-code-error');
    expect(screen.getByRole('button', { name: 'Join room' })).toBeEnabled();
  });

  it('clears the previous error when editing and lets the user try a different code', async () => {
    const { router } = renderHome();
    const input = enterCode('NOTFND');
    fireEvent.submit(input.closest('form')!);
    await screen.findByRole('alert');
    enterCode('AB12CD');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(router.state.location.pathname).toBe('/join/AB12CD'));
  });

  it.each([
    ['VALIDATION_ERROR', 400],
    ['INVALID_ROOM_CODE', 400],
    ['NEW_HOST_REQUIRED', 400],
    ['INVALID_NEW_HOST', 400],
    ['INVALID_SESSION', 401],
    ['NOT_A_PARTICIPANT', 403],
    ['NOT_FOUND', 404],
    ['NICKNAME_TAKEN', 409],
    ['RATE_LIMITED', 429],
    ['ROOM_CODE_UNAVAILABLE', 503],
  ])('maps the forced %s error safely without navigating', async (code, status) => {
    const { router } = renderHome();
    server.use(
      http.get(`${env.apiUrl}/api/v1/rooms/AB12CD`, () =>
        HttpResponse.json(
          {
            error: { code, message: 'Private server implementation details' },
          },
          { status },
        ),
      ),
    );
    const input = enterCode('AB12CD');
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage(code));
    expect(screen.queryByText(/Private server/)).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
  });

  it('uses safe messages for unexpected server errors and connection failures', async () => {
    renderHome();
    server.use(
      http.get(`${env.apiUrl}/api/v1/rooms/AB12CD`, () =>
        HttpResponse.json(
          {
            error: { code: 'INTERNAL_ERROR', message: 'SQL private implementation details' },
          },
          { status: 500 },
        ),
      ),
    );
    const input = enterCode('AB12CD');
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent(getErrorMessage('INTERNAL_ERROR'));
    expect(screen.queryByText(/SQL/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Join room' })).toBeEnabled());
    server.use(http.get(`${env.apiUrl}/api/v1/rooms/AB12CD`, () => HttpResponse.error()));
    fireEvent.submit(input.closest('form')!);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(getErrorMessage('NETWORK_ERROR')),
    );
  });

  it('blocks duplicate submissions and aborts the pending request when leaving Home', async () => {
    const { router } = renderHome();
    let requestSignal: AbortSignal | undefined;
    let resolveResponse!: (response: Response) => void;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      requestSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => {
        resolveResponse = resolve;
      });
    });
    const input = enterCode('AB12CD');
    const form = input.closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(input).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Checking room…' })).toBeDisabled();
    fireEvent.click(screen.getByRole('link', { name: 'Create room' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/create'));
    expect(requestSignal?.aborted).toBe(true);
    await act(async () => {
      resolveResponse(
        HttpResponse.json({
          room: {
            roomCode: 'AB12CD',
            referencePoint: { lat: 10, lng: 106, label: 'HCMUT' },
            participantCount: 1,
            maxParticipants: 10,
            expiresAt: '2026-10-08T08:00:00.000Z',
          },
        }),
      );
    });
    expect(router.state.location.pathname).toBe('/create');
  });
});
