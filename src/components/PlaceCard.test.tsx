import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { PlaceCard, type PlaceCardData } from './PlaceCard';
import { PlaceDetailsDialog } from './PlaceDetailsDialog';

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

const samplePlace: PlaceCardData = {
  placeId: 'place-01',
  rank: 1,
  name: 'Pho 24 Saigon',
  photoUrl: 'https://example.com/photos/pho24.jpg',
  menuPreview: 'Pho Bo, Pho Ga, Cha Gio, Goi Cuon',
  address: '123 Nguyen Hue, Ben Nghe, District 1, HCMC',
  priceLevel: 'BUDGET',
  rating: 4.6,
  distanceKm: 1.2,
  menuUrl: 'https://example.com/menu/pho24',
  cuisineTags: ['VIETNAMESE'],
  dietarySupportTags: ['HALAL', 'GLUTEN_FREE'],
  allergenAccommodationTags: ['PEANUTS', 'SOY'],
};

const secondPlace: PlaceCardData = {
  placeId: 'place-02',
  rank: 2,
  name: 'Pizza 4P’s',
  photoUrl: 'https://example.com/photos/pizza4ps.jpg',
  menuPreview: 'Burrata Pizza, Crab Pasta',
  address: '8/15 Le Thanh Ton, District 1, HCMC',
  priceLevel: 'PREMIUM',
  rating: 4.9,
  distanceKm: 2.5,
};

