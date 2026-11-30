import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deckFixture } from '../test/context-fixtures';
import { TieRoulette, rouletteRotation } from './TieRoulette';

const candidates = Array.from({ length: 20 }, (_, i) => ({
  ...deckFixture().places[0]!,
  placeId: `p${i}`,
  name: `Candidate ${i}`,
}));
function props(count = 3) {
  return {
    roomCode: 'ABC123',
    resultId: 'result',
    tiedTopPlaceIds: candidates.slice(0, count).map((p) => p.placeId),
    candidates: candidates.slice(0, count),
    winnerPlaceId: 'p1',
    onReveal: vi.fn(),
  };
}
let change: (() => void) | undefined;
let reduced = false;
beforeEach(() => {
  sessionStorage.clear();
  reduced = false;
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return reduced;
    },
    addEventListener: (_: string, fn: () => void) => {
      change = fn;
    },
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe('persisted tie roulette', () => {
  it.each([2, 3, 20])('centers every possible winner for %i equal sectors', (count) => {
    for (let index = 0; index < count; index++) {
      const angle = rouletteRotation(count, index);
      expect(angle).toBeGreaterThanOrEqual(1800);
      expect((angle + ((index + 0.5) * 360) / count) % 360).toBeCloseTo(0);
    }
  });
  it('hides winner presentation until Skip, revealing once even after fallback', () => {
    vi.useFakeTimers();
    const input = props();
    render(<TieRoulette {...input} />);
    expect(screen.queryByRole('heading', { name: 'Candidate 1' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Winning venue:/)).not.toBeInTheDocument();
    const wheelContainer = document.querySelector('section[aria-label="Tie roulette"] > div');
    expect(wheelContainer).toHaveClass('pointer-events-none');
    expect(screen.getByRole('list')).toHaveClass('wrap-anywhere');
    const skipButton = screen.getByRole('button', { name: 'Skip animation' });
    expect(skipButton).toHaveClass('focus-visible:outline-2');
    skipButton.focus();
    fireEvent.click(skipButton);
    act(() => vi.advanceTimersByTime(4000));
    const announcement = screen.getByText('Winning venue: Candidate 1');
    expect(announcement).toBeVisible();
    expect(announcement).toHaveClass('wrap-anywhere');
    expect(announcement).toHaveFocus();
    expect(input.onReveal).toHaveBeenCalledTimes(1);
  });
  it('does not replay on remount', () => {
    const input = props();
    const first = render(<TieRoulette {...input} />);
    first.unmount();
    render(<TieRoulette {...input} />);
    expect(screen.queryByRole('button', { name: 'Skip animation' })).not.toBeInTheDocument();
    expect(screen.getByText('Winning venue: Candidate 1')).toBeVisible();
  });
  it('reveals on a reduced motion change', () => {
    render(<TieRoulette {...props()} />);
    act(() => {
      reduced = true;
      change?.();
    });
    expect(screen.getByText('Winning venue: Candidate 1')).toBeVisible();
  });
  it('reveals immediately when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw Error('blocked');
    });
    render(<TieRoulette {...props()} />);
    expect(screen.getByText('Winning venue: Candidate 1')).toBeVisible();
  });
  it.each(['missing', 'duplicate', 'winner'])('fails closed for %s input', (kind) => {
    const input = props();
    if (kind === 'missing') input.candidates = [];
    if (kind === 'duplicate') input.tiedTopPlaceIds = ['p1', 'p1'];
    if (kind === 'winner') input.winnerPlaceId = 'elsewhere';
    render(<TieRoulette {...input} />);
    expect(screen.getByRole('alert')).toBeVisible();
    expect(input.onReveal).not.toHaveBeenCalled();
  });
});
