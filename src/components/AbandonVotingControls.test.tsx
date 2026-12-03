import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as contextApi from '../api/context';
import * as resultApi from '../api/result';
import { ApiError } from '../api/client';
import { stateFixture } from '../test/context-fixtures';
import { mockNativeDialog } from '../test/native-dialog';
import { AbandonVotingControls } from './AbandonVotingControls';
function setup(acceptedCount = 1) {
  const progress = { includedCount: 3, acceptedCount, pendingCount: 3 - acceptedCount };
  const voting = { roundId: 'r1', phase: 'VOTING', roomStateVersion: 4 } as const;
  vi.spyOn(resultApi, 'getRoundResult').mockResolvedValue(voting);
  const base = stateFixture();
  const context = vi.spyOn(contextApi, 'getContextState').mockResolvedValue({
    ...base,
    round: { ...base.round!, ...voting },
    me: { ...base.me, role: 'HOST' },
    epic4: {
      votingProgress: progress,
      hostActions: { canAbandon: acceptedCount <= 1, canForceFinish: acceptedCount >= 2 },
      resultPresentation: null,
      rematchRequest: null,
    },
  });
  const post = vi
    .spyOn(resultApi, 'abandonVoting')
    .mockResolvedValue({ ...voting, phase: 'CANCELLED', roomStateVersion: 5 });
  const props = {
    roomCode: 'FIVE00',
    token: 'token',
    roundId: 'r1',
    progress,
    canAbandon: acceptedCount <= 1,
    onRefresh: vi.fn(),
    onResult: vi.fn(),
    onTerminal: vi.fn(),
  };
  render(<AbandonVotingControls {...props} />);
  return { post, props, context };
}
mockNativeDialog();
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
describe('Abandon voting', () => {
  it.each([0, 1])('allows %i accepted ballots after explicit confirmation', async (accepted) => {
    const { post, props } = setup(accepted);
    fireEvent.click(screen.getByRole('button', { name: 'Abandon voting' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(screen.getByText('No winner will be chosen.')).toBeVisible();
    const confirm = screen.getByRole('dialog').querySelectorAll('button')[1]!;
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(props.onRefresh).toHaveBeenCalled());
  });
  it('hides the action at 2 accepted', () => {
    setup(2);
    expect(screen.queryByRole('button', { name: 'Abandon voting' })).not.toBeInTheDocument();
  });
  it.each(['Cancel', 'Escape'])('%s never posts', (action) => {
    const { post } = setup();
    const trigger = screen.getByRole('button', { name: 'Abandon voting' });
    trigger.focus();
    fireEvent.click(trigger);
    if (action === 'Cancel') fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    else
      fireEvent(
        screen.getByRole('dialog'),
        new Event('cancel', { bubbles: false, cancelable: true }),
      );
    expect(post).not.toHaveBeenCalled();
    expect(trigger).toHaveFocus();
  });
  it('refreshes controls when the second ballot wins the race', async () => {
    const { post, props } = setup();
    post.mockRejectedValue(new ApiError('ABANDON_NOT_ALLOWED', 'changed', 409));
    fireEvent.click(screen.getByRole('button', { name: 'Abandon voting' }));
    fireEvent.click(screen.getByRole('dialog').querySelectorAll('button')[1]!);
    await waitFor(() => expect(props.onRefresh).toHaveBeenCalled());
    expect(screen.getByRole('alert')).toHaveTextContent('no longer be abandoned');
  });
  it('does not post after Host transfer', async () => {
    const { post, context, props } = setup();
    const old = await contextApi.getContextState('FIVE00', 'token');
    context.mockResolvedValue({ ...old, me: { ...old.me, role: 'GUEST' } });
    fireEvent.click(screen.getByRole('button', { name: 'Abandon voting' }));
    fireEvent.click(screen.getByRole('dialog').querySelectorAll('button')[1]!);
    await waitFor(() => expect(props.onRefresh).toHaveBeenCalled());
    expect(post).not.toHaveBeenCalled();
  });
  it('checks cancellation after a lost response without another POST', async () => {
    vi.useFakeTimers();
    const { post, props } = setup();
    post.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: 'Abandon voting' }));
    fireEvent.click(screen.getByRole('dialog').querySelectorAll('button')[1]!);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    vi.mocked(resultApi.getRoundResult).mockResolvedValue({
      roundId: 'r1',
      phase: 'CANCELLED',
      roomStateVersion: 5,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check Status' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(props.onRefresh).toHaveBeenCalled();
  });
});
