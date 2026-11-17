import type * as Environment from '../config/env';
vi.mock('../config/env', async (original) => {
  const actual = await original<typeof Environment>();
  return { env: { ...actual.env, enableEpic3Voting: true } };
});
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  cancelContext,
  getContextState,
  getMyCriteria,
  saveCriteriaDraft,
  startContext,
  submitCriteria,
} from '../api/context';
import { getLobby, leaveRoom } from '../api/rooms';
import { env } from '../config/env';
import type * as ContextRealtime from '../lib/context-realtime';
import type * as VotingRealtime from '../lib/voting-realtime';
import { getSession, saveSession } from '../lib/session';
import { mockContextStore } from '../mocks/context-store';
import { mockRoomStore } from '../mocks/room-store';
import { server } from '../mocks/server';
import { routes } from '../routes';
import { useContextStore } from '../stores/context';
import { criteriaInput } from '../test/context-fixtures';

vi.mock('../lib/lobby-realtime', () => ({ watchLobby: vi.fn(() => () => {}) }));
vi.mock('../lib/context-realtime', async (original) => {
  const actual = await original<typeof ContextRealtime>();
  return {
    ...actual,
    watchContext: (options: Parameters<typeof actual.watchContext>[0]) =>
      actual.watchContext({ ...options, useMock: true }),
  };
});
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
  ] as const)
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, key, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, key);
});
vi.mock('../lib/voting-realtime', async (original) => {
  const actual = await original<typeof VotingRealtime>();
  return {
    ...actual,
    watchVoting: (options: Parameters<typeof actual.watchVoting>[0]) =>
      actual.watchVoting({ ...options, useMock: true }),
  };
});
const code = 'FIVE00';
const token = (n = 1) => `mock-token-${code}-${n}`;
const generateUrl = `${env.apiUrl}/api/v1/rooms/${code}/deck/generate`;
const cancelUrl = `${env.apiUrl}/api/v1/rooms/${code}/context/cancel`;
beforeEach(async () => {
  localStorage.clear();
  mockRoomStore.reset();
  mockContextStore.reset();
  useContextStore.getState().reset();
  await startContext(code, token());
});
async function submissions(ids: number[]) {
  await Promise.all(ids.map((n) => submitCriteria(code, token(n), criteriaInput)));
}
async function open(n = 1, path = `/room/${code}/status?view=true`) {
  const own = await getContextState(code, token(n));
  saveSession(code, { participantId: own.me.participantId, participantToken: token(n) });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  await screen.findByTestId('group-status-page');
  await waitFor(() => expect(useContextStore.getState().recovering).toBe(false));
  return router;
}
function confirm() {
  const dialog = screen.getByRole('dialog');
  fireEvent.click(
    within(dialog).getByRole('button', {
      name: /^(Proceed with Submitted Participants|Cancel Round and Return to Lobby)$/,
    }),
  );
}

