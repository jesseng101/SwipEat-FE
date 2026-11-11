import type * as Environment from '../config/env';
vi.mock('../config/env', async (original) => {
  const actual = await original<typeof Environment>();
  return { env: { ...actual.env, enableEpic3Voting: true } };
});
import { act, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { generateDeck, startContext, submitCriteria } from '../api/context';
import { joinRoom } from '../api/rooms';
import { env } from '../config/env';
import type * as ContextRealtime from '../lib/context-realtime';
import type * as VotingRealtime from '../lib/voting-realtime';
import { saveSession } from '../lib/session';
import { mockContextStore } from '../mocks/context-store';
import { mockRoomStore } from '../mocks/room-store';
import { server } from '../mocks/server';
import { routes } from '../routes';
import { useContextStore } from '../stores/context';
import { criteriaInput } from '../test/context-fixtures';

vi.mock('../lib/lobby-realtime', () => ({ watchLobby: vi.fn(() => () => {}) }));
vi.mock('../lib/context-realtime', async (original) => {
  const actual = await original<typeof ContextRealtime>();
  return {
    ...actual,
    watchContext: (options: Parameters<typeof actual.watchContext>[0]) =>
      actual.watchContext({ ...options, useMock: true }),
  };
});
vi.mock('../lib/voting-realtime', async (original) => {
  const actual = await original<typeof VotingRealtime>();
  return {
    ...actual,
    watchVoting: (options: Parameters<typeof actual.watchVoting>[0]) =>
      actual.watchVoting({ ...options, useMock: true }),
  };
});
const code = 'FIVE00';
const token = 'mock-token-FIVE00-1';
beforeEach(() => {
  localStorage.clear();
  mockRoomStore.reset();
  mockContextStore.reset();
  useContextStore.getState().reset();
});
function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}
async function member() {
  const state = await startContext(code, token);
  saveSession(code, { participantId: state.me.participantId, participantToken: token });
}
describe('Epic 2 recovery route shells', () => {
  it('restores a draft from a deep link and observes submission without a page reload', async () => {
    await member();
    const router = renderAt('/room/five00/deck');
    expect(await screen.findByRole('heading', { name: 'Personal criteria' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/room/FIVE00/criteria');
    await act(() => submitCriteria(code, token, criteriaInput));
    expect(await screen.findByRole('heading', { name: 'Group completion' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/room/FIVE00/status');
  });
  it('routes a waiting member to the Lobby instead of exposing criteria or a deck', async () => {
    await member();
    const late = await joinRoom(code, { nickname: 'Late guest' });
    saveSession(code, {
      participantId: late.participant.participantId,
      participantToken: late.participantToken,
    });
    const router = renderAt('/room/FIVE00/deck');
    expect(await screen.findByRole('heading', { name: 'Lobby' })).toBeInTheDocument();
    expect(router.state.location.state).toMatchObject({
      contextWaitingReason: 'JOINED_DURING_ROUND',
    });
    expect(screen.queryByText('Demo place 1')).not.toBeInTheDocument();
  });
  it('recovers the finalized shared deck', async () => {
    await member();
    await Promise.all(
      [1, 2, 3].map((n) => submitCriteria(code, `mock-token-FIVE00-${n}`, criteriaInput)),
    );
    await generateDeck(code, token, { proceedWithSubmittedOnly: true });
    const router = renderAt('/room/FIVE00/status');
    expect(await screen.findByRole('heading', { name: 'Evaluate places' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/room/FIVE00/vote');
  });
  it('shows a terminal message without automatically redirecting Home', async () => {
    await member();
    server.use(
      http.get(`${env.apiUrl}/api/v1/rooms/FIVE00/context/state`, () =>
        HttpResponse.json(
          { error: { code: 'ROOM_EXPIRED', message: 'technical detail' } },
          { status: 410 },
        ),
      ),
    );
    const router = renderAt('/room/FIVE00/criteria');
    expect(await screen.findByRole('heading', { name: 'Room expired' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/room/FIVE00/criteria');
    expect(screen.queryByText('technical detail')).not.toBeInTheDocument();
  });
  it('rejects an invalid code before loading the round', async () => {
    renderAt('/room/ABC/criteria');
    expect(await screen.findByRole('heading', { name: 'Invalid room code' })).toBeInTheDocument();
  });
});
