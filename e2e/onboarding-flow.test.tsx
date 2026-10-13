import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';

import { presetPlaces } from '../src/data/preset-places';
import { clearSession, getSession } from '../src/lib/session';
import { mockRoomStore } from '../src/mocks/room-store';
import { routes } from '../src/routes';

beforeEach(() => {
  mockRoomStore.reset();
  // Clear any sessions
  clearSession('AB12CD');
});

describe('QA E2E Flow: Room Creation and Guest Onboarding Flow', () => {
  it('thực hiện trọn vẹn luồng Host tạo phòng và chuyển đến Lobby', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/create'] });
    render(<RouterProvider router={router} />);

    // 1. Host nhập Nickname
    const nicknameInput = screen.getByRole('textbox', { name: 'Display Nickname' });
    fireEvent.change(nicknameInput, { target: { value: 'HostThy' } });

    // 2. Host chọn preset place (HCMUT Campus 1)
    const presetBtn = screen.getByRole('button', { name: presetPlaces[0]!.label });
    fireEvent.click(presetBtn);

    // 3. Nút Create room được kích hoạt
    const createBtn = screen.getByRole('button', { name: 'Create room' });
    expect(createBtn).toBeEnabled();
    fireEvent.click(createBtn);

    // 4. Chuyển hướng thành công sang /room/:roomCode
    await waitFor(() => {
      expect(router.state.location.pathname).toMatch(/^\/room\/[A-Z0-9]{6}$/);
    });

    const roomCode = router.state.location.pathname.replace('/room/', '');
    expect(getSession(roomCode)).not.toBeNull();
  });

  it('Guest vào link /join/AB12CD, thử nickname trùng và sau đó tham gia thành công', async () => {
    // AB12CD là mock demo room sẵn có với 1 thành viên là Host "Thy"
    const router = createMemoryRouter(routes, { initialEntries: ['/join/AB12CD'] });
    render(<RouterProvider router={router} />);

    // 1. Preview hiển thị thông tin phòng
    await screen.findByText('AB12CD');
    expect(screen.getByText('1/10 people')).toBeInTheDocument();

    // 2. Nhập nickname trùng với Host: "Thy" (case-insensitive "thy")
    const nicknameInput = screen.getByRole('textbox', { name: 'Display Nickname' });
    fireEvent.change(nicknameInput, { target: { value: 'thy' } });

    const joinBtn = screen.getByRole('button', { name: 'Join room' });
    expect(joinBtn).toBeEnabled();
    fireEvent.click(joinBtn);

    // 3. Hiển thị thông báo nickname đã được sử dụng
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/already in use/i);
    });

    // 4. Đổi nickname hợp lệ: "Bảo"
    fireEvent.change(nicknameInput, { target: { value: 'Bảo' } });
    fireEvent.click(joinBtn);

    // 5. Tham gia thành công và chuyển vào Lobby
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/room/AB12CD');
    });
  });
});
