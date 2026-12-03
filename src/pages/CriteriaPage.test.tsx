import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  generateDeck,
  getContextState,
  getMyCriteria,
  saveCriteriaDraft,
  startContext,
  submitCriteria,
} from '../api/context';
import { env } from '../config/env';
import type * as ContextRealtime from '../lib/context-realtime';
import { saveSession } from '../lib/session';
import { mockContextStore } from '../mocks/context-store';
import { mockContextOptions } from '../mocks/context-fixtures';
import { mockRoomStore } from '../mocks/room-store';
import { server } from '../mocks/server';
import { routes } from '../routes';
import { useContextStore } from '../stores/context';
import { criteriaFixture, criteriaInput } from '../test/context-fixtures';
import { CriteriaPage } from './CriteriaPage';

vi.mock('../lib/lobby-realtime', () => ({ watchLobby: vi.fn(() => () => {}) }));
vi.mock('../lib/context-realtime', async (original) => {
  const actual = await original<typeof ContextRealtime>();
  return {
    ...actual,
    watchContext: (options: Parameters<typeof actual.watchContext>[0]) =>
      actual.watchContext({ ...options, useMock: true }),
  };
});
const code = 'FIVE00';
const token = 'mock-token-FIVE00-1';
const criteriaUrl = `${env.apiUrl}/api/v1/rooms/${code}/context/criteria/me`;
beforeEach(async () => {
  localStorage.clear();
  mockRoomStore.reset();
  mockContextStore.reset();
  useContextStore.getState().reset();
  const state = await startContext(code, token);
  saveSession(code, { participantId: state.me.participantId, participantToken: token });
});
async function open(path = `/room/${code}/criteria`) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(<RouterProvider router={router} />);
  await screen.findByRole('button', { name: 'Submit Criteria' });
  return { router, ...view };
}
function choose(group: string, label: string) {
  fireEvent.click(selected(group, label));
}
function selected(group: string, label: string) {
  return within(screen.getByRole('group', { name: new RegExp(group) })).getByRole(
    ['Maximum travel distance', 'Budget'].includes(group) ? 'radio' : 'checkbox',
    { name: label },
  );
}
function fillRequired() {
  choose('Maximum travel distance', '3 km');
  choose('Budget', 'No preference');
  choose('Cuisines', 'No preference');
}

