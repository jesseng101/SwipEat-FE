import type * as Environment from '../config/env';
vi.mock('../config/env', async (original) => {
  const actual = await original<typeof Environment>();
  return { env: { ...actual.env, enableEpic3Voting: true } };
});
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  generateDeck,
  getContextState,
  getMyCriteria,
  saveCriteriaDraft,
  startContext,
  submitCriteria,
} from '../api/context';
import { getLobby, leaveRoom } from '../api/rooms';
import { env } from '../config/env';
import type * as ContextRealtime from '../lib/context-realtime';
import { clearSession, getSession, saveSession } from '../lib/session';
import { connectLobby, type LobbySocket } from '../lib/socket';
import { mockContextStore } from '../mocks/context-store';
import { mockRoomStore } from '../mocks/room-store';
import { server } from '../mocks/server';
import { routes } from '../routes';
import { useContextStore } from '../stores/context';
import { useVotingStore } from '../stores/voting';
import { criteriaInput } from '../test/context-fixtures';
import { FakeLobbySocket } from '../test/lobby-socket';

vi.mock('../lib/socket', () => ({ connectLobby: vi.fn() }));
vi.mock('../lib/lobby-realtime', () => ({ watchLobby: vi.fn(() => () => {}) }));
vi.mock('../lib/context-realtime', async (original) => {
  const actual = await original<typeof ContextRealtime>();
  return {
    ...actual,
    watchContext: (options: Parameters<typeof actual.watchContext>[0]) =>
      actual.watchContext({ ...options, useMock: false }),
  };
});
const code = 'FIVE00';
const token = 'mock-token-FIVE00-1';
const stateUrl = `${env.apiUrl}/api/v1/rooms/${code}/context/state`;
const criteriaUrl = `${env.apiUrl}/api/v1/rooms/${code}/context/criteria/me`;
type View = 'criteria' | 'status' | 'generating' | 'deck';
let socket: FakeLobbySocket;
beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  mockRoomStore.reset();
  mockContextStore.reset();
  useContextStore.getState().reset();
  socket = new FakeLobbySocket();
  vi.mocked(connectLobby).mockReturnValue(socket as unknown as LobbySocket);
  const state = await startContext(code, token);
  saveSession(code, { participantId: state.me.participantId, participantToken: token });
});
async function open(view: View = 'criteria') {
  if (view === 'criteria') await saveCriteriaDraft(code, token, criteriaInput);
  else
    await Promise.all(
      [1, 2, 3, 4, 5].map((n) => submitCriteria(code, `mock-token-${code}-${n}`, criteriaInput)),
    );
  if (view === 'generating')
    await mockRoomStore.run(() =>
      mockContextStore.run(() => mockContextStore.beginGenerate(code, token, {})),
    );
  if (view === 'deck') await generateDeck(code, token);
  const path =
    view === 'criteria' ? 'criteria?edit=true' : view === 'deck' ? 'deck' : 'status?view=true';
  const router = createMemoryRouter(routes, { initialEntries: [`/room/${code}/${path}`] });
  render(<RouterProvider router={router} />);
  await screen.findByRole('heading', {
    name: {
      criteria: 'Personal criteria',
      status: 'Group completion',
      generating: 'Generating Master Deck',
      deck: 'Evaluate places',
    }[view],
  });
  await waitFor(() => expect(useContextStore.getState().recovering).toBe(false));
  if (view === 'criteria') await screen.findByRole('button', { name: 'Submit Criteria' });
  return router;
}
function radius(value: string) {
  return within(screen.getByRole('group', { name: /Maximum travel distance/ })).getByRole('radio', {
    name: value,
  });
}

