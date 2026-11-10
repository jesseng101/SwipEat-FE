import { useEffect, useState } from 'react';

export type ImageStatus = 'loading' | 'loaded' | 'error' | 'timeout';

/**
 * Shared image loading state hook with 3-second fallback timer and error handling (AC-02.4).
 * Reused between PlaceCard and PlaceDetailsDialog (BR-29, FR-37, VE-21).
 */
export function useImageFallback(imageUrl?: string | null, timeoutMs = 3000) {
  const [urlState, setUrlState] = useState<{
    url: string | null | undefined;
    status: ImageStatus;
  }>(() => ({
    url: imageUrl,
    status: imageUrl ? 'loading' : 'error',
  }));

  const imageStatus: ImageStatus = !imageUrl
    ? 'error'
    : urlState.url === imageUrl
      ? urlState.status
      : 'loading';

  useEffect(() => {
    if (!imageUrl) return;

    const timer = setTimeout(() => {
      setUrlState((prev) =>
        prev.url === imageUrl && prev.status === 'loading'
          ? { url: imageUrl, status: 'timeout' }
          : prev,
      );
    }, timeoutMs);

    return () => {
      clearTimeout(timer);
    };
  }, [imageUrl, timeoutMs]);

  const handleImageLoad = () => {
    setUrlState({ url: imageUrl, status: 'loaded' });
  };

  const handleImageError = () => {
    setUrlState({ url: imageUrl, status: 'error' });
  };

  const showPlaceholder = imageStatus === 'error' || imageStatus === 'timeout' || !imageUrl;

  return {
    imageStatus,
    showPlaceholder,
    handleImageLoad,
    handleImageError,
  };
}
