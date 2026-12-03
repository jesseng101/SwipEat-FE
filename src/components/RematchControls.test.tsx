import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import * as contextApi from '../api/context';
import * as resultApi from '../api/result';
import { stateFixture } from '../test/context-fixtures';
import { mockNativeDialog } from '../test/native-dialog';
import { RematchControls } from './RematchControls';

type Props = React.ComponentProps<typeof RematchControls>;

const attendee = stateFixture().me.participantId;
const pending = {
  requestId: 'request-1',
  roundId: 'round-1',
  status: 'PENDING',
  requestedByParticipantId: attendee,
  createdAt: '2026-11-25T09:00:00.000Z',
  decidedAt: null,
} as const;

function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    roomCode: 'FIVE00',
    token: 'token_123',
    participantId: attendee,
    role: 'HOST',
    roundId: 'round-1',
    deckSize: 5,
    request: null,
    version: 4,
    onRefresh: vi.fn(),
    onTerminal: vi.fn(),
    ...overrides,
  };
  const base = stateFixture();
  const state = {
    ...base,
    round: { ...base.round!, roundId: props.roundId, phase: 'NO_POSITIVE' as const },
    me: { ...base.me, role: props.role },
    epic4: {
      resultPresentation: null,
      votingProgress: null,
      hostActions: null,
      rematchRequest: props.request,
    },
  };
  const recover = vi.spyOn(contextApi, 'getContextState').mockResolvedValue(state);
  const start = vi.spyOn(resultApi, 'startRematch').mockResolvedValue({
    ...base,
    myCriteria: null,
    round: { ...base.round!, roundId: 'round-2', previousRoundId: 'round-1', phase: 'COLLECTING' },
  });
  const request = vi.spyOn(resultApi, 'requestRematch').mockResolvedValue({
    rematchRequest: pending,
    roomStateVersion: 5,
  });
  const decline = vi.spyOn(resultApi, 'declineRematch').mockResolvedValue({
    rematchRequest: { ...pending, status: 'DECLINED' },
    roomStateVersion: 5,
  });
  render(
    <MemoryRouter initialEntries={['/room/FIVE00/result']}>
      <Routes>
        <Route path="/room/:roomCode/result" element={<RematchControls {...props} />} />
        <Route path="/room/:roomCode/criteria" element={<h1>New Criteria</h1>} />
      </Routes>
    </MemoryRouter>,
  );
  return { props, state, recover, start, request, decline };
}

function button(name: string) {
  return screen.getByRole('button', { name });
}

function confirmStart() {
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Start New Round' }),
  );
}

describe('Rematch controls', () => {
  mockNativeDialog();
  afterEach(() => vi.restoreAllMocks());

  it('lets a Guest make one request and then displays the waiting state', async () => {
    const { request } = setup({ role: 'GUEST' });
    const action = button('Request Rematch');
    fireEvent.click(action);
    fireEvent.click(action);
    expect(await screen.findByText('Waiting for the Host')).toBeVisible();
    expect(request).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Request Rematch' })).not.toBeInTheDocument();
  });

  it('only shows a declined notice to the requester and prevents another request', () => {
    setup({ role: 'GUEST', request: { ...pending, status: 'DECLINED' } });
    expect(screen.getByText('The Host declined the rematch request.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Request Rematch' })).not.toBeInTheDocument();
  });

  it('declines a pending request and still allows the Host to start directly', async () => {
    const { decline, start } = setup({ request: pending });
    fireEvent.click(button('Decline'));
    expect(await screen.findByRole('button', { name: 'Start New Round' })).toBeVisible();
    expect(decline).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  });

  it('asks before accepting and opens the new criteria form exactly once', async () => {
    const { start } = setup({ request: pending });
    fireEvent.click(button('Accept'));
    expect(screen.getByRole('dialog')).toHaveTextContent('5 places from the last round');
    expect(start).not.toHaveBeenCalled();
    confirmStart();
    confirmStart();
    expect(await screen.findByRole('heading', { name: 'New Criteria' })).toBeVisible();
    expect(start).toHaveBeenCalledOnce();
  });

  it('keeps the result visible on a participant-count failure', async () => {
    const { start } = setup();
    start.mockRejectedValue(new ApiError('NOT_ENOUGH_PARTICIPANTS', '', 409));
    fireEvent.click(button('Start New Round'));
    confirmStart();
    expect(await screen.findByRole('alert')).toHaveTextContent('At least 3 members are needed');
    expect(button('Start New Round')).toBeEnabled();
  });

  it('refreshes instead of applying a confirmation to a newer pending request', async () => {
    const { recover, state, start, props } = setup({ request: pending });
    fireEvent.click(button('Accept'));
    recover.mockResolvedValue({
      ...state,
      epic4: { ...state.epic4, rematchRequest: { ...pending, requestId: 'request-2' } },
    });
    confirmStart();
    await waitFor(() => expect(props.onRefresh).toHaveBeenCalledOnce());
    expect(start).not.toHaveBeenCalled();
  });

  it('blocks a former Host before the write and refreshes controls', async () => {
    const { recover, state, start, props } = setup();
    fireEvent.click(button('Start New Round'));
    recover.mockResolvedValue({ ...state, me: { ...state.me, role: 'GUEST' } });
    confirmStart();
    await waitFor(() => expect(props.onRefresh).toHaveBeenCalledOnce());
    expect(start).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Start New Round' })).not.toBeInTheDocument();
  });

  it('traps Tab and Shift+Tab inside the rematch confirmation dialog', () => {
    setup();
    fireEvent.click(button('Start New Round'));
    const dialog = screen.getByRole('dialog');
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    const confirm = within(dialog).getByRole('button', { name: 'Start New Round' });
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
    expect(confirm).toHaveFocus();
    fireEvent.keyDown(confirm, { key: 'Tab' });
    expect(cancel).toHaveFocus();
  });
});
