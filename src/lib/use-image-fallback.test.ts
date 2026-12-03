import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useImageFallback } from './use-image-fallback';

describe('useImageFallback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('starts in error state when no imageUrl is provided', () => {
    const { result } = renderHook(() => useImageFallback(null));
    expect(result.current.imageStatus).toBe('error');
    expect(result.current.showPlaceholder).toBe(true);
  });

  it('starts in loading state when imageUrl is provided', () => {
    const { result } = renderHook(() => useImageFallback('https://example.com/img.jpg'));
    expect(result.current.imageStatus).toBe('loading');
    expect(result.current.showPlaceholder).toBe(false);
  });

  it('transitions to loaded state on handleImageLoad', () => {
    const { result } = renderHook(() => useImageFallback('https://example.com/img.jpg'));
    act(() => {
      result.current.handleImageLoad();
    });
    expect(result.current.imageStatus).toBe('loaded');
    expect(result.current.showPlaceholder).toBe(false);
  });

  it('transitions to error state on handleImageError', () => {
    const { result } = renderHook(() => useImageFallback('https://example.com/img.jpg'));
    act(() => {
      result.current.handleImageError();
    });
    expect(result.current.imageStatus).toBe('error');
    expect(result.current.showPlaceholder).toBe(true);
  });

  it('transitions to timeout state after 3000ms if still loading', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useImageFallback('https://example.com/img.jpg'));

    expect(result.current.imageStatus).toBe('loading');

    act(() => {
      vi.advanceTimersByTime(2999);
    });
    expect(result.current.imageStatus).toBe('loading');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.imageStatus).toBe('timeout');
    expect(result.current.showPlaceholder).toBe(true);

    vi.useRealTimers();
  });
});
