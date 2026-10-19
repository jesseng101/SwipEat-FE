import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { clearSession, getSession, saveSession } from '../src/lib/session';
import { mockRoomStore } from '../src/mocks/room-store';
import { routes } from '../src/routes';

const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const close = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');

beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
});

afterAll(() => {
  for (const [key, descriptor] of [
    ['showModal', showModal],
    ['close', close],
  ] as const) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, key, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, key);
  }
});

beforeEach(() => {
  mockRoomStore.reset();
  clearSession('FIVE00');
  clearSession('AB12CD');
});

describe('QA E2E Flow: Leave and Transfer Host (UC-04)', () => {
  it('Guest rời phòng thành công: xóa session và điều hướng về trang chủ', async () => {
    // 1. Giả lập Guest "An" đã có session trong phòng FIVE00
    saveSession('FIVE00', {
      participantId: '00000000-0000-4000-8000-000000000102',
      participantToken: 'mock-token-FIVE00-2',
    });

    const router = createMemoryRouter(routes, { initialEntries: ['/room/FIVE00'] });
    render(<RouterProvider router={router} />);

    // 2. Chờ Lobby tải xong danh sách phòng
    await screen.findByText('FIVE00');
    expect(screen.getByText('(you)')).toBeInTheDocument();

    // 3. Guest bấm nút trigger Leave room
    const triggerBtn = screen.getByRole('button', { name: 'Leave room' });
    fireEvent.click(triggerBtn);

    // 4. Modal mở lên, tìm nút submit bên trong dialog
    const dialog = await screen.findByRole('dialog');
    const confirmBtn = within(dialog).getByRole('button', { name: 'Leave room' });
    fireEvent.click(confirmBtn);

    // 5. Điều hướng về trang chủ và session bị xóa
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/');
    });
    expect(getSession('FIVE00')).toBeNull();
  });

  it('Host chuyển quyền kế nhiệm khi rời phòng có nhiều thành viên', async () => {
    // 1. Giả lập Host "Thy" trong phòng FIVE00 (5 người)
    saveSession('FIVE00', {
      participantId: '00000000-0000-4000-8000-000000000101',
      participantToken: 'mock-token-FIVE00-1',
    });

    const router = createMemoryRouter(routes, { initialEntries: ['/room/FIVE00'] });
    render(<RouterProvider router={router} />);

    // 2. Chờ tải Lobby
    await screen.findByText('FIVE00');
    expect(screen.getByText('Host')).toBeInTheDocument();

    // 3. Host bấm Leave room
    fireEvent.click(screen.getByRole('button', { name: 'Leave room' }));

    // 4. Modal yêu cầu chọn Host mới mở lên
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('heading', { name: 'Choose the new host' }),
    ).toBeInTheDocument();
    const submitBtn = within(dialog).getByRole('button', { name: 'Transfer host and leave' });
    expect(submitBtn).toBeDisabled();

    // 5. Chọn "Bảo" làm tân Host
    const radioBao = within(dialog).getByRole('radio', { name: 'Bảo' });
    fireEvent.click(radioBao);
    expect(submitBtn).toBeEnabled();

    // 6. Xác nhận chuyển giao và rời phòng
    fireEvent.click(submitBtn);

    // 7. Cựu Host về trang chủ và bị xóa session
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/');
    });
    expect(getSession('FIVE00')).toBeNull();
  });

  it('Host ở một mình bấm Leave room: đóng phòng đối với tất cả', async () => {
    // 1. Host "Thy" ở 1 mình trong phòng AB12CD
    saveSession('AB12CD', {
      participantId: '00000000-0000-4000-8000-000000000001',
      participantToken: 'mock-token-AB12CD-1',
    });

    const router = createMemoryRouter(routes, { initialEntries: ['/room/AB12CD'] });
    render(<RouterProvider router={router} />);

    // 2. Chờ tải Lobby
    await screen.findByText('AB12CD');

    // 3. Bấm Leave room
    fireEvent.click(screen.getByRole('button', { name: 'Leave room' }));

    // 4. Modal cảnh báo đóng phòng mở lên
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Close room?' })).toBeInTheDocument();
    expect(
      within(dialog).getByText('Leaving will close the room for everyone.'),
    ).toBeInTheDocument();

    // 5. Xác nhận đóng phòng
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close room and leave' }));

    // 6. Về trang chủ và session bị dọn dẹp
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/');
    });
    expect(getSession('AB12CD')).toBeNull();
  });
});
