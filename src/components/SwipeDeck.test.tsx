import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { votingEntry } from '../test/voting-fixtures';
import { SWIPE_THRESHOLD_PX, SwipeDeck, type SwipeDeckProps } from './SwipeDeck';

const places = votingEntry(3).places;

function setup(over: Partial<SwipeDeckProps> = {}) {
  const onChoose = vi.fn();
  const onUndo = vi.fn();
  render(
    <SwipeDeck
      place={places[0]!}
      index={0}
      total={3}
      nextPlace={places[1]}
      canUndo={false}
      onChoose={onChoose}
      onUndo={onUndo}
      {...over}
    />,
  );
  return { onChoose, onUndo };
}

const surface = () => screen.getByTestId('swipe-surface');
function drag(dx: number, pointerId = 1) {
  fireEvent.pointerDown(surface(), { pointerId, clientX: 200 });
  fireEvent.pointerMove(surface(), { pointerId, clientX: 200 + dx });
  fireEvent.pointerUp(surface(), { pointerId, clientX: 200 + dx });
}

describe('SwipeDeck (T09)', () => {
  it('shows the card with progress and the three controls', () => {
    setup();
    expect(screen.getByText('Card 1 of 3: Place 1')).toBeInTheDocument();
    expect(screen.getByTestId('swipe-like')).toBeEnabled();
    expect(screen.getByTestId('swipe-pass')).toBeEnabled();
    expect(screen.getByTestId('swipe-undo')).toBeDisabled();
  });

  it('Like and Pass buttons choose once each (NFR-01)', () => {
    const { onChoose } = setup();
    fireEvent.click(screen.getByTestId('swipe-like'));
    fireEvent.click(screen.getByTestId('swipe-pass'));
    expect(onChoose.mock.calls).toEqual([['LIKE'], ['PASS']]);
  });

  it('Undo is enabled only when a single-step undo exists', () => {
    const { onUndo } = setup({ canUndo: true });
    fireEvent.click(screen.getByTestId('swipe-undo'));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('Right arrow likes and Left arrow passes; other keys and modified keys do nothing', () => {
    const { onChoose } = setup();
    const group = screen.getByTestId('swipe-deck');
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    fireEvent.keyDown(group, { key: 'ArrowUp' });
    fireEvent.keyDown(group, { key: 'ArrowRight', ctrlKey: true });
    expect(onChoose.mock.calls).toEqual([['LIKE'], ['PASS']]);
  });

  it('a swipe past the threshold chooses by direction', () => {
    const { onChoose } = setup();
    drag(SWIPE_THRESHOLD_PX + 20);
    drag(-(SWIPE_THRESHOLD_PX + 20));
    expect(onChoose.mock.calls).toEqual([['LIKE'], ['PASS']]);
  });

  it('a short drag or a cancelled pointer chooses nothing', () => {
    const { onChoose } = setup();
    drag(SWIPE_THRESHOLD_PX - 10);
    fireEvent.pointerDown(surface(), { pointerId: 2, clientX: 200 });
    fireEvent.pointerMove(surface(), { pointerId: 2, clientX: 400 });
    fireEvent.pointerCancel(surface(), { pointerId: 2 });
    fireEvent.pointerUp(surface(), { pointerId: 2, clientX: 400 });
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('shows a Like/Pass hint while dragging past the threshold and clears it after', () => {
    setup();
    fireEvent.pointerDown(surface(), { pointerId: 1, clientX: 200 });
    fireEvent.pointerMove(surface(), { pointerId: 1, clientX: 200 + SWIPE_THRESHOLD_PX + 5 });
    expect(surface()).toHaveAttribute('data-hint', 'LIKE');
    fireEvent.pointerUp(surface(), { pointerId: 1, clientX: 200 });
    expect(surface()).not.toHaveAttribute('data-hint');
  });

  it('ignores a second pointer while one gesture is in flight (double swipe, VE-05)', () => {
    const { onChoose } = setup();
    fireEvent.pointerDown(surface(), { pointerId: 1, clientX: 200 });
    fireEvent.pointerDown(surface(), { pointerId: 2, clientX: 200 });
    fireEvent.pointerUp(surface(), { pointerId: 2, clientX: 400 });
    expect(onChoose).not.toHaveBeenCalled();
    fireEvent.pointerUp(surface(), { pointerId: 1, clientX: 300 });
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith('LIKE');
  });

  it('while syncing, controls stay visible but every input is disabled', () => {
    const { onChoose, onUndo } = setup({ disabled: true, canUndo: true });
    expect(screen.getByTestId('swipe-like')).toBeDisabled();
    expect(screen.getByTestId('swipe-pass')).toBeDisabled();
    expect(screen.getByTestId('swipe-undo')).toBeDisabled();
    fireEvent.keyDown(screen.getByTestId('swipe-deck'), { key: 'ArrowRight' });
    drag(SWIPE_THRESHOLD_PX + 20);
    expect(onChoose).not.toHaveBeenCalled();
    expect(onUndo).not.toHaveBeenCalled();
  });

  it('does not treat a tap on View Details as a swipe and locks input while details are open', () => {
    const { onChoose } = setup();
    fireEvent.click(screen.getByRole('button', { name: /view details/i }));
    expect(screen.getByTestId('swipe-like')).toBeDisabled();
    fireEvent.keyDown(screen.getByTestId('swipe-deck'), { key: 'ArrowRight' });
    expect(onChoose).not.toHaveBeenCalled();
  });
});