describe('T15 recovery without the T11 Lobby entry dependency', () => {
  it.each(['lobby', 'context presence', 'both', 'other draft', 'other submit'] as const)(
    'keeps criteria choices editable during %s updates and their pending background fetch',
    async (event) => {
      await open();
      if (event === 'other draft')
        await saveCriteriaDraft(code, `mock-token-${code}-2`, criteriaInput);
      if (event === 'other submit')
        await submitCriteria(code, `mock-token-${code}-2`, criteriaInput);
      const lobby = await getLobby(code, token);
      const state = await getContextState(code, token);
      const before = useContextStore.getState().state;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reads = vi.fn();
      server.use(
        http.get(
          stateUrl,
          async () => {
            reads();
            await gate;
            return undefined;
          },
          { once: true },
        ),
      );
      try {
        act(() => {
          if (event === 'lobby' || event === 'both') socket.server('lobby:state', lobby);
          if (event !== 'lobby')
            socket.server('context:status-changed', {
              status: state.status,
              lastEvent: {
                type:
                  event === 'other draft'
                    ? 'CRITERIA_SAVED'
                    : event === 'other submit'
                      ? 'CRITERIA_SUBMITTED'
                      : 'PARTICIPANT_DISCONNECTED',
                participantId: state.status!.participants[1]!.participantId,
              },
            });
        });
        expect(radius('5 km')).toBeEnabled();
        fireEvent.click(radius('5 km'));
        expect(radius('5 km')).toBeChecked();
        await waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
        expect(useContextStore.getState().recovering).toBe(false);
        expect(screen.queryByTestId('context-recovery-notice')).not.toBeInTheDocument();
        fireEvent.click(radius('10 km'));
        expect(radius('10 km')).toBeChecked();
      } finally {
        await act(async () => release());
      }
      await waitFor(() => expect(useContextStore.getState().state).not.toBe(before));
      expect(radius('10 km')).toBeChecked();
      expect(useContextStore.getState().localDraft?.radiusKm).toBe(10);
      expect((await getMyCriteria(code, token))?.radiusKm).toBe(3);
    },
  );

  it('allows criteria submission after a retryable generation failure is recovered', async () => {
    await open();
    act(() =>
      socket.server('deck:failed', {
        roundNo: 1,
        error: { code: 'GENERATION_FAILED', message: 'private stack' },
      }),
    );
    await waitFor(() => expect(useContextStore.getState().recovering).toBe(false));
    await waitFor(() => expect(useContextStore.getState().error).toBe('GENERATION_FAILED'));
    fireEvent.click(radius('5 km'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByRole('heading', { name: 'Group completion' });
    expect((await getMyCriteria(code, token))?.radiusKm).toBe(5);
    expect((await getMyCriteria(code, token))?.status).toBe('SUBMITTED');
  });
  it('guards repeated Retry clicks while the initial state is unavailable', async () => {
    server.use(http.get(stateUrl, () => HttpResponse.error(), { once: true }));
    const router = createMemoryRouter(routes, { initialEntries: [`/room/${code}/criteria`] });
    render(<RouterProvider router={router} />);
    await screen.findByRole('heading', { name: 'Unable to load this round' });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reads = vi.fn();
    server.use(
      http.get(
        stateUrl,
        async () => {
          reads();
          await gate;
          return undefined;
        },
        { once: true },
      ),
    );
    const retry = screen.getByRole('button', { name: 'Try again' });
    fireEvent.click(retry);
    fireEvent.click(retry);
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Trying again…' })).toBeDisabled();
    await act(async () => {
      release();
    });
    await screen.findByRole('heading', { name: 'Personal criteria' });
  });
  it('blocks form changes and writes until reconnect recovery finishes, keeping unsaved choices', async () => {
    await open();
    fireEvent.click(radius('5 km'));
    const writes = vi.fn();
    server.use(
      http.post(`${criteriaUrl}/submit`, () => {
        writes();
        return undefined;
      }),
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(
        stateUrl,
        async () => {
          await gate;
          return undefined;
        },
        { once: true },
      ),
    );
    act(() => socket.server('disconnect'));
    expect(screen.getByTestId('context-recovery-notice')).toHaveTextContent('Reconnecting…');
    act(() => socket.server('connect'));
    expect(screen.getByTestId('context-recovery-notice')).toHaveTextContent('Syncing your round…');
    expect(radius('5 km')).toBeChecked();
    expect(radius('10 km')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Submit Criteria' })).toBeDisabled();
    fireEvent.submit(screen.getByTestId('criteria-form'));
    expect(writes).not.toHaveBeenCalled();
    await act(async () => {
      release();
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Submit Criteria' })).toBeEnabled(),
    );
    expect(radius('5 km')).toBeChecked();
    expect(screen.queryByTestId('context-recovery-notice')).not.toBeInTheDocument();
  });
  it('keeps the form blocked after recovery fails and restores it after a successful retry', async () => {
    await open();
    fireEvent.click(radius('5 km'));
    server.use(http.get(stateUrl, () => HttpResponse.error(), { once: true }));
    act(() => {
      socket.server('disconnect');
      socket.server('connect');
    });
    await screen.findByText(
      'Could not connect. Please check your internet connection and try again.',
    );
    expect(radius('5 km')).toBeChecked();
    expect(radius('10 km')).toBeDisabled();
    const retry = screen.getByRole('button', { name: 'Try again' });
    fireEvent.click(retry);
    expect(retry).toBeDisabled();
    await waitFor(() => expect(radius('10 km')).toBeEnabled());
    expect(radius('5 km')).toBeChecked();
  });
  it('shows Status for an acknowledged submit even when its follow-up read fails, without unlocking writes', async () => {
    const router = await open();
    server.use(http.get(stateUrl, () => HttpResponse.error(), { once: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByText(
      'Could not connect. Please check your internet connection and try again.',
    );
    await screen.findByRole('heading', { name: 'Group completion' });
    expect(router.state.location.pathname).toBe(`/room/${code}/status`);
    expect(screen.queryByRole('button', { name: 'Submit Criteria' })).not.toBeInTheDocument();
    expect(screen.getByTestId('group-generate')).toBeDisabled();
    const accepted = await getMyCriteria(code, token);
    expect(accepted?.status).toBe('SUBMITTED');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(useContextStore.getState().error).toBeNull());
    expect(router.state.location.pathname).toBe(`/room/${code}/status`);
    expect((await getMyCriteria(code, token))?.version).toBe(accepted?.version);
  });
  it('reconciles another tab’s newer saved version without discarding unsaved edits', async () => {
    await open();
    fireEvent.click(radius('5 km'));
    const updated = await saveCriteriaDraft(code, token, { ...criteriaInput, radiusKm: 10 });
    act(() => socket.server('criteria:updated', { criteria: updated }));
    await screen.findByRole('button', { name: 'Use Saved Version' });
    await waitFor(() => expect(useContextStore.getState().recovering).toBe(false));
    expect(radius('5 km')).toBeChecked();
    expect((await getMyCriteria(code, token))?.radiusKm).toBe(10);
    fireEvent.click(screen.getByRole('button', { name: 'Use Saved Version' }));
    expect(radius('10 km')).toBeChecked();
    expect(screen.getByRole('button', { name: 'Save Draft' })).toBeDisabled();
  });
  it('shows safe field errors for unsupported selections while keeping entered values', async () => {
    await open();
    fireEvent.click(radius('5 km'));
    server.use(
      http.post(`${criteriaUrl}/submit`, () =>
        HttpResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'SQL private stack',
              details: [
                { field: 'radiusKm', rule: 'unsupported_value', message: 'SQL private stack' },
              ],
            },
          },
          { status: 400 },
        ),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByText('Choose supported options for maximum travel distance.');
    expect(radius('5 km')).toBeChecked();
    expect(screen.queryByText('SQL private stack')).not.toBeInTheDocument();
    expect((await getMyCriteria(code, token))?.radiusKm).toBe(3);
  });
  it('recalculates insufficient group state live and keeps the Host Cancel action', async () => {
    await open('status');
    await Promise.all([3, 4, 5].map((n) => leaveRoom(code, `mock-token-${code}-${n}`)));
    const state = await getContextState(code, token);
    act(() =>
      socket.server('context:status-changed', {
        status: state.status,
        lastEvent: { type: 'PARTICIPANT_LEFT' },
      }),
    );
    await screen.findByRole('heading', { name: 'Group too small' });
    await waitFor(() => expect(useContextStore.getState().recovering).toBe(false));
    expect(screen.getByTestId('group-generate')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel Round' })).toBeEnabled();
    expect(screen.queryByText('Bảo')).not.toBeInTheDocument();
    expect(screen.getByText(/2 participants remain/)).toBeInTheDocument();
  });

  describe.each(['criteria', 'status', 'generating', 'deck'] as const)('%s screen', (view) => {
    it.each(['ROOM_CLOSED', 'ROOM_EXPIRED'] as const)(
      'handles %s socket events and stays on the terminal screen',
      async (errorCode) => {
        const router = await open(view);
        const location = router.state.location.pathname;
        act(() =>
          socket.server(errorCode === 'ROOM_CLOSED' ? 'room:closed' : 'room:expired', {
            roomCode: code,
          }),
        );
        await screen.findByRole('heading', {
          name: errorCode === 'ROOM_CLOSED' ? 'Room closed' : 'Room expired',
        });
        expect(router.state.location.pathname).toBe(location);
        expect(useContextStore.getState().state).toBeNull();
        expect(useContextStore.getState().localDraft).toBeNull();
        expect(screen.getByRole('link', { name: 'Back to Home' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
        act(() => socket.server('connect'));
        expect(
          view === 'deck'
            ? useVotingStore.getState().termination
            : useContextStore.getState().error,
        ).toBe(errorCode);
      },
    );
    it.each(['ROOM_CLOSED', 'ROOM_EXPIRED'] as const)(
      'handles %s from recovery without showing raw server details',
      async (errorCode) => {
        const router = await open(view);
        const location = router.state.location.pathname;
        server.use(
          http.get(view === 'deck' ? `${env.apiUrl}/api/v1/rooms/${code}/voting` : stateUrl, () =>
            HttpResponse.json(
              { error: { code: errorCode, message: 'SQL private stack' } },
              { status: 410 },
            ),
          ),
        );
        act(() => {
          socket.server('disconnect');
          socket.server('connect');
        });
        await screen.findByRole('heading', {
          name: errorCode === 'ROOM_CLOSED' ? 'Room closed' : 'Room expired',
        });
        expect(router.state.location.pathname).toBe(location);
        expect(screen.queryByText('SQL private stack')).not.toBeInTheDocument();
        expect(useContextStore.getState().state).toBeNull();
      },
    );
    it('clears private state and exits when another tab leaves the session', async () => {
      const router = await open(view);
      clearSession(code);
      act(() =>
        window.dispatchEvent(new StorageEvent('storage', { key: `swipeat:session:${code}` })),
      );
      await waitFor(() => expect(router.state.location.pathname).toBe('/'));
      expect(useContextStore.getState().state).toBeNull();
      expect(getSession(code)).toBeNull();
    });
    it('handles session:ended without requiring a storage event first', async () => {
      const router = await open(view);
      act(() => socket.server('session:ended', { reason: 'LEFT' }));
      await waitFor(() => expect(router.state.location.pathname).toBe('/'));
      expect(useContextStore.getState().state).toBeNull();
      expect(useContextStore.getState().localDraft).toBeNull();
      expect(getSession(code)).toBeNull();
    });
  });
});
