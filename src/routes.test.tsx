import { render, screen } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from './routes';
import { saveSession } from './lib/session';
import { mockRoomStore } from './mocks/room-store';

vi.mock('./lib/lobby-realtime', () => ({ watchLobby: vi.fn(() => () => {}) }));

beforeEach(() => {
  localStorage.clear();
  mockRoomStore.reset();
});

function renderAt(path: string) {
  if (path.startsWith('/room/'))
    saveSession('AB12CD', {
      participantId: '00000000-0000-4000-8000-000000000001',
      participantToken: 'mock-token-AB12CD-1',
    });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
}

describe('Epic 1 routes', () => {
  it.each([
    ['/', 'SwipEat'],
    ['/create', 'Create room'],
    ['/join/ab12cd', 'Join room'],
    ['/room/AB12CD', 'Lobby'],
    ['/does-not-exist', 'Page not found'],
  ])('%s renders "%s"', async (path, heading) => {
    renderAt(path);
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
  });

  it('shows the room code from the URL upper-cased', async () => {
    renderAt('/join/ab12cd');
    expect(await screen.findByText('AB12CD')).toBeInTheDocument();
  });

  it('wraps every page in the mobile layout with a link home', async () => {
    renderAt('/create');
    expect(await screen.findByRole('link', { name: 'SwipEat' })).toHaveAttribute('href', '/');
  });
});
