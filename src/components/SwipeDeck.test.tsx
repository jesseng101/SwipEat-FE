import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { votingEntry } from '../test/voting-fixtures';
import { SWIPE_THRESHOLD_PX, SwipeDeck, type SwipeDeckProps } from './SwipeDeck';

const places = votingEntry(3).places;

function setup(over: Partial<SwipeDeckProps> = {}) {
  const onChoose = vi.fn();
  const onUndo = vi.fn();
  const view = render(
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
  return {
    onChoose,
    onUndo,
    rerender: (next: Partial<SwipeDeckProps>) =>
      view.rerender(
        <SwipeDeck
          place={places[0]!}
          index={0}
          total={3}
          canUndo={false}
          onChoose={onChoose}
          onUndo={onUndo}
          {...over}
          {...next}
        />,
      ),
  };
}

const surface = () => screen.getByTestId('swipe-surface');
function drag(dx: number, pointerId = 1) {
  fireEvent.pointerDown(surface(), { pointerId, clientX: 200 });
  fireEvent.pointerMove(surface(), { pointerId, clientX: 200 + dx });
  fireEvent.pointerUp(surface(), { pointerId, clientX: 200 + dx });
}

describe('SwipeDeck (T09)', () => {
  // A controlled clock: `later()` is a person who waits before the next gesture.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const later = (ms = 400) => vi.setSystemTime(Date.now() + ms);
  it('shows the card with progress and the three controls', () => {
    setup();
    expect(screen.getByText('Card 1 of 3: Place 1')).toBeInTheDocument();
    expect(screen.getByTestId('swipe-like')).toBeEnabled();
    expect(screen.getByTestId('swipe-pass')).toBeEnabled();
    expect(screen.getByTestId('swipe-undo')).toBeDisabled();
  });

  it('consumes a card only once across overlapping Like/Pass clicks', () => {
    const { onChoose } = setup();
    fireEvent.click(screen.getByTestId('swipe-like'));
    fireEvent.click(screen.getByTestId('swipe-pass'));
    expect(onChoose.mock.calls).toEqual([['LIKE']]);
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
    expect(onChoose.mock.calls).toEqual([['LIKE']]);
  });

  it.each([
    ['LIKE', 1],
    ['PASS', -1],
  ] as const)('a swipe past the threshold chooses %s', (decision, direction) => {
    const { onChoose } = setup();
    drag(direction * (SWIPE_THRESHOLD_PX + 20));
    expect(onChoose.mock.calls).toEqual([[decision]]);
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
  it('preserves keyboard focus between cards, ignores held keys and a repeated click on the same card', () => {
    const { onChoose, rerender } = setup();
    const like = screen.getByTestId('swipe-like');
    like.focus();
    fireEvent.click(like, { detail: 1 });
    // A second click on the same card (double click) is consumed once.
    fireEvent.click(like, { detail: 2 });
    expect(onChoose).toHaveBeenCalledTimes(1);
    rerender({ place: places[1]!, index: 1, canUndo: true });
    expect(screen.getByTestId('swipe-like')).toHaveFocus();
    fireEvent.keyDown(like, { key: 'ArrowRight', repeat: true });
    expect(onChoose).toHaveBeenCalledTimes(1);
    later();
    fireEvent.keyDown(like, { key: 'ArrowLeft' });
    expect(onChoose.mock.calls).toEqual([['LIKE'], ['PASS']]);
  });
  it('one double click records one decision: the second click lands on the next card within 300 ms (AC-03.4, VE-05)', () => {
    const { onChoose, rerender } = setup();
    const like = screen.getByTestId('swipe-like');
    fireEvent.click(like, { detail: 1 });
    rerender({ place: places[1]!, index: 1, canUndo: true });
    later(120);
    fireEvent.click(like, { detail: 2 });
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith('LIKE');
  });
  it('blocks Pass, keys and Undo too during the 300 ms after an accepted choice', () => {
    const { onChoose, onUndo, rerender } = setup();
    fireEvent.click(screen.getByTestId('swipe-like'));
    rerender({ place: places[1]!, index: 1, canUndo: true });
    later(299);
    fireEvent.click(screen.getByTestId('swipe-pass'));
    fireEvent.keyDown(screen.getByTestId('swipe-like'), { key: 'ArrowLeft' });
    fireEvent.click(screen.getByTestId('swipe-undo'));
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onUndo).not.toHaveBeenCalled();
  });
  it('accepts the next card once 300 ms have passed', () => {
    const { onChoose, rerender } = setup();
    const like = screen.getByTestId('swipe-like');
    fireEvent.click(like, { detail: 1 });
    rerender({ place: places[1]!, index: 1, canUndo: true });
    later(300);
    fireEvent.click(like, { detail: 1 });
    rerender({ place: places[2]!, index: 2, canUndo: true });
    later(300);
    fireEvent.click(like, { detail: 1 });
    expect(onChoose).toHaveBeenCalledTimes(3);
  });
  it('a refused choice does not start the cooldown', () => {
    const { onChoose } = setup();
    onChoose.mockReturnValueOnce(false);
    const like = screen.getByTestId('swipe-like');
    fireEvent.click(like);
    fireEvent.click(like);
    expect(onChoose).toHaveBeenCalledTimes(2);
  });
  it('does not turn a vertical drag or right mouse button into a vote', () => {
    const { onChoose } = setup();
    fireEvent.pointerDown(surface(), { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(surface(), { pointerId: 1, clientX: 200, clientY: 350 });
    fireEvent.pointerDown(surface(), { pointerId: 2, clientX: 100, button: 2 });
    fireEvent.pointerUp(surface(), { pointerId: 2, clientX: 300 });
    expect(onChoose).not.toHaveBeenCalled();
  });
  it('does not apply a previous-card pointer release to the next card', () => {
    const { onChoose, rerender } = setup();
    fireEvent.pointerDown(surface(), { pointerId: 1, clientX: 100 });
    fireEvent.click(screen.getByTestId('swipe-like'));
    rerender({ place: places[1]!, index: 1 });
    fireEvent.pointerUp(surface(), { pointerId: 1, clientX: 300 });
    expect(onChoose).toHaveBeenCalledTimes(1);
  });
  it('does not fire a vote from arrow keys on View Details or the open dialog', () => {
    const { onChoose } = setup();
    const details = screen.getByRole('button', { name: /View Details/i });
    fireEvent.keyDown(details, { key: 'ArrowRight' });
    expect(onChoose).not.toHaveBeenCalled();
  });
});