describe('T13 group completion status', () => {
  it('names only pending participants in the Proceed confirmation (QC B1 / FR-25)', async () => {
    await submissions([1, 2, 3]);
    await open();
    const status = useContextStore.getState().state!.status!;
    fireEvent.click(screen.getByTestId('group-generate'));
    const dialog = screen.getByRole('dialog');
    const pending = within(dialog).getByRole('list', {
      name: 'Participants waiting for the next round',
    });
    expect(
      within(pending)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(
      status.participants.filter((p) => p.criteriaStatus !== 'SUBMITTED').map((p) => p.nickname),
    );
    for (const person of status.participants.filter((p) => p.criteriaStatus === 'SUBMITTED'))
      expect(within(pending).queryByText(person.nickname)).not.toBeInTheDocument();
    expect(dialog).toHaveTextContent('will not take part in this round');
  });

  it('supports Escape and trapped dialog focus without cancelling the round', async () => {
    await open();
    const trigger = screen.getByRole('button', { name: 'Cancel Round' });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog');
    const safe = within(dialog).getByRole('button', { name: 'Keep Collecting' });
    const destructive = within(dialog).getByRole('button', {
      name: 'Cancel Round and Return to Lobby',
    });
    expect(safe).toHaveFocus();
    fireEvent.keyDown(safe, { key: 'Tab', shiftKey: true });
    expect(destructive).toHaveFocus();
    fireEvent.keyDown(destructive, { key: 'Tab' });
    expect(safe).toHaveFocus();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect((await getContextState(code, token())).round?.roundNo).toBe(1);
  });
  it('guards double confirmation and Escape while Cancel is pending', async () => {
    await open();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writes = vi.fn();
    server.use(
      http.post(cancelUrl, async () => {
        writes();
        await gate;
        return undefined;
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Round' }));
    confirm();
    try {
      fireEvent.submit(
        within(screen.getByRole('dialog'))
          .getByRole('button', { name: 'Please wait…' })
          .closest('form')!,
      );
      fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
      await waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(
        within(screen.getByRole('dialog'))
          .getAllByRole('button')
          .every((button) => (button as HTMLButtonElement).disabled),
      ).toBe(true);
    } finally {
      release();
    }
    await screen.findByRole('heading', { name: 'Lobby' });
    expect(writes).toHaveBeenCalledTimes(1);
  });
  it('invalidates confirmation when the caller loses Host authority', async () => {
    await submissions([1, 2, 3]);
    await open();
    fireEvent.click(screen.getByTestId('group-generate'));
    act(() => {
      const current = useContextStore.getState();
      const next = structuredClone(current.state!);
      next.me.role = 'GUEST';
      next.status!.participants[0]!.role = 'GUEST';
      next.status!.participants[1]!.role = 'HOST';
      current.recover(current.scope!, next);
    });
    expect(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Proceed with Submitted Participants',
      }),
    ).toBeDisabled();
    expect(screen.queryByTestId('group-generate')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review Updated Group' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('shows separate completion and reconnection statuses without criteria values (AC-04.1/privacy)', async () => {
    await submitCriteria(code, token(5), { ...criteriaInput, allergies: ['SESAME'] });
    await saveCriteriaDraft(code, token(2), { ...criteriaInput, dietary: ['VEGAN'] });
    await open();
    const list = screen.getByRole('list', { name: 'Round participants' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(within(list).getByText('In Progress')).toBeInTheDocument();
    const reconnectingRow = within(list).getByText('Vy').closest('li')!;
    expect(within(reconnectingRow).getByText('Submitted')).toBeInTheDocument();
    expect(within(reconnectingRow).getByText('Reconnecting…')).toBeInTheDocument();
    expect(list.textContent).not.toMatch(/SESAME|VEGAN|radiusKm|budget|allergies/);
    expect(screen.getByTestId('group-generate')).toBeDisabled();
    expect(screen.getByText(/At least 3 participants must submit/)).toBeInTheDocument();
  });
  it('updates draft/submitted badges live and enables generation when everybody is ready (AC-04.2)', async () => {
    await open();
    await act(() => saveCriteriaDraft(code, token(2), criteriaInput));
    await screen.findByText('In Progress');
    await act(() => submissions([1, 2, 3, 4, 5]));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Generate Master Deck' })).toBeEnabled(),
    );
    expect(screen.getByText('5 of 5 participants submitted.')).toBeInTheDocument();
  });
  it('lets an unsubmitted Host proceed with three submissions including a reconnecting participant', async () => {
    await submissions([2, 3, 5]);
    const router = await open();
    const bodies: unknown[] = [];
    server.use(
      http.post(generateUrl, async ({ request }) => {
        bodies.push(await request.clone().json());
        return undefined;
      }),
    );
    fireEvent.click(screen.getByTestId('group-generate'));
    expect(bodies).toHaveLength(0);
    expect(screen.getByRole('dialog')).toHaveTextContent('2 participants who have not submitted');
    expect(screen.getByRole('button', { name: 'Keep Collecting' })).toHaveFocus();
    confirm();
    await screen.findByText(
      'The current round’s places are ready. You are waiting for the next round.',
    );
    expect(bodies).toEqual([{ proceedWithSubmittedOnly: true }]);
    expect(router.state.location.pathname).toBe(`/room/${code}/status`);
    // A valid { deck: null } response must not become an INVALID_RESPONSE alert.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Evaluate places' })).not.toBeInTheDocument();
    expect((await getContextState(code, token())).me.waitingReason).toBe(
      'NOT_SUBMITTED_WHEN_PROCEEDED',
    );
  });
  it('generates without a Proceed body when all participants submitted', async () => {
    await submissions([1, 2, 3, 4, 5]);
    await open();
    const bodies: string[] = [];
    server.use(
      http.post(generateUrl, async ({ request }) => {
        bodies.push(await request.clone().text());
        return undefined;
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Generate Master Deck' }));
    await screen.findByRole('heading', { name: 'Evaluate places' });
    expect(bodies).toEqual(['']);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('does not expose Host controls to Guests', async () => {
    await submissions([1, 2, 3]);
    await open(2);
    expect(screen.queryByTestId('group-generate')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel Round' })).not.toBeInTheDocument();
    expect(screen.getByText(/Waiting for the host to continue/)).toBeInTheDocument();
  });
  it('recalculates readiness after departures and permits Cancel below three members (AC-04.3)', async () => {
    await submissions([1, 2, 3]);
    await open();
    await act(() => Promise.all([2, 3, 4].map((n) => leaveRoom(code, token(n)))));
    await screen.findByText(/Fewer than 3 participants remain/);
    expect(
      within(screen.getByRole('list', { name: 'Round participants' })).getAllByRole('listitem'),
    ).toHaveLength(2);
    expect(screen.getByTestId('group-generate')).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel Round' })).toBeEnabled());
  });
  it('gives the new Host progression controls without resetting their criteria (AC-04.4)', async () => {
    await submissions([2, 3, 4]);
    const own = await getContextState(code, token(2));
    const criteria = await getMyCriteria(code, token(2));
    await open(2);
    await act(() => leaveRoom(code, token(), own.me.participantId));
    await waitFor(() => expect(screen.getByTestId('group-generate')).toBeEnabled());
    expect(useContextStore.getState().state?.me.role).toBe('HOST');
    expect(await getMyCriteria(code, token(2))).toEqual(criteria);
    expect(useContextStore.getState().state?.round?.roundNo).toBe(1);
  });
  it('confirms Cancel, returns to Lobby and preserves room membership/session', async () => {
    await saveCriteriaDraft(code, token(), criteriaInput);
    await open();
    const writes = vi.fn();
    server.use(
      http.post(cancelUrl, () => {
        writes();
        return undefined;
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Round' }));
    expect(writes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep Collecting' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Round' }));
    confirm();
    await screen.findByRole('heading', { name: 'Lobby' });
    expect(writes).toHaveBeenCalledTimes(1);
    expect(getSession(code)?.participantToken).toBe(token());
    expect((await getLobby(code, token())).participants).toHaveLength(5);
    expect((await getContextState(code, token())).myCriteria).toBeNull();
  });
  it('treats CONTEXT_NOT_STARTED on Cancel as success', async () => {
    await open();
    server.use(
      http.post(cancelUrl, async () => {
        // Another request already cancelled the server round before this response.
        await mockRoomStore.run(() =>
          mockContextStore.run(() => mockContextStore.cancel(code, token())),
        );
        return HttpResponse.json(
          { error: { code: 'CONTEXT_NOT_STARTED', message: 'already cancelled' } },
          { status: 409 },
        );
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Round' }));
    confirm();
    await screen.findByRole('heading', { name: 'Lobby' });
    expect(getSession(code)).not.toBeNull();
    await waitFor(() => expect(useContextStore.getState().state?.round ?? null).toBeNull());
  });
  it('leaves Group Status when another Host tab cancels the round', async () => {
    await open(2);
    await act(() => cancelContext(code, token()));
    await screen.findByRole('heading', { name: 'Lobby' });
    expect(getSession(code)?.participantToken).toBe(token(2));
  });
  it('requires a new confirmation if a participant changes criteria while Proceed is open', async () => {
    await submissions([1, 2, 3]);
    await open();
    const writes = vi.fn();
    server.use(
      http.post(generateUrl, () => {
        writes();
        return undefined;
      }),
    );
    fireEvent.click(screen.getByTestId('group-generate'));
    await act(() => saveCriteriaDraft(code, token(3), criteriaInput));
    await screen.findByText(/The group or round has changed/);
    expect(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Proceed with Submitted Participants',
      }),
    ).toBeDisabled();
    confirm();
    expect(writes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Review Updated Group' }));
    expect(screen.getByTestId('group-generate')).toBeDisabled();
  });
  it('invalidates the pending warning when another participant submits', async () => {
    await submissions([1, 2, 3]);
    await open();
    fireEvent.click(screen.getByTestId('group-generate'));
    await act(() => submitCriteria(code, token(4), criteriaInput));
    await screen.findByText(/The group or round has changed/);
    expect(screen.getByRole('dialog')).toHaveTextContent('1 participant who has not submitted');
    expect(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Proceed with Submitted Participants',
      }),
    ).toBeDisabled();
  });
  it('guards double clicks while generation is pending', async () => {
    await submissions([1, 2, 3, 4, 5]);
    await open();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writes = vi.fn();
    server.use(
      http.post(generateUrl, async () => {
        writes();
        await gate;
        return undefined;
      }),
    );
    const button = screen.getByRole('button', { name: 'Generate Master Deck' });
    fireEvent.click(button);
    fireEvent.click(button);
    try {
      await waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
      expect(screen.getByTestId('group-generate')).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Cancel Round' })).toBeDisabled();
    } finally {
      release();
    }
    await screen.findByRole('heading', { name: 'Evaluate places' });
  });
  it('shows No Match and prevents unchanged generation while allowing Review and Cancel', async () => {
    await submissions([2, 3]);
    await submitCriteria(code, token(), { ...criteriaInput, allergies: ['SESAME'] });
    await open();
    fireEvent.click(screen.getByTestId('group-generate'));
    confirm();
    await screen.findByRole('heading', { name: 'No matching places' });
    expect(screen.getByTestId('group-generate')).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel Round' })).toBeEnabled());
    expect(screen.getByRole('link', { name: 'Review My Criteria' })).toBeInTheDocument();
    expect(screen.getByText('Mandatory constraints were not relaxed.')).toBeInTheDocument();
  });
  it('keeps the locked Included set after No Match: no second Proceed while one resubmits (BR-08)', async () => {
    await submissions([2, 3]);
    await submitCriteria(code, token(), { ...criteriaInput, allergies: ['SESAME'] });
    await open();
    fireEvent.click(screen.getByTestId('group-generate'));
    confirm();
    await screen.findByRole('heading', { name: 'No matching places' });
    // An Included Participant edits after No Match; two excluded members remain pending in the room.
    await act(() => saveCriteriaDraft(code, token(2), criteriaInput));
    await screen.findByText(/Everyone included in this round must submit again/);
    expect(screen.getByText('2 of 3 participants submitted.')).toBeInTheDocument();
    expect(screen.getByTestId('group-generate')).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: 'Proceed with Submitted Participants' }),
    ).not.toBeInTheDocument();
    // Resubmitting the identical set stays blocked as unchanged (VE-13), so change one value.
    await act(() => submitCriteria(code, token(2), { ...criteriaInput, radiusKm: 15 }));
    await waitFor(() => expect(screen.getByTestId('group-generate')).toBeEnabled());
    // Excluded members are still pending in the room, but the locked set needs no confirmation.
    expect(screen.getByTestId('group-generate')).not.toHaveTextContent(
      'Proceed with Submitted Participants',
    );
  });
  it('shows GENERATION_IN_PROGRESS as generating, not as an error (VE-15)', async () => {
    await submissions([1, 2, 3, 4, 5]);
    await open();
    server.use(
      http.post(
        generateUrl,
        async () => {
          // Another Host tab already started this generation.
          await mockRoomStore.run(() =>
            mockContextStore.run(() => mockContextStore.beginGenerate(code, token(), {})),
          );
          return HttpResponse.json(
            { error: { code: 'GENERATION_IN_PROGRESS', message: 'busy' } },
            { status: 409 },
          );
        },
        { once: true },
      ),
    );
    fireEvent.click(screen.getByTestId('group-generate'));
    await screen.findByRole('heading', { name: 'Generating Master Deck' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('busy')).not.toBeInTheDocument();
  });
  it('recovers a generation failure and supports a valid retry', async () => {
    await submissions([1, 2, 3, 4, 5]);
    await open();
    server.use(
      http.post(
        generateUrl,
        async () => {
          const job = await mockRoomStore.run(() =>
            mockContextStore.run(() => mockContextStore.beginGenerate(code, token(), {})),
          );
          if ('existing' in job) throw new Error('Expected a new job');
          await mockRoomStore.run(() =>
            mockContextStore.run(() =>
              mockContextStore.finishGenerate(code, job, 'GENERATION_FAILED'),
            ),
          );
          return HttpResponse.json(
            { error: { code: 'GENERATION_FAILED', message: 'secret SQL' } },
            { status: 503 },
          );
        },
        { once: true },
      ),
    );
    fireEvent.click(screen.getByTestId('group-generate'));
    await screen.findByText('Could not prepare the group’s places. Please try again.');
    expect(screen.queryByText('secret SQL')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('group-generate')).toBeEnabled());
    fireEvent.click(screen.getByTestId('group-generate'));
    await screen.findByRole('heading', { name: 'Evaluate places' });
  });
  it('tells the group the place data is missing (CATALOG_UNAVAILABLE), not that criteria failed', async () => {
    await submissions([1, 2, 3, 4, 5]);
    await open();
    server.use(
      http.post(
        generateUrl,
        async () => {
          const job = await mockRoomStore.run(() =>
            mockContextStore.run(() => mockContextStore.beginGenerate(code, token(), {})),
          );
          if ('existing' in job) throw new Error('Expected a new job');
          await mockRoomStore.run(() =>
            mockContextStore.run(() =>
              mockContextStore.finishGenerate(code, job, 'GENERATION_FAILED'),
            ),
          );
          return HttpResponse.json(
            { error: { code: 'CATALOG_UNAVAILABLE', message: 'places is empty' } },
            { status: 503 },
          );
        },
        { once: true },
      ),
    );
    fireEvent.click(screen.getByTestId('group-generate'));
    await screen.findByRole('heading', { name: 'Place data is not available' });
    expect(screen.queryByText('places is empty')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'No matching places' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('group-generate')).toBeEnabled());
  });
  it('disables progression during reconnect and recovery', async () => {
    await submissions([1, 2, 3, 4, 5]);
    await open();
    act(() => useContextStore.getState().setReconnecting(true));
    expect(screen.getByTestId('group-generate')).toBeDisabled();
    act(() => {
      useContextStore.getState().setReconnecting(false);
      useContextStore.getState().setRecovering(true);
    });
    expect(screen.getByTestId('group-generate')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel Round' })).toBeDisabled();
    act(() => useContextStore.getState().setRecovering(false));
    expect(screen.getByTestId('group-generate')).toBeEnabled();
  });
  it('uses authoritative role after NOT_HOST and removes progression controls', async () => {
    await submissions([1, 2, 3, 4, 5]);
    await open();
    const guestState = await getContextState(code, token());
    guestState.me.role = 'GUEST';
    guestState.status!.participants[0]!.role = 'GUEST';
    guestState.status!.participants[1]!.role = 'HOST';
    server.use(
      http.post(generateUrl, () => {
        server.use(
          http.get(`${env.apiUrl}/api/v1/rooms/${code}/context/state`, () =>
            HttpResponse.json(guestState),
          ),
        );
        return HttpResponse.json(
          { error: { code: 'NOT_HOST', message: 'secret' } },
          { status: 403 },
        );
      }),
    );
    fireEvent.click(screen.getByTestId('group-generate'));
    await screen.findByText('Only the current host can perform this action.');
    await waitFor(() => expect(screen.queryByTestId('group-generate')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Cancel Round' })).not.toBeInTheDocument();
  });
  it('blocks retry if recovery failed after a business error', async () => {
    await submissions([1, 2, 3, 4, 5]);
    await open();
    server.use(
      http.post(generateUrl, () => {
        server.use(
          http.get(`${env.apiUrl}/api/v1/rooms/${code}/context/state`, () => HttpResponse.error()),
        );
        return HttpResponse.json(
          { error: { code: 'NOT_HOST', message: 'secret' } },
          { status: 403 },
        );
      }),
    );
    fireEvent.click(screen.getByTestId('group-generate'));
    await screen.findByText(
      'Could not connect. Please check your internet connection and try again.',
    );
    await waitFor(() => expect(screen.getByTestId('group-generate')).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Cancel Round' })).toBeDisabled();
  });
  it.each(['ROOM_CLOSED', 'ROOM_EXPIRED'])(
    'ends Status on %s without leaking server messages',
    async (code) => {
      await submissions([1, 2, 3, 4, 5]);
      await open();
      server.use(
        http.post(generateUrl, () =>
          HttpResponse.json({ error: { code, message: 'secret SQL' } }, { status: 410 }),
        ),
      );
      fireEvent.click(screen.getByTestId('group-generate'));
      await screen.findByRole('heading', {
        name: code === 'ROOM_CLOSED' ? 'Room closed' : 'Room expired',
      });
      expect(screen.queryByText('secret SQL')).not.toBeInTheDocument();
    },
  );
  it('opens public Status from an unsubmitted criteria form, including lowercase deep links', async () => {
    const own = await getContextState(code, token());
    saveSession(code, { participantId: own.me.participantId, participantToken: token() });
    const router = createMemoryRouter(routes, { initialEntries: [`/room/${code}/criteria`] });
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole('link', { name: 'View Group Status' }));
    await screen.findByRole('heading', { name: 'Group completion' });
    await act(() => router.navigate('/room/five00/status?view=true'));
    await screen.findByRole('heading', { name: 'Group completion' });
    expect(router.state.location.pathname).toBe(`/room/${code}/status`);
    expect(router.state.location.search).toBe('?view=true');
  });
});
