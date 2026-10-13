import { render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';

import { clearSession, getSession, saveSession } from '../src/lib/session';
import { mockRoomStore } from '../src/mocks/room-store';
import { routes } from '../src/routes';

beforeEach(() => {
  mockRoomStore.reset();
  clearSession('AB12CD');
  clearSession('FULL00');
});

describe('QA E2E Flow: Session Recovery & Direct Navigation (UC-02 / UC-03)', () => {
  it('người dùng đã có session hợp lệ mở link /join/AB12CD được tự động chuyển thẳng vào Lobby', async () => {
    // 1. Lưu sẵn session hợp lệ của Host "Thy"
    saveSession('AB12CD', {
      participantId: '00000000-0000-4000-8000-000000000001',
      participantToken: 'mock-token-AB12CD-1',
    });

    // 2. Mở link tham gia /join/AB12CD
    const router = createMemoryRouter(routes, { initialEntries: ['/join/AB12CD'] });
    render(<RouterProvider router={router} />);

    // 3. Hệ thống kiểm tra session hợp lệ và chuyển thẳng sang /room/AB12CD
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/room/AB12CD');
    });

    expect(await screen.findByText('(you)')).toBeInTheDocument();
  });

  it('thành viên cũ có session hợp lệ vẫn có thể vào lại phòng khi phòng đã đầy 10/10', async () => {
    // 1. Lưu sẵn session của Host phòng FULL00
    saveSession('FULL00', {
      participantId: '00000000-0000-4000-8000-000000000201',
      participantToken: 'mock-token-FULL00-1',
    });

    // 2. Mở link /join/FULL00
    const router = createMemoryRouter(routes, { initialEntries: ['/join/FULL00'] });
    render(<RouterProvider router={router} />);

    // 3. Hệ thống cho phép vào thẳng Lobby dù phòng đã 10/10
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/room/FULL00');
    });

    expect(await screen.findByText('Room is full.')).toBeInTheDocument();
  });

  it('người mới không có session mở phòng đầy (FULL00) sẽ thấy thông báo Room Full', async () => {
    // 1. Không có session
    const router = createMemoryRouter(routes, { initialEntries: ['/join/FULL00'] });
    render(<RouterProvider router={router} />);

    // 2. Hiển thị màn hình lỗi báo phòng đã đầy
    await screen.findByRole('heading', { name: 'Room full' });
    expect(
      screen.getByText('This room has reached its participant limit.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Home' })).toBeInTheDocument();
  });

  it('session không hợp lệ / giả mạo sẽ tự động bị xóa và hiển thị form nhập nickname mới', async () => {
    // 1. Lưu session có format chuẩn nhưng không tồn tại trên server (401 INVALID_SESSION)
    saveSession('AB12CD', {
      participantId: '00000000-0000-4000-8000-999999999999',
      participantToken: 'mock-token-AB12CD-nonexistent-credential',
    });

    // 2. Mở link /join/AB12CD
    const router = createMemoryRouter(routes, { initialEntries: ['/join/AB12CD'] });
    render(<RouterProvider router={router} />);

    // 3. Session giả mạo bị dọn dẹp khỏi localStorage
    await waitFor(() => {
      expect(getSession('AB12CD')).toBeNull();
    });

    // 4. Màn hình hiển thị form nhập nickname để tham gia lại từ đầu
    await screen.findByRole('textbox', { name: 'Display Nickname' });
    expect(screen.getByRole('button', { name: 'Join room' })).toBeInTheDocument();
  });
});
