import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as places from '../api/places';
import type { ReferencePoint } from '../api/types';
import { presetPlaces } from '../data/preset-places';
import { ReferencePointPicker } from './ReferencePointPicker';

const mockSuggestion: ReferencePoint = {
  lat: 10.772,
  lng: 106.658,
  label: 'Đại học Bách Khoa TP.HCM - Lý Thường Kiệt',
};

describe('UI Component: ReferencePointPicker', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('hiển thị đầy đủ 5 presets và gọi onChange khi người dùng click chọn', () => {
    const onChange = vi.fn();
    render(<ReferencePointPicker value={null} onChange={onChange} disabled={false} />);

    // Kiểm tra đủ 5 nút preset
    for (const preset of presetPlaces) {
      expect(screen.getByRole('button', { name: preset.label })).toBeInTheDocument();
    }

    // Click vào preset đầu tiên (HCMUT Campus 1)
    const firstPreset = presetPlaces[0]!;
    fireEvent.click(screen.getByRole('button', { name: firstPreset.label }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({
      lat: firstPreset.lat,
      lng: firstPreset.lng,
      label: firstPreset.label,
    });
  });

  it('hiển thị nhãn Selected khi đã có giá trị được chọn', () => {
    const selected = presetPlaces[0]!;
    render(<ReferencePointPicker value={selected} onChange={vi.fn()} disabled={false} />);

    expect(screen.getByText('Selected:')).toBeInTheDocument();
    const selectedPresetBtn = screen.getByRole('button', { name: selected.label });
    expect(selectedPresetBtn).toHaveAttribute('aria-pressed', 'true');
  });

  it('tự động reset giá trị chọn (onChange(null)) khi người dùng gõ vào ô tìm kiếm', () => {
    const onChange = vi.fn();
    render(
      <ReferencePointPicker value={presetPlaces[0]!} onChange={onChange} disabled={false} />,
    );

    const searchInput = screen.getByRole('searchbox');
    fireEvent.change(searchInput, { target: { value: 'Bách Khoa' } });

    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('áp dụng debounce 300ms và hiển thị danh sách gợi ý khi tìm kiếm địa điểm', async () => {
    vi.useFakeTimers();
    const searchSpy = vi.spyOn(places, 'searchPlaces').mockResolvedValue([mockSuggestion]);
    const onChange = vi.fn();

    render(<ReferencePointPicker value={null} onChange={onChange} disabled={false} />);

    const searchInput = screen.getByRole('searchbox');

    // Gõ tìm kiếm
    fireEvent.change(searchInput, { target: { value: 'Bach Khoa' } });

    // Chưa đủ 300ms thì chưa gọi API
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(searchSpy).not.toHaveBeenCalled();

    // Đạt 300ms -> gọi API tìm kiếm
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(searchSpy).toHaveBeenCalledWith('Bach Khoa', expect.any(AbortSignal));

    // Hiển thị danh sách gợi ý
    const suggestionsList = screen.getByRole('list', { name: 'Place suggestions' });
    expect(suggestionsList).toBeInTheDocument();

    const suggestionBtn = within(suggestionsList).getByRole('button', {
      name: mockSuggestion.label,
    });
    fireEvent.click(suggestionBtn);

    expect(onChange).toHaveBeenCalledWith(mockSuggestion);
  });

  it('hiển thị thông báo lỗi khi có prop error', () => {
    const errorMessage = 'Please choose a reference point';
    render(
      <ReferencePointPicker
        value={null}
        onChange={vi.fn()}
        disabled={false}
        error={errorMessage}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(errorMessage);
    expect(screen.getByRole('searchbox')).toHaveAttribute('aria-invalid', 'true');
  });

  it('vô hiệu hóa các input và button khi disabled={true}', () => {
    render(<ReferencePointPicker value={null} onChange={vi.fn()} disabled={true} />);

    expect(screen.getByRole('group', { name: 'Reference Point' })).toBeDisabled();
    expect(screen.getByRole('searchbox')).toBeDisabled();
  });
});
