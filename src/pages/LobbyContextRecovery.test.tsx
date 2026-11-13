import type * as Environment from '../config/env';
vi.mock('../config/env', async (original) => {
  const actual = await original<typeof Environment>();
  return { env: { ...actual.env, enableEpic3Voting: true } };
});
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  cancelContext,
  generateDeck,
  getContextState,
  getDeck,
  startContext,
  submitCriteria,
} from '../api/context';
import { getLobby, joinRoom, leaveRoom } from '../api/rooms';
import { env } from '../config/env';
import { getSession, saveSession } from '../lib/session';
import { connectLobby, type LobbySocket } from '../lib/socket';
import { mockContextStore } from '../mocks/context-store';
import { mockRoomStore } from '../mocks/room-store';
import { server } from '../mocks/server';
import { routes } from '../routes';
import { useContextStore } from '../stores/context';
import { useVotingStore } from '../stores/voting';
import { useLobbyStore } from '../stores/lobby';
import { criteriaInput } from '../test/context-fixtures';
import { FakeLobbySocket } from '../test/lobby-socket';

vi.mock('../lib/socket', () => ({ connectLobby: vi.fn() }));
const code = 'FIVE00';
const token = (n = 1) => `mock-token-${code}-${n}`;
const stateUrl = `${env.apiUrl}/api/v1/rooms/${code}/context/state`;
const startUrl = `${env.apiUrl}/api/v1/rooms/${code}/context/start`;
let socket: FakeLobbySocket;
const originalDialog = ['showModal', 'close'].map((name) =>
  Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name),
);
beforeAll(() => {
  for (const name of ['showModal', 'close'])
    Object.defineProperty(HTMLDialogElement.prototype, name, {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = name === 'showModal';
      },
    });
});
afterAll(() => {
  ['showModal', 'close'].forEach((name, i) => {
    const descriptor = originalDialog[i];
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  });
});
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mockRoomStore.reset();
  mockContextStore.reset();
  useContextStore.getState().reset();
  env.useMock = false;
  socket = new FakeLobbySocket();
  vi.mocked(connectLobby).mockReturnValue(socket as unknown as LobbySocket);
});
afterEach(() => {
  env.useMock = false;
});
async function saveMember(credential = token()) {
  const own = await getContextState(code, credential);
  saveSession(code, { participantId: own.me.participantId, participantToken: credential });
}
function renderLobby(waitingReason?: string) {
  const router = createMemoryRouter(routes, {
    initialEntries: [{ pathname: `/room/${code}`, state: { contextWaitingReason: waitingReason } }],
  });
  const rendered = render(<RouterProvider router={router} />);
  return { router, ...rendered };
}
async function recovered() {
  await waitFor(() => expect(useContextStore.getState().state).not.toBeNull());
  await waitFor(() => expect(useContextStore.getState().recovering).toBe(false));
}
async function connect() {
  await waitFor(() => expect(connectLobby).toHaveBeenCalled());
  act(() => socket.server('connect'));
  await recovered();
}
function confirm(name: string) {
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
}
async function submitAll() {
  await Promise.all([1, 2, 3, 4, 5].map((n) => submitCriteria(code, token(n), criteriaInput)));
}

