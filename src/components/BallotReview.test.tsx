import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createVotingStore } from '../stores/voting';
import { votingEntry } from '../test/voting-fixtures';
import { BallotReview } from './BallotReview';

function setup(size = 12, allPass = false, disabled = false) {
  const entry = votingEntry(size);
  const store = createVotingStore();
  const scope = { roomCode: 'FIVE00', participantId: entry.me.participantId };
  store.getState().activate(scope);
  store.getState().recover(scope, entry);
  for (const [i, p] of entry.places.entries())
    store.getState().choose(p.placeId, allPass || i % 2 ? 'PASS' : 'LIKE');
  function Harness() {
    const state = store();
    return (
      <BallotReview
        entry={entry}
        choices={state.choices}
        superLikePlaceId={state.superLikePlaceId}
        disabled={disabled || state.phase !== 'REVIEW' || state.readOnly}
        onToggle={(id) => {
          const before = store.getState().choices;
          store.getState().toggle(id);
          return before !== store.getState().choices;
        }}
        onSuperLike={(id) => {
          const before = store.getState().superLikePlaceId;
          store.getState().superLike(id);
          return before !== store.getState().superLikePlaceId;
        }}
        onSubmit={() => store.getState().confirm()}
      />
    );
  }
  render(<Harness />);
  return store;
}
const toggle = (n: number) => screen.getByRole('button', { name: `Like Place ${n}` });
const star = (n: number) => screen.getByRole('button', { name: `Super Like Place ${n}` });
describe('T12 Review & Finalize', () => {
  it.each(['missing', 'extra', 'unsupported', 'invalid Super Like'] as const)(
    'disables Submit for %s without assuming a missing Pass',
    (kind) => {
      const store = setup(12, true);
      const choices = { ...store.getState().choices };
      if (kind === 'missing') delete choices['place-1'];
      if (kind === 'extra') choices['unknown'] = 'LIKE';
      if (kind === 'unsupported') Reflect.set(choices, 'place-1', 'UNKNOWN');
      act(() =>
        store.setState({
          choices,
          ...(kind === 'invalid Super Like' ? { superLikePlaceId: 'place-1' } : {}),
        }),
      );
      expect(screen.getByRole('button', { name: 'Submit Vote' })).toBeDisabled();
      expect(screen.getByRole('alert')).toHaveTextContent('missing or invalid');
      if (kind === 'missing') expect(store.getState().choices['place-1']).toBeUndefined();
    },
  );
  it.each([1, 12, 20])('lists each of %i places once in deck order within Liked/Passed', (size) => {
    setup(size);
    const rows = (name: string) =>
      within(screen.getByRole('list', { name }))
        .queryAllByRole('listitem')
        .map((e) => e.dataset.placeId);
    const all = votingEntry(size).places;
    expect(rows('Liked places')).toEqual(all.filter((_, i) => i % 2 === 0).map((p) => p.placeId));
    expect(rows('Passed places')).toEqual(all.filter((_, i) => i % 2 === 1).map((p) => p.placeId));
    expect(new Set([...rows('Liked places'), ...rows('Passed places')]).size).toBe(size);
  });
  it('keeps the visible text of every action inside its accessible name (WCAG 2.5.3)', () => {
    setup();
    const buttons = screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-label'));
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.getAttribute('aria-label')).toContain(button.textContent!.trim());
    }
  });
  it('moves a toggled row in deck order and restores focus to the same logical control', () => {
    setup();
    toggle(2).focus();
    fireEvent.click(toggle(2));
    expect(toggle(2)).toHaveAttribute('aria-pressed', 'true');
    expect(toggle(2)).toHaveFocus();
    expect(
      within(screen.getByRole('list', { name: 'Liked places' }))
        .getAllByRole('listitem')
        .slice(0, 3)
        .map((e) => e.dataset.placeId),
    ).toEqual(['place-1', 'place-2', 'place-3']);
    fireEvent.click(toggle(2));
    expect(toggle(2)).toHaveFocus();
    expect(toggle(2)).toHaveAttribute('aria-pressed', 'false');
  });
  it('assigns, transfers and clears exactly one optional Super Like without losing focus', () => {
    setup();
    fireEvent.click(star(1));
    expect(star(1)).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(star(3));
    expect(star(1)).toHaveAttribute('aria-pressed', 'false');
    expect(star(3)).toHaveAttribute('aria-pressed', 'true');
    expect(star(3)).toHaveFocus();
    fireEvent.click(star(3));
    expect(screen.getByText('Super Like: None')).toBeInTheDocument();
  });
  it('automatically clears a Super Like when its place is moved to Passed', () => {
    const store = setup();
    fireEvent.click(star(1));
    fireEvent.click(toggle(1));
    expect(store.getState().superLikePlaceId).toBeNull();
    expect(toggle(1)).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Super Like Place 1' })).not.toBeInTheDocument();
  });
  it('permits an all-Passed ballot with no Super Like and no manufactured Like', () => {
    const store = setup(12, true);
    expect(screen.getByRole('button', { name: 'Choose a Super Like' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Submit Vote' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Submit Vote' }));
    expect(store.getState().phase).toBe('CONFIRM');
    expect(new Set(Object.values(store.getState().choices))).toEqual(new Set(['PASS']));
  });
  it('disables every review action while syncing or locked', () => {
    const store = setup(12, false, true);
    fireEvent.click(toggle(2));
    fireEvent.click(star(1));
    fireEvent.click(screen.getByRole('button', { name: 'Submit Vote' }));
    expect(toggle(2)).toBeDisabled();
    expect(star(1)).toBeDisabled();
    expect(store.getState().choices['place-2']).toBe('PASS');
    expect(store.getState().superLikePlaceId).toBeNull();
    expect(store.getState().phase).toBe('REVIEW');
  });
});