describe('T12 personal criteria form', () => {
  it.each([
    'none',
    'newer draft',
    'local edit',
    'terminal error',
    'new session',
    'replaced token',
  ] as const)(
    'T17 routes an acknowledged submit after a failed refresh with %s, without losing newer work',
    async (followUp) => {
      const state = await getContextState(code, token);
      const scope = { roomCode: code, participantId: state.me.participantId };
      useContextStore.getState().activate(scope);
      useContextStore.getState().recover(scope, state);
      const refresh = vi.fn(async () => {
        const store = useContextStore.getState();
        if (followUp === 'newer draft') {
          await saveCriteriaDraft(code, token, { ...criteriaInput, radiusKm: 5 });
          store.recover(scope, await getContextState(code, token));
        } else if (followUp === 'local edit') store.editDraft({ ...criteriaInput, radiusKm: 10 });
        if (followUp === 'new session') {
          const guest = await getContextState(code, 'mock-token-FIVE00-2');
          saveSession(code, {
            participantId: guest.me.participantId,
            participantToken: 'mock-token-FIVE00-2',
          });
        }
        if (followUp === 'replaced token')
          saveSession(code, {
            participantId: scope.participantId,
            participantToken: 'mock-token-FIVE00-1-replaced',
          });
        store.setError(followUp === 'terminal error' ? 'ROOM_EXPIRED' : 'NETWORK_ERROR');
        store.setReconnecting(true);
        store.setRecovering(false);
      });
      const router = createMemoryRouter(
        [
          {
            element: <Outlet context={{ refresh, reportError: vi.fn() }} />,
            children: [
              { path: `/room/${code}/criteria`, element: <CriteriaPage /> },
              { path: `/room/${code}/status`, element: <h1>Group completion</h1> },
            ],
          },
        ],
        { initialEntries: [`/room/${code}/criteria?edit=true`] },
      );
      render(<RouterProvider router={router} />);
      await screen.findByRole('button', { name: 'Submit Criteria' });
      fillRequired();
      fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
      await waitFor(() => expect(refresh).toHaveResolved());
      if (followUp === 'none') {
        await screen.findByRole('heading', { name: 'Group completion' });
        expect(router.state.location.pathname).toBe(`/room/${code}/status`);
        expect(router.state.location.search).toBe('');
      } else {
        expect(router.state.location.pathname).toBe(`/room/${code}/criteria`);
        if (followUp === 'newer draft')
          expect(selected('Maximum travel distance', '5 km')).toBeChecked();
        if (followUp === 'local edit')
          expect(selected('Maximum travel distance', '10 km')).toBeChecked();
      }
      // Read recovery is still blocked. This change never unlocks another write.
      expect(useContextStore.getState().reconnecting).toBe(true);
      expect((await getMyCriteria(code, token))?.version).toBe(followUp === 'newer draft' ? 2 : 1);
    },
  );
  it('shows the demo-data safety notice before dietary/allergy choices (QC B4 / TC_EP2_139)', async () => {
    await open();
    const notice = screen.getByTestId('criteria-demo-notice');
    expect(notice).toHaveTextContent(/demo data/i);
    expect(notice).toHaveTextContent(/not.*guarantee.*food safety/i);
    for (const title of ['Dietary requirements', 'Allergies']) {
      const group = screen.getByRole('group', { name: new RegExp(title) });
      expect(notice.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it.each([
    { participant: 1, followUp: 'none' },
    { participant: 2, followUp: 'none' },
    { participant: 1, followUp: 'newer draft' },
    { participant: 1, followUp: 'local edit' },
  ])(
    'recovers participant $participant submit with $followUp after a superseding sync (QC B2)',
    async ({ participant, followUp }) => {
      const participantToken = `mock-token-${code}-${participant}`;
      const state = await getContextState(code, participantToken);
      saveSession(code, { participantId: state.me.participantId, participantToken });
      const scope = { roomCode: code, participantId: state.me.participantId };
      useContextStore.getState().activate(scope);
      useContextStore.getState().recover(scope, state);
      const refresh = vi.fn(async () => {
        const store = useContextStore.getState();
        store.setRecovering(true);
        store.recover(scope, await getContextState(code, participantToken));
        store.setRecovering(false);
        // A socket event starts a newer recovery before the submit continuation runs.
        store.setRecovering(true);
      });
      const router = createMemoryRouter(
        [
          {
            element: <Outlet context={{ refresh, reportError: vi.fn() }} />,
            children: [
              { path: `/room/${code}/criteria`, element: <CriteriaPage /> },
              { path: `/room/${code}/status`, element: <h1>Group completion</h1> },
            ],
          },
        ],
        { initialEntries: [`/room/${code}/criteria?edit=true`] },
      );
      render(<RouterProvider router={router} />);
      await screen.findByRole('button', { name: 'Submit Criteria' });
      fillRequired();
      fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
      await waitFor(() => expect(refresh).toHaveResolved());
      expect(useContextStore.getState().state?.myCriteria?.status).toBe('SUBMITTED');
      expect(router.state.location.pathname).toBe(`/room/${code}/criteria`);
      if (followUp === 'newer draft') {
        await saveCriteriaDraft(code, participantToken, { ...criteriaInput, radiusKm: 5 });
        const latest = await getContextState(code, participantToken);
        act(() => useContextStore.getState().recover(scope, latest));
      } else if (followUp === 'local edit') {
        act(() => useContextStore.getState().editDraft({ ...criteriaInput, radiusKm: 10 }));
      }
      act(() => useContextStore.getState().setRecovering(false));
      if (followUp !== 'none') {
        expect(router.state.location.pathname).toBe(`/room/${code}/criteria`);
        expect(
          selected('Maximum travel distance', followUp === 'newer draft' ? '5 km' : '10 km'),
        ).toBeChecked();
        expect(screen.getByRole('button', { name: 'Submit Criteria' })).toBeEnabled();
        return;
      }
      await screen.findByRole('heading', { name: 'Group completion' });
      expect(router.state.location.pathname).toBe(`/room/${code}/status`);
      expect(router.state.location.search).toBe('');
      expect((await getMyCriteria(code, participantToken))?.version).toBe(1);
    },
  );

  it('rejects a saved choice no longer offered by the options endpoint', async () => {
    await saveCriteriaDraft(code, token, { ...criteriaInput, radiusKm: 5 });
    server.use(
      http.get(`${env.apiUrl}/api/v1/context/options`, () =>
        HttpResponse.json({
          ...mockContextOptions,
          radiusKm: mockContextOptions.radiusKm.filter((o) => o.value !== 5),
        }),
      ),
    );
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    expect(
      screen.getByText('Choose supported options for maximum travel distance.'),
    ).toBeInTheDocument();
    expect((await getMyCriteria(code, token))?.status).toBe('DRAFT');
    choose('Maximum travel distance', '3 km');
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByRole('heading', { name: 'Group completion' });
  });
  it('loads controlled choices, explains privacy and permits empty hard constraints (AC-02.1/02.3)', async () => {
    const { router } = await open();
    expect(screen.getByText(/Only you can see your choices/)).toBeInTheDocument();
    expect(screen.getByText(/strict exclusions/)).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(9);
    expect(
      within(screen.getByRole('group', { name: /Allergies/ })).getAllByRole('checkbox'),
    ).toHaveLength(9);
    fillRequired();
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByRole('heading', { name: 'Group completion' });
    expect(router.state.location.pathname).toBe(`/room/${code}/status`);
    expect(await getMyCriteria(code, token)).toMatchObject({
      ...criteriaInput,
      status: 'SUBMITTED',
    });
  });
  it('blocks missing required fields, focuses the first error and keeps entered constraints (AC-02.2)', async () => {
    await open();
    choose('Allergies', 'Peanuts');
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    expect(screen.getByText('Choose your maximum travel distance.')).toBeInTheDocument();
    expect(screen.getByText('Choose your budget preference.')).toBeInTheDocument();
    expect(screen.getByText('Choose your cuisine preference.')).toBeInTheDocument();
    expect(selected('Maximum travel distance', '1 km')).toHaveFocus();
    expect(selected('Allergies', 'Peanuts')).toBeChecked();
    expect(await getMyCriteria(code, token)).toBeNull();
    selected('Maximum travel distance', '3 km').focus();
    choose('Maximum travel distance', '3 km');
    expect(selected('Maximum travel distance', '3 km')).toHaveFocus();
    expect(screen.queryByText('Choose your maximum travel distance.')).not.toBeInTheDocument();
  });
  it('keeps cuisine No Preference exclusive while supporting several cuisines', async () => {
    await open();
    choose('Cuisines', 'No preference');
    choose('Cuisines', 'Thai');
    expect(selected('Cuisines', 'No preference')).not.toBeChecked();
    choose('Cuisines', 'Japanese');
    expect(selected('Cuisines', 'Thai')).toBeChecked();
    expect(selected('Cuisines', 'Japanese')).toBeChecked();
    choose('Cuisines', 'No preference');
    expect(selected('Cuisines', 'Thai')).not.toBeChecked();
    expect(selected('Cuisines', 'Japanese')).not.toBeChecked();
    choose('Cuisines', 'No preference');
    expect(selected('Cuisines', 'No preference')).not.toBeChecked();
  });
  it('saves a partial draft and restores only the server-confirmed values after remount (AC-03.1)', async () => {
    const { unmount } = await open();
    choose('Maximum travel distance', '5 km');
    choose('Dietary requirements', 'Vegan');
    fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
    await screen.findByText('Draft saved.');
    expect(await getMyCriteria(code, token)).toMatchObject({
      radiusKm: 5,
      budget: null,
      cuisines: [],
      dietary: ['VEGAN'],
      status: 'DRAFT',
    });
    choose('Maximum travel distance', '10 km');
    unmount();
    await open();
    expect(selected('Maximum travel distance', '5 km')).toBeChecked();
    expect(selected('Dietary requirements', 'Vegan')).toBeChecked();
    expect(selected('Maximum travel distance', '10 km')).not.toBeChecked();
  });
  it('opens submitted criteria without PUT and saves the first real edit as Draft (AC-02.5)', async () => {
    await submitCriteria(code, token, criteriaInput);
    const writes = vi.fn();
    server.use(
      http.put(criteriaUrl, () => {
        writes();
        return undefined;
      }),
    );
    await open(`/room/${code}/criteria?edit=true`);
    expect(writes).not.toHaveBeenCalled();
    expect(selected('Maximum travel distance', '3 km')).toBeChecked();
    choose('Maximum travel distance', '5 km');
    await screen.findByText('Changes saved as a draft. Submit again when you are ready.');
    expect(writes).toHaveBeenCalledTimes(1);
    expect(await getMyCriteria(code, token)).toMatchObject({
      radiusKm: 5,
      status: 'DRAFT',
      version: 2,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByRole('heading', { name: 'Group completion' });
    expect((await getMyCriteria(code, token))?.status).toBe('SUBMITTED');
  });
  it('offers Edit My Criteria from Status without changing the saved submission', async () => {
    await submitCriteria(code, token, criteriaInput);
    const router = createMemoryRouter(routes, { initialEntries: [`/room/${code}/status`] });
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole('link', { name: 'Edit My Criteria' }));
    await screen.findByRole('button', { name: 'Submit Criteria' });
    expect(router.state.location.search).toBe('?edit=true');
    expect((await getMyCriteria(code, token))?.version).toBe(1);
  });
  it('shows safe server field errors and preserves all entered values', async () => {
    await open();
    fillRequired();
    choose('Allergies', 'Peanuts');
    server.use(
      http.post(`${criteriaUrl}/submit`, () =>
        HttpResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'secret SQL',
              details: [{ field: 'allergies', rule: 'unsupported_value' }],
            },
          },
          { status: 400 },
        ),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByText('Choose supported options for allergies.');
    expect(screen.queryByText('secret SQL')).not.toBeInTheDocument();
    expect(selected('Allergies', 'Peanuts')).toBeChecked();
    await waitFor(() => expect(selected('Allergies', 'Milk')).toHaveFocus());
    choose('Allergies', 'Milk');
    expect(screen.queryByText('Choose supported options for allergies.')).not.toBeInTheDocument();
  });
  it('guards a rapid double submit and disables choices while the write is pending', async () => {
    await open();
    fillRequired();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writes = vi.fn();
    server.use(
      http.post(`${criteriaUrl}/submit`, async () => {
        writes();
        await gate;
        return undefined;
      }),
    );
    const button = screen.getByRole('button', { name: 'Submit Criteria' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
    expect(selected('Maximum travel distance', '3 km')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save Draft' })).toBeDisabled();
    release();
    await screen.findByRole('heading', { name: 'Group completion' });
    expect(writes).toHaveBeenCalledTimes(1);
  });
  it('allows retry after a network/server failure without losing choices', async () => {
    await open();
    fillRequired();
    server.use(http.post(`${criteriaUrl}/submit`, () => HttpResponse.error(), { once: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByText(
      'Could not connect. Please check your internet connection and try again.',
    );
    expect(selected('Maximum travel distance', '3 km')).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByRole('heading', { name: 'Group completion' });
  });
  it('keeps dirty values when another tab saves and lets the user adopt the saved version', async () => {
    await saveCriteriaDraft(code, token, criteriaInput);
    await open();
    choose('Maximum travel distance', '5 km');
    await act(() => saveCriteriaDraft(code, token, { ...criteriaInput, radiusKm: 10 }));
    await screen.findByText(/Updated in another tab/);
    expect(selected('Maximum travel distance', '5 km')).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Use Saved Version' }));
    expect(selected('Maximum travel distance', '10 km')).toBeChecked();
    expect(screen.queryByRole('button', { name: 'Use Saved Version' })).not.toBeInTheDocument();
  });
  it('updates a clean form from another tab without creating another record (AC-03.3)', async () => {
    await saveCriteriaDraft(code, token, criteriaInput);
    await open();
    await act(() => saveCriteriaDraft(code, token, { ...criteriaInput, radiusKm: 15 }));
    await waitFor(() => expect(selected('Maximum travel distance', '15 km')).toBeChecked());
    expect(screen.queryByText(/Updated in another tab/)).not.toBeInTheDocument();
  });
  it('replaces an old saved-draft notice when another tab submits newer criteria', async () => {
    await saveCriteriaDraft(code, token, criteriaInput);
    await open(`/room/${code}/criteria?edit=true`);
    choose('Maximum travel distance', '5 km');
    fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
    await screen.findByText('Draft saved.');
    await act(() => submitCriteria(code, token, { ...criteriaInput, radiusKm: 15 }));
    await screen.findByText(
      'Submitted. Changing a choice saves a draft and requires resubmission.',
    );
    expect(selected('Maximum travel distance', '15 km')).toBeChecked();
    expect(screen.queryByText('Draft saved.')).not.toBeInTheDocument();
  });
  it('permits an explicit overwrite of another tab while keeping the newer record version', async () => {
    await saveCriteriaDraft(code, token, criteriaInput);
    await open();
    choose('Maximum travel distance', '5 km');
    await act(() => saveCriteriaDraft(code, token, { ...criteriaInput, radiusKm: 10 }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save My Changes' }));
    await screen.findByText('Draft saved.');
    expect(await getMyCriteria(code, token)).toMatchObject({ radiusKm: 5, version: 3 });
    expect(screen.queryByText(/Updated in another tab/)).not.toBeInTheDocument();
  });
  it('keeps the new tab version when our older save response arrives later', async () => {
    await saveCriteriaDraft(code, token, criteriaInput);
    await open();
    choose('Maximum travel distance', '5 km');
    let release!: () => void;
    let committed!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writeCommitted = new Promise<void>((resolve) => {
      committed = resolve;
    });
    server.use(
      http.put(
        criteriaUrl,
        async ({ request }) => {
          const input: unknown = await request.json();
          const saved = await mockRoomStore.run(() =>
            mockContextStore.run(() => mockContextStore.save(code, token, input, false)),
          );
          committed();
          await gate;
          return HttpResponse.json({ criteria: saved });
        },
        { once: true },
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
    try {
      await writeCommitted;
      await act(() => saveCriteriaDraft(code, token, { ...criteriaInput, radiusKm: 15 }));
      await waitFor(() => expect(useContextStore.getState().state?.myCriteria?.version).toBe(3));
    } finally {
      release();
    }
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save My Changes' })).toBeEnabled(),
    );
    expect(selected('Maximum travel distance', '5 km')).toBeChecked();
    expect((await getMyCriteria(code, token))?.radiusKm).toBe(15);
    expect(screen.queryByText('Draft saved.')).not.toBeInTheDocument();
  });
  it('preserves an edit when its automatic draft save fails and supports explicit retry', async () => {
    await submitCriteria(code, token, criteriaInput);
    await open(`/room/${code}/criteria?edit=true`);
    server.use(http.put(criteriaUrl, () => HttpResponse.error(), { once: true }));
    choose('Maximum travel distance', '5 km');
    await screen.findByText(
      'Could not connect. Please check your internet connection and try again.',
    );
    expect(screen.getByText(/Your previous submission is still active/)).toBeInTheDocument();
    expect(selected('Maximum travel distance', '5 km')).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
    await screen.findByText('Draft saved.');
    expect(await getMyCriteria(code, token)).toMatchObject({ radiusKm: 5, status: 'DRAFT' });
  });
  it('disables writes during reconnect and retains local edits for reconnect recovery', async () => {
    await open();
    fillRequired();
    act(() => useContextStore.getState().setReconnecting(true));
    expect(screen.getByRole('button', { name: 'Submit Criteria' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save Draft' })).toBeDisabled();
    expect(selected('Maximum travel distance', '3 km')).toBeChecked();
    act(() => useContextStore.getState().setReconnecting(false));
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByRole('heading', { name: 'Group completion' });
  });
  it('reviews No Match without writing and reopens collection on a real edit', async () => {
    await Promise.all(
      [1, 2, 3].map((n) =>
        submitCriteria(code, `mock-token-FIVE00-${n}`, {
          ...criteriaInput,
          allergies: n === 1 ? ['SESAME'] : [],
        }),
      ),
    );
    await expect(
      generateDeck(code, token, { proceedWithSubmittedOnly: true }),
    ).rejects.toMatchObject({ code: 'NO_MATCHING_PLACES' });
    const router = createMemoryRouter(routes, { initialEntries: [`/room/${code}/status`] });
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole('link', { name: 'Review My Criteria' }));
    await screen.findByRole('button', { name: 'Submit Criteria' });
    expect(useContextStore.getState().state?.round?.phase).toBe('NO_MATCH');
    choose('Allergies', 'Sesame');
    await screen.findByText('Changes saved as a draft. Submit again when you are ready.');
    expect(useContextStore.getState().state?.round?.phase).toBe('COLLECTING');
    expect((await getMyCriteria(code, token))?.status).toBe('DRAFT');
  });
  it('locks the open form as generation starts, preserving the saved choices (AC-02.6)', async () => {
    await submitCriteria(code, token, criteriaInput);
    await open(`/room/${code}/criteria?edit=true`);
    act(() => {
      const current = useContextStore.getState();
      const snapshot = structuredClone(current.state!);
      snapshot.round!.phase = 'GENERATING';
      snapshot.status!.round.phase = 'GENERATING';
      current.recover(current.scope!, snapshot);
    });
    expect(
      screen.getByText('Criteria are locked because generation has started.'),
    ).toBeInTheDocument();
    expect(selected('Maximum travel distance', '3 km')).toBeChecked();
    expect(selected('Maximum travel distance', '5 km')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Submit Criteria' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Group Status' })).toBeInTheDocument();
  });
  it('recovers authoritative lock state if the server rejects a write during generation', async () => {
    await open();
    fillRequired();
    server.use(
      http.post(`${criteriaUrl}/submit`, () => {
        const snapshot = structuredClone(useContextStore.getState().state!);
        snapshot.round!.phase = 'GENERATING';
        snapshot.status!.round.phase = 'GENERATING';
        server.use(
          http.get(`${env.apiUrl}/api/v1/rooms/${code}/context/state`, () =>
            HttpResponse.json(snapshot),
          ),
        );
        return HttpResponse.json(
          { error: { code: 'CRITERIA_LOCKED', message: 'secret' } },
          { status: 409 },
        );
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByText('Criteria are locked because generation has started.');
    await waitFor(() => expect(selected('Maximum travel distance', '3 km')).toBeDisabled());
  });
  it('shows the terminal screen when the room expires during submit (AC-07.1)', async () => {
    await open();
    fillRequired();
    server.use(
      http.post(`${criteriaUrl}/submit`, () =>
        HttpResponse.json({ error: { code: 'ROOM_EXPIRED', message: 'secret' } }, { status: 410 }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByRole('heading', { name: 'Room expired' });
    expect(screen.queryByRole('button', { name: 'Submit Criteria' })).not.toBeInTheDocument();
    expect(screen.queryByText('secret')).not.toBeInTheDocument();
  });
  it('keeps a server-reported lock even if the follow-up recovery is unavailable', async () => {
    await open();
    fillRequired();
    server.use(
      http.post(`${criteriaUrl}/submit`, () => {
        server.use(
          http.get(`${env.apiUrl}/api/v1/rooms/${code}/context/state`, () => HttpResponse.error()),
        );
        return HttpResponse.json(
          { error: { code: 'CRITERIA_LOCKED', message: 'secret' } },
          { status: 409 },
        );
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByText('Criteria are locked because generation has started.');
    await screen.findByText(
      'Could not connect. Please check your internet connection and try again.',
    );
    expect(selected('Maximum travel distance', '3 km')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Submit Criteria' })).not.toBeInTheDocument();
  });
  it('unlocks the form when a later recovery shows collection again (failed generation)', async () => {
    await open();
    fillRequired();
    server.use(
      http.post(`${criteriaUrl}/submit`, () => {
        server.use(
          http.get(`${env.apiUrl}/api/v1/rooms/${code}/context/state`, () => HttpResponse.error(), {
            once: true,
          }),
        );
        return HttpResponse.json(
          { error: { code: 'CRITERIA_LOCKED', message: 'secret' } },
          { status: 409 },
        );
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByText('Criteria are locked because generation has started.');
    act(() => {
      const current = useContextStore.getState();
      current.recover(current.scope!, structuredClone(current.state!));
    });
    expect(
      screen.queryByText('Criteria are locked because generation has started.'),
    ).not.toBeInTheDocument();
    expect(selected('Maximum travel distance', '5 km')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Submit Criteria' })).toBeEnabled();
  });
  it('enables Save Draft only for a local change, so it never revokes a submission by itself', async () => {
    await open();
    expect(screen.getByRole('button', { name: 'Save Draft' })).toBeDisabled();
    expect(await getMyCriteria(code, token)).toBeNull();
    fillRequired();
    fireEvent.click(screen.getByRole('button', { name: 'Submit Criteria' }));
    await screen.findByRole('heading', { name: 'Group completion' });
    fireEvent.click(screen.getByRole('link', { name: 'Edit My Criteria' }));
    await screen.findByRole('button', { name: 'Submit Criteria' });
    expect(screen.getByRole('button', { name: 'Save Draft' })).toBeDisabled();
    expect((await getMyCriteria(code, token))?.status).toBe('SUBMITTED');
  });
  it('retries loading options and preserves the recovered draft', async () => {
    await saveCriteriaDraft(code, token, criteriaInput);
    server.use(
      http.get(`${env.apiUrl}/api/v1/context/options`, () => HttpResponse.error(), { once: true }),
    );
    const router = createMemoryRouter(routes, { initialEntries: [`/room/${code}/criteria`] });
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry Choices' }));
    await screen.findByRole('button', { name: 'Submit Criteria' });
    expect(selected('Maximum travel distance', '3 km')).toBeChecked();
  });
});

describe('E4-T27 copy previous criteria opt-in', () => {
  const copyUrl = `${criteriaUrl}/copy-previous`;
  const copied = { ...criteriaFixture(), status: 'DRAFT' as const, version: 1 };
  function offer(canCopy: boolean) {
    server.use(
      http.get(criteriaUrl, () =>
        HttpResponse.json({ criteria: null, canCopyPreviousCriteria: canCopy }),
      ),
    );
  }
  it('is hidden when the server does not offer the copy', async () => {
    offer(false);
    await open();
    expect(screen.queryByLabelText('Use my previous criteria')).not.toBeInTheDocument();
  });
  it('is off by default, copies on opt-in and loads the draft without submitting', async () => {
    offer(true);
    const post = vi.fn(() => HttpResponse.json({ criteria: copied }));
    server.use(http.post(copyUrl, post));
    await open();
    const option = await screen.findByLabelText('Use my previous criteria');
    expect(option).not.toBeChecked();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(option);
    await screen.findByText(/Previous criteria loaded as a draft/);
    expect(post).toHaveBeenCalledTimes(1);
    expect(option).toBeChecked();
    expect(selected('Maximum travel distance', '3 km')).toBeChecked();
    expect(screen.getByRole('button', { name: 'Submit Criteria' })).toBeEnabled();
    expect(screen.queryByRole('heading', { name: 'Group completion' })).not.toBeInTheDocument();
  });
  it('shows the server reason and blocks the option when there is nothing to copy', async () => {
    offer(true);
    server.use(
      http.post(copyUrl, () =>
        HttpResponse.json(
          { error: { code: 'NO_PREVIOUS_CRITERIA', message: 'none' } },
          { status: 409 },
        ),
      ),
    );
    await open();
    fireEvent.click(await screen.findByLabelText('Use my previous criteria'));
    await screen.findByText('There are no previous submitted criteria to copy.');
    expect(screen.getByLabelText('Use my previous criteria')).toBeDisabled();
  });
  it('never replaces already submitted criteria and shows CRITERIA_ALREADY_SUBMITTED', async () => {
    offer(true);
    server.use(
      http.post(copyUrl, () =>
        HttpResponse.json(
          { error: { code: 'CRITERIA_ALREADY_SUBMITTED', message: 'submitted' } },
          { status: 409 },
        ),
      ),
    );
    await open();
    fireEvent.click(await screen.findByLabelText('Use my previous criteria'));
    await screen.findByText('Your criteria are already submitted, so a copy cannot replace them.');
    expect(screen.getByLabelText('Use my previous criteria')).toBeDisabled();
  });
});