describe('T15 integrated Lobby and round recovery on PR21/PR22', () => {
  it('retries a failed T17 entry recovery without routing from the inherited Guest snapshot', async () => {
    await startContext(code, token());
    const late = await joinRoom(code, { nickname: 'Recovering Host' });
    const inherited = await getContextState(code, late.participantToken);
    await leaveRoom(code, token(), late.participant.participantId);
    await saveMember(late.participantToken);
    const scope = { roomCode: code, participantId: late.participant.participantId };
    useContextStore.getState().activate(scope);
    useContextStore.getState().recover(scope, inherited);
    server.use(http.get(stateUrl, () => HttpResponse.error(), { once: true }));
    const router = createMemoryRouter(routes, {
      initialEntries: [`/room/${code}/status?view=true`],
    });
    render(<RouterProvider router={router} />);
    await screen.findByRole('heading', { name: 'Unable to load this round' });
    expect(router.state.location.pathname).toBe(`/room/${code}/status`);
    expect(screen.queryByTestId('group-status-page')).not.toBeInTheDocument();
    expect(useContextStore.getState().state).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByTestId('group-status-page');
    await recovered();
    expect(router.state.location.pathname).toBe(`/room/${code}/status`);
    expect(useContextStore.getState().state?.me).toMatchObject({ role: 'HOST', inRound: false });
    expect(screen.getByRole('button', { name: 'Cancel Round' })).toBeEnabled();
    expect(useContextStore.getState().state?.deck).toBeNull();
  });

  it.each(['COLLECTING', 'DECK_READY'] as const)(
    'recovers a newly transferred Host before routing from an inherited Guest snapshot in %s',
    async (phase) => {
      await startContext(code, token());
      const late = await joinRoom(code, { nickname: 'Transferred Host' });
      const inherited = await getContextState(code, late.participantToken);
      await leaveRoom(code, token(), late.participant.participantId);
      if (phase === 'DECK_READY') {
        await Promise.all([2, 3, 4, 5].map((n) => submitCriteria(code, token(n), criteriaInput)));
        await generateDeck(code, late.participantToken);
      }
      await saveMember(late.participantToken);
      const inheritedScope = { roomCode: code, participantId: late.participant.participantId };
      useContextStore.getState().activate(inheritedScope);
      useContextStore.getState().recover(inheritedScope, inherited);
      const router = createMemoryRouter(routes, {
        initialEntries: [`/room/${code}/status?view=true`],
      });
      const reads = vi.fn();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      server.use(
        http.get(stateUrl, async () => {
          reads();
          await gate;
          return undefined;
        }),
      );
      render(<RouterProvider router={router} />);
      try {
        await waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
        expect(router.state.location.pathname).toBe(`/room/${code}/status`);
        expect(screen.queryByTestId('group-status-page')).not.toBeInTheDocument();
      } finally {
        await act(async () => release());
      }
      await screen.findByTestId('group-status-page');
      await recovered();
      expect(router.state.location.pathname).toBe(`/room/${code}/status`);
      expect(useContextStore.getState().state?.me).toMatchObject({ role: 'HOST', inRound: false });
      expect(useContextStore.getState().state?.deck).toBeNull();
      expect(useContextStore.getState().state?.myCriteria).toBeNull();
      expect(socket.disconnect).not.toHaveBeenCalled();
    },
  );

  it('has one context-event owner and does not recover the round for ordinary Lobby presence', async () => {
    await saveMember();
    renderLobby();
    await connect();
    expect(socket.listeners.get('context:started')?.size).toBe(1);
    expect(socket.listeners.get('context:cancelled')?.size).toBe(1);
    expect(socket.listeners.get('lobby:state')?.size).toBe(1);
    const reads = vi.fn();
    server.use(
      http.get(stateUrl, () => {
        reads();
        return undefined;
      }),
    );
    const lobby = await getLobby(code, token());
    lobby.participants[1]!.connectionStatus = 'GRACE_PERIOD';
    act(() => socket.server('lobby:state', lobby));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    expect(reads).not.toHaveBeenCalled();
    expect(useContextStore.getState().recovering).toBe(false);
    expect(screen.getByTestId('start-context-button')).toBeEnabled();
    act(() => socket.server('context:started', { status: 'invalid' }));
    await screen.findByRole('alert');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(reads).not.toHaveBeenCalled();
  });

  it('keeps the newer socket Lobby snapshot when context recovery returns an older one', async () => {
    await saveMember();
    const oldLobby = await getLobby(code, token());
    const freshLobby = structuredClone(oldLobby);
    freshLobby.participants[1]!.nickname = 'Fresh Guest';
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reads = vi.fn();
    server.use(
      http.get(`${env.apiUrl}/api/v1/rooms/${code}/lobby`, async () => {
        reads();
        if (reads.mock.calls.length !== 2) return undefined;
        await gate;
        return HttpResponse.json(oldLobby);
      }),
    );
    renderLobby();
    try {
      await waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(socket.listeners.get('lobby:state')?.size).toBe(1));
      act(() => socket.server('lobby:state', freshLobby));
      await screen.findByText('Fresh Guest');
    } finally {
      await act(async () => release());
    }
    await recovered();
    expect(useLobbyStore.getState().state?.participants[1]?.nickname).toBe('Fresh Guest');
    expect(screen.getByText('Fresh Guest')).toBeInTheDocument();
  });

  it('keeps one connected socket through Start, Criteria, Status and Cancel back to Lobby', async () => {
    await saveMember();
    const { router } = renderLobby();
    await connect();
    await waitFor(() => expect(screen.getByTestId('start-context-button')).toBeEnabled());
    fireEvent.click(screen.getByTestId('start-context-button'));
    await screen.findByRole('heading', { name: 'Personal criteria' });
    await recovered();
    fireEvent.click(screen.getByRole('link', { name: 'View Group Status' }));
    await screen.findByRole('heading', { name: 'Group completion' });
    await recovered();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Round' }));
    confirm('Cancel Round and Return to Lobby');
    await screen.findByRole('heading', { name: 'Participants (5/10)' });
    await waitFor(() => expect(screen.getByTestId('start-context-button')).toBeEnabled());
    expect(useContextStore.getState().state?.round).toBeNull();
    expect(useContextStore.getState().state?.myCriteria).toBeNull();
    expect(getSession(code)?.participantToken).toBe(token());
    expect(connectLobby).toHaveBeenCalledTimes(1);
    expect(socket.disconnect).not.toHaveBeenCalled();
    await act(() => router.navigate('/'));
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
    expect([...socket.listeners.values()].every((listeners) => listeners.size === 0)).toBe(true);
  });

  it('recovers a Guest into Criteria on Start without creating another participant or socket', async () => {
    await saveMember(token(2));
    renderLobby();
    await connect();
    const started = await startContext(code, token());
    act(() => socket.server('context:started', { status: started.status }));
    await screen.findByRole('heading', { name: 'Personal criteria' });
    await recovered();
    expect((await getLobby(code, token(2))).participants).toHaveLength(5);
    expect(connectLobby).toHaveBeenCalledTimes(1);
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it.each(['COLLECTING', 'GENERATING', 'NO_MATCH', 'DECK_READY'] as const)(
    'restores %s from a Lobby deep link using the existing round',
    async (phase) => {
      await startContext(code, token());
      await submitAll();
      if (phase === 'GENERATING')
        await mockRoomStore.run(() =>
          mockContextStore.run(() => mockContextStore.beginGenerate(code, token(), {})),
        );
      if (phase === 'DECK_READY') await generateDeck(code, token());
      if (phase === 'NO_MATCH') {
        await submitCriteria(code, token(2), { ...criteriaInput, allergies: ['SESAME'] });
        await expect(generateDeck(code, token())).rejects.toMatchObject({
          code: 'NO_MATCHING_PLACES',
        });
      }
      await saveMember();
      const { router } = renderLobby();
      await screen.findByRole('heading', {
        name: {
          COLLECTING: 'Group completion',
          GENERATING: 'Generating Master Deck',
          NO_MATCH: 'No matching places',
          DECK_READY: 'Evaluate places',
        }[phase],
      });
      if (phase === 'DECK_READY')
        await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
      else await recovered();
      expect(router.state.location.pathname).toBe(
        phase === 'DECK_READY' ? `/room/${code}/vote` : `/room/${code}/status`,
      );
      if (phase === 'DECK_READY') expect(useVotingStore.getState().entry?.roundId).toBeTruthy();
      else expect(useContextStore.getState().state?.round?.roundNo).toBe(1);
      expect(connectLobby).toHaveBeenCalledTimes(1);
      expect(socket.disconnect).not.toHaveBeenCalled();
    },
  );

  it('clears a late Guest’s stale waiting state after Cancel and reacts to the next Start', async () => {
    await startContext(code, token());
    const late = await joinRoom(code, { nickname: 'Late guest' });
    await saveMember(late.participantToken);
    renderLobby('JOINED_DURING_ROUND');
    await connect();
    await screen.findByTestId('session-in-progress');
    expect(screen.queryByRole('link', { name: 'View Group Status' })).not.toBeInTheDocument();
    await cancelContext(code, token());
    act(() => socket.server('context:cancelled', { roundNo: 1 }));
    await waitFor(() =>
      expect(screen.queryByTestId('session-in-progress')).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(screen.getByTestId('context-entry-badge')).toHaveAttribute('data-state', 'available'),
    );
    const next = await startContext(code, token());
    act(() => socket.server('context:started', { status: next.status }));
    await screen.findByRole('heading', { name: 'Personal criteria' });
    await recovered();
    expect(useContextStore.getState().state?.round?.roundNo).toBe(2);
    expect(getSession(code)?.participantToken).toBe(late.participantToken);
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it('lets a transferred late Host reach public Status and Proceed without receiving the deck', async () => {
    await startContext(code, token());
    await Promise.all([2, 3, 4].map((n) => submitCriteria(code, token(n), criteriaInput)));
    const late = await joinRoom(code, { nickname: 'New Host' });
    await leaveRoom(code, token(), late.participant.participantId);
    await saveMember(late.participantToken);
    const { router } = renderLobby();
    await connect();
    fireEvent.click(await screen.findByRole('link', { name: 'View Group Status' }));
    await screen.findByRole('heading', { name: 'Group completion' });
    await recovered();
    fireEvent.click(screen.getByTestId('group-generate'));
    confirm('Proceed with Submitted Participants');
    await screen.findByText(
      'The current round’s places are ready. You are waiting for the next round.',
    );
    await recovered();
    expect(useContextStore.getState().state?.deck).toBeNull();
    expect(screen.queryByTestId('deck-ready-page')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await expect(getDeck(code, late.participantToken)).rejects.toMatchObject({
      code: 'NOT_IN_CURRENT_ROUND',
    });
    expect((await getDeck(code, token(2))).size).toBe(20);
    await act(() => router.navigate(`/room/${code}/deck`));
    await screen.findByRole('heading', { name: 'Round completed' });
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it('keeps disconnected actions blocked across navigation and recovers on reconnect', async () => {
    await startContext(code, token());
    const late = await joinRoom(code, { nickname: 'New Host' });
    await leaveRoom(code, token(), late.participant.participantId);
    await saveMember(late.participantToken);
    const { router } = renderLobby();
    await connect();
    act(() => socket.server('disconnect'));
    await act(() => router.navigate(`/room/${code}/status?view=true`));
    await screen.findByRole('heading', { name: 'Group completion' });
    await recovered();
    expect(useContextStore.getState().reconnecting).toBe(true);
    expect(screen.getByRole('button', { name: 'Cancel Round' })).toBeDisabled();
    act(() => socket.server('connect'));
    await recovered();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel Round' })).toBeEnabled());
    expect(connectLobby).toHaveBeenCalledTimes(1);
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it('updates waiting Host controls immediately after a live Host transfer', async () => {
    await startContext(code, token());
    const late = await joinRoom(code, { nickname: 'Next Host' });
    await saveMember(late.participantToken);
    renderLobby();
    await connect();
    await screen.findByTestId('session-in-progress');
    expect(screen.queryByRole('link', { name: 'View Group Status' })).not.toBeInTheDocument();
    await leaveRoom(code, token(), late.participant.participantId);
    const state = await getContextState(code, late.participantToken);
    const lobby = await getLobby(code, late.participantToken);
    act(() => {
      // Real Host transfer broadcasts membership as well as round status. The
      // Lobby observer owns the role badge; context recovery must not overwrite it.
      socket.server('lobby:state', lobby);
      socket.server('context:status-changed', {
        status: state.status,
        lastEvent: { type: 'HOST_CHANGED', newHostParticipantId: late.participant.participantId },
      });
    });
    await screen.findByRole('link', { name: 'View Group Status' });
    expect(useContextStore.getState().state?.me.role).toBe('HOST');
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it('blocks Start on failed recovery, exposes a safe message and retries', async () => {
    await saveMember();
    server.use(http.get(stateUrl, () => HttpResponse.error(), { once: true }));
    renderLobby();
    await screen.findByRole('alert');
    expect(screen.getByTestId('start-context-button')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry round recovery' }));
    await waitFor(() => expect(screen.getByTestId('start-context-button')).toBeEnabled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([false, true])(
    'guards repeated Start and ignores its late response after leaving=%s',
    async (leaving) => {
      await saveMember();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const writes = vi.fn();
      server.use(
        http.post(startUrl, async () => {
          writes();
          await gate;
          return undefined;
        }),
      );
      const { router } = renderLobby();
      await connect();
      await waitFor(() => expect(screen.getByTestId('start-context-button')).toBeEnabled());
      const start = screen.getByTestId('start-context-button');
      fireEvent.click(start);
      fireEvent.click(start);
      await waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
      if (leaving) await act(() => router.navigate('/'));
      await act(async () => {
        release();
      });
      if (leaving) {
        await screen.findByRole('heading', { name: 'SwipEat' });
        expect(router.state.location.pathname).toBe('/');
        expect(useContextStore.getState().state).toBeNull();
        expect(socket.disconnect).toHaveBeenCalledTimes(1);
      } else await screen.findByRole('heading', { name: 'Personal criteria' });
    },
  );

  it.each(['ROOM_CLOSED', 'ROOM_EXPIRED'] as const)(
    'ends Lobby recovery on %s and clears the shared connection',
    async (error) => {
      await saveMember();
      const { router } = renderLobby();
      await connect();
      act(() =>
        socket.server(error === 'ROOM_CLOSED' ? 'room:closed' : 'room:expired', { roomCode: code }),
      );
      await screen.findByRole('heading', {
        name: error === 'ROOM_CLOSED' ? 'Room closed' : 'Room expired',
      });
      expect(router.state.location.pathname).toBe(`/room/${code}`);
      expect(useContextStore.getState().state).toBeNull();
      expect(socket.disconnect).toHaveBeenCalledTimes(1);
    },
  );
});