describe('PlaceCard component', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('Snapshot fields & Progress', () => {
    it('renders all complete snapshot fields properly with polite live region announcement', () => {
      const { container } = render(
        <PlaceCard place={samplePlace} currentIndex={0} totalCards={10} />,
      );

      // Name & Address
      expect(screen.getByTestId('place-name')).toHaveTextContent('Pho 24 Saigon');
      expect(screen.getByTestId('place-address')).toHaveTextContent(
        '123 Nguyen Hue, Ben Nghe, District 1, HCMC',
      );

      // Menu Preview
      expect(screen.getByTestId('place-menu-preview')).toHaveTextContent(
        'Pho Bo, Pho Ga, Cha Gio, Goi Cuon',
      );

      // Estimated Distance
      expect(screen.getByTestId('place-distance')).toHaveTextContent('Estimated distance:');
      expect(screen.getByTestId('place-distance')).toHaveTextContent('1.2 km');

      // Price & Rating
      expect(screen.getByTestId('place-price')).toHaveTextContent('Budget ($)');
      expect(screen.getByTestId('place-rating')).toHaveTextContent('4.6 ★');

      // Progress: visible badge has NO duplicate role="status" or aria-label (FR-38, NFR-11)
      const progress = screen.getByTestId('place-progress');
      expect(progress).toHaveTextContent('Card 1 of 10');
      expect(progress).not.toHaveAttribute('role');
      expect(progress).not.toHaveAttribute('aria-label');

      // Single polite live region announcement when card advances
      const liveRegions = container.querySelectorAll('[aria-live="polite"]');
      expect(liveRegions).toHaveLength(1);
      expect(liveRegions[0]).toHaveTextContent('Card 1 of 10: Pho 24 Saigon');
    });
  });

  describe('Missing price / rating (never invented)', () => {
    it('renders "Not available" when priceLevel and rating are null', () => {
      const missingFieldsPlace: PlaceCardData = {
        ...samplePlace,
        priceLevel: null,
        rating: null,
      };

      render(<PlaceCard place={missingFieldsPlace} currentIndex={2} totalCards={5} />);

      expect(screen.getByTestId('place-price')).toHaveTextContent('Not available');
      expect(screen.getByTestId('place-rating')).toHaveTextContent('Not available');
    });

    it('renders "Not available" when priceLevel and rating are undefined', () => {
      const undefinedFieldsPlace: PlaceCardData = {
        placeId: 'place-missing',
        rank: 1,
        name: 'Mystery Diner',
        address: 'Unknown St',
        photoUrl: '',
        menuPreview: '',
        priceLevel: null,
        rating: null,
        distanceKm: 0,
      };

      render(<PlaceCard place={undefinedFieldsPlace} currentIndex={0} totalCards={1} />);

      expect(screen.getByTestId('place-price')).toHaveTextContent('Not available');
      expect(screen.getByTestId('place-rating')).toHaveTextContent('Not available');
      expect(screen.getByTestId('place-menu-preview')).toHaveTextContent('Not available');
    });
  });

  describe('Image loading, error & 3-second fallback (AC-02.4, BR-29, FR-37, VE-21)', () => {
    it('shows neutral placeholder immediately when photoUrl is missing', () => {
      const noPhotoPlace: PlaceCardData = {
        ...samplePlace,
        photoUrl: '',
      };

      render(<PlaceCard place={noPhotoPlace} currentIndex={0} totalCards={5} />);

      const placeholder = screen.getByTestId('place-image-placeholder');
      expect(placeholder).toBeInTheDocument();
      expect(placeholder).toHaveAttribute('role', 'img');
      expect(placeholder).toHaveAttribute(
        'aria-label',
        `Photo not available for ${noPhotoPlace.name}`,
      );

      // Inner icon is decorative
      const icon = placeholder.querySelector('img');
      expect(icon).toHaveAttribute('alt', '');
      expect(icon).toHaveAttribute('aria-hidden', 'true');

      // Controls stay usable
      const viewDetailsBtn = screen.getByTestId('view-details-button');
      expect(viewDetailsBtn).toBeEnabled();
    });

    it('shows neutral placeholder with accessible label when image fails to load (onError)', () => {
      render(<PlaceCard place={samplePlace} currentIndex={0} totalCards={5} />);

      const img = screen.getByTestId('place-image');
      expect(img).toBeInTheDocument();

      // Simulate image load error
      fireEvent.error(img);

      // Neutral placeholder is shown with single accessible label on container
      const placeholder = screen.getByTestId('place-image-placeholder');
      expect(placeholder).toBeInTheDocument();
      expect(placeholder).toHaveAttribute('role', 'img');
      expect(placeholder).toHaveAttribute(
        'aria-label',
        `Photo not available for ${samplePlace.name}`,
      );

      // Inner icon is decorative
      const icon = placeholder.querySelector('img');
      expect(icon).toHaveAttribute('alt', '');
      expect(icon).toHaveAttribute('aria-hidden', 'true');

      // Controls stay usable
      const viewDetailsBtn = screen.getByTestId('view-details-button');
      expect(viewDetailsBtn).toBeEnabled();
    });

    it('shows neutral placeholder after 3-second timeout if image is still loading', () => {
      vi.useFakeTimers();

      render(<PlaceCard place={samplePlace} currentIndex={0} totalCards={5} />);

      // Initially, the image element is rendered with loading state
      expect(screen.getByTestId('place-image')).toBeInTheDocument();
      expect(screen.queryByTestId('place-image-placeholder')).not.toBeInTheDocument();

      // Advance by 2.9 seconds: still no placeholder
      act(() => {
        vi.advanceTimersByTime(2900);
      });
      expect(screen.queryByTestId('place-image-placeholder')).not.toBeInTheDocument();

      // Advance past 3 seconds (> 3 s fallback)
      act(() => {
        vi.advanceTimersByTime(200);
      });

      // Now the neutral placeholder with accessible label is rendered
      const placeholder = screen.getByTestId('place-image-placeholder');
      expect(placeholder).toBeInTheDocument();
      expect(placeholder).toHaveAttribute('role', 'img');
      expect(placeholder).toHaveAttribute(
        'aria-label',
        `Photo not available for ${samplePlace.name}`,
      );

      // Controls stay usable
      const viewDetailsBtn = screen.getByTestId('view-details-button');
      expect(viewDetailsBtn).toBeEnabled();

      vi.useRealTimers();
    });

    it('does not show placeholder if image loads before 3 seconds', () => {
      vi.useFakeTimers();

      render(<PlaceCard place={samplePlace} currentIndex={0} totalCards={5} />);

      const img = screen.getByTestId('place-image');

      // Simulate successful image load at 1 second
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      fireEvent.load(img);

      // Advance past 3 seconds
      act(() => {
        vi.advanceTimersByTime(3000);
      });

      // Image remains loaded, no placeholder
      expect(screen.getByTestId('place-image')).toBeInTheDocument();
      expect(screen.queryByTestId('place-image-placeholder')).not.toBeInTheDocument();

      vi.useRealTimers();
    });
  });

  describe('Preloading next card (AC-02.4)', () => {
    it('preloads the next card image when nextPlace is provided', () => {
      const createdImages: { src: string }[] = [];
      const originalImage = window.Image;

      // Mock Image constructor to verify preload
      window.Image = class MockImage {
        _src = '';
        set src(value: string) {
          this._src = value;
          createdImages.push({ src: value });
        }
        get src() {
          return this._src;
        }
      } as unknown as typeof Image;

      render(
        <PlaceCard place={samplePlace} currentIndex={0} totalCards={2} nextPlace={secondPlace} />,
      );

      expect(createdImages.some((img) => img.src === secondPlace.photoUrl)).toBe(true);

      window.Image = originalImage;
    });

    it('does not attempt preload when on the last card', () => {
      const createdImages: { src: string }[] = [];
      const originalImage = window.Image;

      window.Image = class MockImage {
        _src = '';
        set src(value: string) {
          this._src = value;
          createdImages.push({ src: value });
        }
        get src() {
          return this._src;
        }
      } as unknown as typeof Image;

      render(<PlaceCard place={samplePlace} currentIndex={0} totalCards={1} nextPlace={null} />);

      expect(createdImages.length).toBe(0);

      window.Image = originalImage;
    });
  });

  describe('View Details sheet/modal (AC-02.3, BR-29, FR-37, VE-21)', () => {
    it('opens details modal with snapshot fields on button click and supports image fallback', () => {
      render(<PlaceCard place={samplePlace} currentIndex={0} totalCards={5} />);

      expect(screen.queryByTestId('place-details-modal')).not.toBeInTheDocument();

      const viewDetailsBtn = screen.getByTestId('view-details-button');
      fireEvent.click(viewDetailsBtn);

      // Modal is open
      const modal = screen.getByTestId('place-details-modal');
      expect(modal).toBeInTheDocument();

      // Check detailed fields in modal
      expect(screen.getByTestId('modal-place-name')).toHaveTextContent('Pho 24 Saigon');
      expect(screen.getByTestId('modal-place-distance')).toHaveTextContent('1.2 km');
      expect(screen.getByTestId('modal-place-price')).toHaveTextContent('Budget ($)');
      expect(screen.getByTestId('modal-place-rating')).toHaveTextContent('4.6 ★');
      expect(screen.getByTestId('modal-place-menu-preview')).toHaveTextContent(
        'Pho Bo, Pho Ga, Cha Gio, Goi Cuon',
      );
      expect(screen.getByTestId('place-menu-url')).toHaveAttribute(
        'href',
        'https://example.com/menu/pho24',
      );

      // Details dialog image fallback on error (BR-29, FR-37, VE-21)
      const modalImg = screen.getByTestId('modal-place-image');
      fireEvent.error(modalImg);

      const placeholder = screen.getByTestId('modal-image-placeholder');
      expect(placeholder).toBeInTheDocument();
      expect(placeholder).toHaveAttribute('role', 'img');
      expect(placeholder).toHaveAttribute(
        'aria-label',
        `Photo not available for ${samplePlace.name}`,
      );

      // Inner icon is decorative
      const icon = placeholder.querySelector('img');
      expect(icon).toHaveAttribute('alt', '');
      expect(icon).toHaveAttribute('aria-hidden', 'true');
    });

    it('closing details modal returns focus to trigger without altering card or order (AC-02.3)', () => {
      const onViewDetailsChange = vi.fn();

      render(
        <PlaceCard
          place={samplePlace}
          currentIndex={0}
          totalCards={2}
          nextPlace={secondPlace}
          onViewDetailsChange={onViewDetailsChange}
        />,
      );

      const trigger = screen.getByTestId('view-details-button');
      trigger.focus();
      expect(trigger).toHaveFocus();

      // Open View Details
      fireEvent.click(trigger);
      expect(onViewDetailsChange).toHaveBeenCalledWith(true);
      expect(screen.getByTestId('place-details-modal')).toBeInTheDocument();

      // Close modal via close button
      const closeBtn = screen.getByTestId('close-details-button');
      fireEvent.click(closeBtn);
      expect(onViewDetailsChange).toHaveBeenCalledWith(false);

      // Modal is closed
      expect(screen.queryByTestId('place-details-modal')).not.toBeInTheDocument();

      // Card remains the exact same card (index 0, samplePlace)
      expect(screen.getByTestId('place-name')).toHaveTextContent('Pho 24 Saigon');
      expect(screen.getByTestId('place-progress')).toHaveTextContent('Card 1 of 2');

      // Focus returns to trigger button
      expect(trigger).toHaveFocus();
    });

    it('can be closed via native dialog cancel (Escape) and returns focus to trigger', () => {
      render(<PlaceCard place={samplePlace} currentIndex={0} totalCards={1} />);

      const trigger = screen.getByTestId('view-details-button');
      fireEvent.click(trigger);

      const modal = screen.getByTestId('place-details-modal');
      expect(modal).toBeInTheDocument();

      // Native dialog cancel event (triggered by Escape on native modal dialogs)
      fireEvent(modal, new Event('cancel', { bubbles: false, cancelable: true }));

      // Modal is closed
      expect(screen.queryByTestId('place-details-modal')).not.toBeInTheDocument();

      // Focus returns to trigger
      expect(trigger).toHaveFocus();
    });

    it('can be closed by clicking the backdrop and returns focus to trigger', () => {
      render(<PlaceCard place={samplePlace} currentIndex={0} totalCards={1} />);

      const trigger = screen.getByTestId('view-details-button');
      fireEvent.click(trigger);

      const modal = screen.getByTestId('place-details-modal');
      expect(modal).toBeInTheDocument();

      // Click on dialog backdrop
      fireEvent.click(modal);

      expect(screen.queryByTestId('place-details-modal')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('does not close when clicking dialog padding or content, but closes when clicking actual backdrop', () => {
      render(<PlaceCard place={samplePlace} currentIndex={0} totalCards={1} />);

      const trigger = screen.getByTestId('view-details-button');
      fireEvent.click(trigger);

      const modal = screen.getByTestId('place-details-modal');
      const content = screen.getByTestId('place-details-content');
      expect(modal).toBeInTheDocument();

      // Mock bounding rect for the modal dialog: (100, 100) to (500, 600)
      vi.spyOn(modal, 'getBoundingClientRect').mockReturnValue({
        left: 100,
        top: 100,
        right: 500,
        bottom: 600,
        width: 400,
        height: 500,
        x: 100,
        y: 100,
        toJSON: () => {},
      });

      // 1. Click on the content container / padding area: must not close
      fireEvent.click(content);
      expect(screen.getByTestId('place-details-modal')).toBeInTheDocument();

      // 2. Click on dialog element at coordinates inside dialog bounds (padding): must not close
      fireEvent.click(modal, { clientX: 120, clientY: 120 });
      expect(screen.getByTestId('place-details-modal')).toBeInTheDocument();

      // 3. Click on dialog element at coordinates outside dialog bounds (true backdrop): closes
      fireEvent.click(modal, { clientX: 50, clientY: 50 });
      expect(screen.queryByTestId('place-details-modal')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    // Acceptance criterion 1 regression test:
    // "render card -> image load -> wait >3s -> open dialog"
    it('shows real image and not placeholder when opened more than 3 seconds after image loaded', () => {
      vi.useFakeTimers();

      render(<PlaceCard place={samplePlace} currentIndex={0} totalCards={5} />);

      // 1. Card renders with image loading
      const cardImg = screen.getByTestId('place-image');
      expect(cardImg).toBeInTheDocument();

      // 2. Card image loads successfully
      fireEvent.load(cardImg);

      // 3. Wait > 3 seconds (e.g. 5 seconds)
      act(() => {
        vi.advanceTimersByTime(5000);
      });

      // Card image is still loaded and not placeholder
      expect(screen.getByTestId('place-image')).toBeInTheDocument();
      expect(screen.queryByTestId('place-image-placeholder')).not.toBeInTheDocument();

      // 4. Open View Details modal
      const viewDetailsBtn = screen.getByTestId('view-details-button');
      fireEvent.click(viewDetailsBtn);

      // 5. Modal is open and shows real image, NOT a timeout placeholder
      expect(screen.getByTestId('place-details-modal')).toBeInTheDocument();
      expect(screen.getByTestId('modal-place-image')).toBeInTheDocument();
      expect(screen.queryByTestId('modal-image-placeholder')).not.toBeInTheDocument();

      vi.useRealTimers();
    });

    it('does not run image fallback timer while dialog is closed', () => {
      vi.useFakeTimers();

      render(<PlaceDetailsDialog place={samplePlace} isOpen={false} onClose={() => {}} />);

      // Modal is not in the document
      expect(screen.queryByTestId('place-details-modal')).not.toBeInTheDocument();

      // Advance time by 5 seconds
      act(() => {
        vi.advanceTimersByTime(5000);
      });

      // Modal remains unmounted and no timers caused background updates
      expect(screen.queryByTestId('place-details-modal')).not.toBeInTheDocument();

      vi.useRealTimers();
    });
  });
});
