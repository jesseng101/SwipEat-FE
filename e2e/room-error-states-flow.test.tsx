import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';

import { getErrorMessage } from '../src/lib/errors';
import { clearSession } from '../src/lib/session';
import { mockRoomStore } from '../src/mocks/room-store';
import { routes } from '../src/routes';

beforeEach(() => {
  mockRoomStore.reset();
  clearSession('NOTFND');
  clearSession('CLOSED');
  clearSession('EXPIRE');
});

describe('QA E2E Flow: Room Error States & Fallbacks (UC-05)', () => {
  it('hiển thị màn hình lỗi khi phòng không tồn tại (NOTFND) và nút Back to Home hoạt động', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/join/NOTFND'] });
    render(<RouterProvider router={router} />);

    // Chờ màn hình lỗi Room not found
    await screen.findByRole('heading', { name: 'Room not found' });
    expect(screen.getByRole('alert')).toHaveTextContent(getErrorMessage('ROOM_NOT_FOUND'));

    // Bấm Back to Home
    const homeBtn = screen.getByRole('link', { name: 'Back to Home' });
    fireEvent.click(homeBtn);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/');
    });
  });

  it('hiển thị màn hình lỗi khi phòng đã bị đóng (CLOSED)', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/join/CLOSED'] });
    render(<RouterProvider router={router} />);

    await screen.findByRole('heading', { name: 'Room closed' });
    expect(screen.getByRole('alert')).toHaveTextContent(getErrorMessage('ROOM_CLOSED'));
    expect(screen.getByRole('link', { name: 'Back to Home' })).toBeInTheDocument();
  });

  it('hiển thị màn hình lỗi khi phòng đã hết hạn 24h (EXPIRE) và không tự redirect', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/join/EXPIRE'] });
    render(<RouterProvider router={router} />);

    await screen.findByRole('heading', { name: 'Room expired' });
    expect(screen.getByRole('alert')).toHaveTextContent(getErrorMessage('ROOM_EXPIRED'));

    // Màn hình vẫn giữ nguyên, không tự động chuyển trang lung tung
    expect(screen.getByRole('link', { name: 'Back to Home' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/join/EXPIRE');
  });

  it('hiển thị lỗi mã phòng không hợp lệ khi URL chứa format sai', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/join/INVALID_CODE_123'] });
    render(<RouterProvider router={router} />);

    await screen.findByRole('heading', { name: 'Invalid room code' });
    expect(screen.getByRole('alert')).toHaveTextContent(getErrorMessage('INVALID_ROOM_CODE'));
    expect(screen.getByRole('link', { name: 'Back to Home' })).toBeInTheDocument();
  });
});
