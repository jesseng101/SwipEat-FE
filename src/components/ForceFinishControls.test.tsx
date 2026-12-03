import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import * as contextApi from '../api/context';
import * as resultApi from '../api/result';
import { mockNativeDialog } from '../test/native-dialog';
import { stateFixture } from '../test/context-fixtures';
import { ForceFinishControls } from './ForceFinishControls';

const progress = { includedCount: 3, acceptedCount: 2, pendingCount: 1 };
const voting = { roundId: 'round-1', phase: 'VOTING', roomStateVersion: 4 } as const;
const result = {
  ...voting,
  phase: 'NO_POSITIVE',
  roomStateVersion: 5,
  resultId: 'result-1',
  deckId: 'deck-1',
  trigger: 'HOST_FORCE_FINISH',
  method: 'NONE',
  includedVoterCount: 3,
  acceptedVoterCount: 2,
  winnerPlaceId: null,
  winnerPlaceSnapshotRef: null,
  tiedTopPlaceIds: [],
} satisfies Awaited<ReturnType<typeof resultApi.forceFinishVoting>>;
const state = stateFixture();
const currentState = {
  ...state,
  round: { ...state.round!, ...voting },
  me: { ...state.me, role: 'HOST' as const },
  epic4: {
    resultPresentation: null,
    rematchRequest: null,
    votingProgress: progress,
    hostActions: { canForceFinish: true, canAbandon: false },
  },
};

describe('Epic 4 Force Finish controls', () => {
  mockNativeDialog();
  beforeEach(() => {
    vi.spyOn(resultApi, 'getRoundResult').mockResolvedValue(voting);
    vi.spyOn(contextApi, 'getContextState').mockResolvedValue(currentState);
    vi.spyOn(resultApi, 'forceFinishVoting').mockResolvedValue(result);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function mount(overrides: Partial<React.ComponentProps<typeof ForceFinishControls>> = {}) {
    const props = {
      roomCode: 'FIVE00',
      token: 'token_123',
      roundId: voting.roundId,
      progress,
      canForceFinish: true,
      canAbandon: false,
      onResult: vi.fn(),
      onTerminal: vi.fn(),
      onRefresh: vi.fn(),
      ...overrides,
    };
    render(<ForceFinishControls {...props} />);
    return props;
  }

  function open() {
    const trigger = screen.getByRole('button', { name: 'Force Finish' });
    trigger.focus();
    fireEvent.click(trigger);
    return trigger;
  }

  it('shows counts and privacy warning, traps focus, and cancels without writing', () => {
    mount();
    const trigger = open();
    const dialog = screen.getByRole('dialog');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel).toHaveFocus();
    expect(dialog).toHaveTextContent('2 of 3 would be counted');
    expect(dialog).toHaveTextContent('1 pending participant would be excluded');
    expect(dialog).toHaveTextContent('A small counted group may let others guess choices');
    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
    expect(screen.getByRole('button', { name: 'Force Finish Now' })).toHaveFocus();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(trigger).toHaveFocus();
    expect(resultApi.forceFinishVoting).not.toHaveBeenCalled();
  });

  it('does not expose Force Finish below two accepted ballots', () => {
    mount({ progress: { includedCount: 3, acceptedCount: 1, pendingCount: 2 }, canAbandon: true });
    expect(screen.queryByRole('button', { name: 'Force Finish' })).not.toBeInTheDocument();
    expect(
      screen.getByText('At least two submitted votes are needed to finish early.'),
    ).toBeVisible();
  });

  it('reads status before posting and suppresses a double confirmation', async () => {
    const { onResult } = mount();
    open();
    const confirm = screen.getByRole('button', { name: 'Force Finish Now' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(onResult).toHaveBeenCalledOnce());
    expect(resultApi.forceFinishVoting).toHaveBeenCalledOnce();
    expect(vi.mocked(resultApi.getRoundResult).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(resultApi.forceFinishVoting).mock.invocationCallOrder[0]!,
    );
  });

  it('hides controls if the server reports that the Host changed', async () => {
    const { onRefresh } = mount();
    vi.mocked(resultApi.forceFinishVoting).mockRejectedValue(new ApiError('NOT_HOST', '', 403));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Force Finish Now' }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce());
    expect(screen.queryByText('Host Controls')).not.toBeInTheDocument();
  });

  it('does not send a write when the last ballot already finalized the round', async () => {
    const { onResult } = mount();
    vi.mocked(resultApi.getRoundResult).mockResolvedValue({ ...result, trigger: 'ALL_SUBMITTED' });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Force Finish Now' }));
    await waitFor(() => expect(onResult).toHaveBeenCalledOnce());
    expect(resultApi.forceFinishVoting).not.toHaveBeenCalled();
  });

  it('opens the room terminal state when confirmation finds the room expired', async () => {
    const { onTerminal } = mount();
    vi.mocked(resultApi.getRoundResult).mockRejectedValue(new ApiError('ROOM_EXPIRED', '', 410));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Force Finish Now' }));
    await waitFor(() => expect(onTerminal).toHaveBeenCalledWith('ROOM_EXPIRED'));
    expect(resultApi.forceFinishVoting).not.toHaveBeenCalled();
  });

  it('checks the result after 10 seconds without trying a second write', async () => {
    vi.useFakeTimers();
    const { onResult } = mount();
    vi.mocked(resultApi.forceFinishVoting).mockImplementation(() => new Promise(() => undefined));
    open();
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Force Finish Now' })),
    );
    expect(resultApi.forceFinishVoting).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    vi.mocked(resultApi.getRoundResult).mockResolvedValue(result);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check Status' })));
    expect(onResult).toHaveBeenCalledOnce();
    expect(resultApi.forceFinishVoting).toHaveBeenCalledOnce();
  });

  it('checks again before retry and blocks a write to a newer round', async () => {
    vi.mocked(resultApi.forceFinishVoting).mockRejectedValue(new ApiError('NETWORK_ERROR', '', 0));
    const { onRefresh } = mount();
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Force Finish Now' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Check Status' }));
    const retry = await screen.findByRole('button', { name: 'Retry' });
    vi.mocked(resultApi.getRoundResult).mockResolvedValue({ ...voting, roundId: 'round-2' });
    fireEvent.click(retry);
    await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce());
    expect(resultApi.forceFinishVoting).toHaveBeenCalledOnce();
  });
});
