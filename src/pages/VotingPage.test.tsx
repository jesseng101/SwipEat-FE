import type * as Environment from '../config/env';
vi.mock('../config/env', async (original) => {
  const actual = await original<typeof Environment>();
  return { env: { ...actual.env, enableEpic3Voting: true } };
});
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as VotingRealtime from '../lib/voting-realtime';
import type * as ContextRealtime from '../lib/context-realtime';
import { routes } from '../routes';
import { saveSession } from '../lib/session';
import { startContext, submitCriteria, generateDeck, getContextState } from '../api/context';
import { getVoting, submitBallot } from '../api/voting';
import { mockContextStore } from '../mocks/context-store';
import { mockRoomStore } from '../mocks/room-store';
import { mockVotingStore } from '../mocks/voting-store';
import { criteriaInput } from '../test/context-fixtures';
import { ballotBody } from '../test/voting-fixtures';
import { useVotingStore } from '../stores/voting';
import { http, HttpResponse } from 'msw';
import { server } from '../mocks/server';
import { env } from '../config/env';
import { votingEntry } from '../test/voting-fixtures';
import { voteDraftKey } from '../lib/vote-draft';
vi.mock('../lib/lobby-realtime', () => ({ watchLobby: vi.fn(() => () => {}) }));
vi.mock('../lib/voting-realtime', async (original) => {
  const actual = await original<typeof VotingRealtime>();
  return {
    ...actual,
    watchVoting: (options: Parameters<typeof actual.watchVoting>[0]) =>
      actual.watchVoting({ ...options, useMock: true }),
  };
});
vi.mock('../lib/context-realtime', async (original) => {
  const actual = await original<typeof ContextRealtime>();
  return {
    ...actual,
    watchContext: (options: Parameters<typeof actual.watchContext>[0]) =>
      actual.watchContext({ ...options, useMock: true }),
  };
});
import { mockNativeDialog } from '../test/native-dialog';
mockNativeDialog();
const code = 'FIVE00',
  token = 'mock-token-FIVE00-1';
// The deck ignores a second choice within 300 ms (AC-03.4). These tests step through cards faster
// than a person can, so give them a clock that moves on between reads.
let clock = 0;
let dateNow: ReturnType<typeof vi.spyOn> | null = null;
afterEach(() => dateNow?.mockRestore());
beforeEach(async () => {
  clock = Date.now();
  dateNow = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 400));
  localStorage.clear();
  mockRoomStore.reset();
  mockContextStore.reset();
  mockVotingStore.reset();
  useVotingStore.getState().reset();
  const state = await startContext(code, token);
  saveSession(code, { participantId: state.me.participantId, participantToken: token });
});
async function ready() {
  await Promise.all(
    [1, 2, 3].map((n) => submitCriteria(code, `mock-token-${code}-${n}`, criteriaInput)),
  );
  await generateDeck(code, token, { proceedWithSubmittedOnly: true });
}
function open(path = `/room/${code}/vote`) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(<RouterProvider router={router} />);
  return { ...view, router };
}
describe('T03 vote route shells and Epic 2 handoff', () => {
  it('T17 focuses and announces a voting eligibility terminal state', async () => {
    await ready();
    open();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    act(() =>
      useVotingStore.getState().terminate(useVotingStore.getState().scope!, 'ELIGIBILITY_LOST'),
    );
    expect(screen.getByRole('heading', { name: 'Voting has ended' })).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('no longer eligible');
    expect(screen.queryByTestId('swipe-deck')).not.toBeInTheDocument();
  });
  it('T13 sends only after explicit Confirm and renders locked Submitted after acceptance', async () => {
    await ready();
    mockVotingStore.configure(code, { size: 1 });
    open();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
    fireEvent.click(screen.getByTestId('swipe-pass'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit Vote' }));
    expect(mockVotingStore.mine(code, token).myStatus).toBe('PENDING');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Submit Vote' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Submit Vote' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Submit' }));
    await screen.findByRole('heading', { name: 'Vote submitted' });
    expect(mockVotingStore.mine(code, token).myStatus).toBe('SUBMITTED');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit Vote' })).not.toBeInTheDocument();
  });
  it('T13 network failure keeps Review locked and Check Status never sends a second ballot', async () => {
    await ready();
    mockVotingStore.configure(code, { size: 1 });
    open();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
    const posts = vi.fn();
    server.use(
      http.post(`${env.apiUrl}/api/v1/rooms/${code}/voting/ballot`, () => {
        posts();
        return HttpResponse.error();
      }),
    );
    fireEvent.click(screen.getByTestId('swipe-like'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit Vote' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Submit' }));
    await screen.findByRole('button', { name: 'Check Status' });
    expect(screen.getAllByRole('button', { name: /^Super Like / })[0]).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Check Status' }));
    await waitFor(() => expect(useVotingStore.getState().checkingSubmission).toBe(false));
    expect(posts).toHaveBeenCalledTimes(1);
    expect(useVotingStore.getState().phase).toBe('UNCONFIRMED');
  });

  it('T12 persists toggles/Super Like, restores Review and sends no ballot when opening/cancelling confirmation', async () => {
    await ready();
    mockVotingStore.configure(code, { size: 12 });
    const view = open();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
    const entry = useVotingStore.getState().entry!;
    const posts = vi.fn();
    server.use(
      http.post(`${env.apiUrl}/api/v1/rooms/${code}/voting/ballot`, () => {
        posts();
        return undefined;
      }),
    );
    for (let i = 0; i < entry.places.length; i++) fireEvent.click(screen.getByTestId('swipe-pass'));
    const name = entry.places[0]!.name;
    fireEvent.click(screen.getByRole('button', { name: `Like ${name}` }));
    expect(screen.getByTestId('vote-announcement')).toHaveTextContent('moved to Liked');
    fireEvent.click(screen.getByRole('button', { name: `Super Like ${name}` }));
    const key = voteDraftKey(entry.me.participantId, entry.roundId);
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
      superLikePlaceId: entry.places[0]!.placeId,
      phase: 'REVIEW',
    });
    view.unmount();
    open();
    await screen.findByRole('heading', { name: 'Review your choices' });
    await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
    expect(screen.getByRole('button', { name: `Super Like ${name}` })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit Vote' }));
    expect(useVotingStore.getState().phase).toBe('CONFIRM');
    expect(screen.getByRole('dialog', { name: 'Submit your final vote?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Like ${name}` })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Submit Vote' })).toBeEnabled();
    expect(posts).not.toHaveBeenCalled();
  });
  it('T12 keeps known unconfirmed submission choices non-editable', async () => {
    await ready();
    open();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
    act(() => {
      for (const p of useVotingStore.getState().entry!.places)
        useVotingStore.getState().choose(p.placeId, 'LIKE');
      const state = useVotingStore.getState();
      state.confirm();
      state.submitting();
      state.submitFailed(state.scope!, 'SUBMISSION_UNCONFIRMED');
    });
    expect(screen.queryByRole('button', { name: 'Submit Vote' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check Status' })).toBeEnabled();
    expect(screen.getAllByRole('button', { name: /^Super Like / })[0]).toBeDisabled();
  });
  it.each([1, 12, 20] as const)(
    'evaluates an actual %i-card deck and persists Review with no ballot POST',
    async (size) => {
      await ready();
      mockVotingStore.configure(code, { size });
      const posts = vi.fn();
      server.use(
        http.post(`${env.apiUrl}/api/v1/rooms/${code}/voting/ballot`, () => {
          posts();
          return undefined;
        }),
      );
      open();
      await screen.findByRole('heading', { name: 'Evaluate places' });
      await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
      for (let i = 0; i < size; i++) {
        expect(screen.getByText(`Card ${i + 1} of ${size}`)).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('swipe-pass'));
      }
      expect(screen.getByRole('heading', { name: 'Review your choices' })).toHaveFocus();
      expect(screen.queryByTestId('swipe-undo')).not.toBeInTheDocument();
      const state = useVotingStore.getState();
      const draft = JSON.parse(
        localStorage.getItem(voteDraftKey(state.scope!.participantId, state.entry!.roundId))!,
      );
      expect(draft).toMatchObject({ cursor: size, phase: 'REVIEW', lastAction: null });
      expect(screen.getByTestId('vote-announcement')).toHaveTextContent(
        'All places evaluated. Review your choices.',
      );
      expect(posts).not.toHaveBeenCalled();
    },
  );
  it('restores cursor and one-step Undo after unmount/remount without losing focus on the next card', async () => {
    await ready();
    const view = open();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
    const like = screen.getByTestId('swipe-like');
    like.focus();
    fireEvent.keyDown(like, { key: 'ArrowRight' });
    expect(screen.getByText('Card 2 of 20')).toBeInTheDocument();
    expect(like).toHaveFocus();
    expect(screen.getByTestId('vote-announcement')).toHaveTextContent('Liked');
    view.unmount();
    open();
    await screen.findByText('Card 2 of 20');
    await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
    expect(screen.getByTestId('swipe-undo')).toBeEnabled();
    fireEvent.click(screen.getByTestId('swipe-undo'));
    expect(screen.getByText('Card 1 of 20')).toBeInTheDocument();
    expect(screen.getByTestId('swipe-undo')).toBeDisabled();
  });
  it('warns about failed draft storage while allowing voting in memory', async () => {
    await ready();
    const set = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key.startsWith('swipeat:vote-draft:')) throw new Error('quota');
      set(key, value);
    });
    try {
      open();
      await screen.findByRole('heading', { name: 'Evaluate places' });
      await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
      fireEvent.click(screen.getByTestId('swipe-like'));
      expect(screen.getByRole('alert')).toHaveTextContent('refreshing may lose unsent choices');
      expect(screen.getByText('Card 2 of 20')).toBeInTheDocument();
      expect(screen.getByTestId('swipe-pass')).toBeEnabled();
    } finally {
      spy.mockRestore();
    }
  });
  it('leaves the Submitting shell after an unconfirmed submit without losing local choices', async () => {
    await ready();
    open();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
    act(() => {
      const store = useVotingStore.getState();
      for (const p of store.entry!.places) store.choose(p.placeId, 'PASS');
      store.confirm();
      store.submitting();
    });
    expect(screen.getByRole('heading', { name: 'Submitting your vote…' })).toBeInTheDocument();
    act(() => {
      const store = useVotingStore.getState();
      store.submitFailed(store.scope!, 'SUBMISSION_UNCONFIRMED');
    });
    expect(screen.getByRole('heading', { name: 'Submission not confirmed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check Status' })).toBeEnabled();
    expect(screen.getByText(/Your submission has not been confirmed/)).toBeInTheDocument();
    expect(Object.keys(useVotingStore.getState().choices)).toHaveLength(20);
    expect(mockVotingStore.mine(code, token).myStatus).toBe('PENDING');
  });
  it('keeps the deployed deck, demo notice and eligible list when the feature is disabled', async () => {
    await ready();
    env.enableEpic3Voting = false;
    const state = await getContextState(code, token);
    state.deck!.places[0]!.metadataSource = 'TEAM_SEED';
    const reads = vi.fn();
    server.use(
      http.get(`${env.apiUrl}/api/v1/rooms/${code}/context/state`, () => HttpResponse.json(state)),
      http.get(`${env.apiUrl}/api/v1/rooms/${code}/voting`, () => {
        reads();
        return HttpResponse.error();
      }),
    );
    try {
      const { router } = open();
      await screen.findByRole('heading', { name: 'Master Deck is ready' });
      expect(router.state.location.pathname).toBe(`/room/${code}/deck`);
      expect(
        screen.getByRole('list', { name: 'Eligible places in deck order' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('complementary', { name: 'Demo data notice' })).toBeInTheDocument();
      expect(reads).not.toHaveBeenCalled();
    } finally {
      env.enableEpic3Voting = true;
    }
  });
  it('shows a non-blocking background error while preserving the active screen', async () => {
    await ready();
    open();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
    act(() => useVotingStore.getState().fail(useVotingStore.getState().scope!, 'NETWORK_ERROR'));
    expect(screen.getByRole('heading', { name: 'Evaluate places' })).toBeInTheDocument();
    expect(screen.getByText(/Could not connect/)).toBeInTheDocument();
    expect(useVotingStore.getState().choices).toEqual({});
    expect(
      screen.queryByRole('heading', { name: 'Unable to load voting' }),
    ).not.toBeInTheDocument();
  });
  it('does not render an inherited same-room snapshot while the new observer recovers', async () => {
    await ready();
    const inherited = { roomCode: code, participantId: votingEntry().me.participantId };
    const old = votingEntry();
    old.roster[0]!.displayName = 'Previous private session';
    useVotingStore.getState().activate(inherited);
    useVotingStore.getState().recover(inherited, old);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(
        `${env.apiUrl}/api/v1/rooms/${code}/voting`,
        async () => {
          await gate;
          return undefined;
        },
        { once: true },
      ),
    );
    open();
    expect(screen.queryByText('Previous private session')).not.toBeInTheDocument();
    release();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    expect(screen.queryByText('Previous private session')).not.toBeInTheDocument();
  });
  it('automatically enters voting after generation with no extra Host action', async () => {
    await ready();
    const { router } = open(`/room/${code}/deck`);
    await screen.findByRole('heading', { name: 'Evaluate places' });
    expect(router.state.location.pathname).toBe(`/room/${code}/vote`);
    expect(screen.getByText('Card 1 of 20')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Participant voting statuses' })).toBeInTheDocument();
  });
  it('keeps local transitions private and renders the submitted shell after authoritative acceptance', async () => {
    await ready();
    open();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
    act(() => {
      for (const p of useVotingStore.getState().entry!.places)
        useVotingStore.getState().choose(p.placeId, 'PASS');
      useVotingStore.getState().confirm();
    });
    expect(screen.getByRole('heading', { name: 'Review your choices' })).toBeInTheDocument();
    expect(mockVotingStore.mine(code, token).myStatus).toBe('PENDING');
    await act(() => submitBallot(code, token, ballotBody(useVotingStore.getState().entry!)));
    await screen.findByRole('heading', { name: 'Vote submitted' });
    expect(useVotingStore.getState().choices).toEqual({});
    expect((await getVoting(code, token)).myStatus).toBe('SUBMITTED');
  });
  it('evaluates through the on-screen controls: Like, Pass, single-step Undo, then Review', async () => {
    await ready();
    open();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
    const places = useVotingStore.getState().entry!.places;

    expect(screen.getByTestId('swipe-undo')).toBeDisabled();
    fireEvent.click(screen.getByTestId('swipe-like'));
    expect(screen.getByText('Card 2 of 20')).toBeInTheDocument();
    expect(useVotingStore.getState().choices[places[0]!.placeId]).toBe('LIKE');

    fireEvent.click(screen.getByTestId('swipe-undo'));
    expect(screen.getByText('Card 1 of 20')).toBeInTheDocument();
    expect(useVotingStore.getState().choices).toEqual({});
    expect(screen.getByTestId('swipe-undo')).toBeDisabled();

    for (const place of places) {
      expect(screen.getByTestId('place-card')).toHaveAttribute('data-place-id', place.placeId);
      fireEvent.click(screen.getByTestId('swipe-pass'));
    }
    expect(screen.getByRole('heading', { name: 'Review your choices' })).toBeInTheDocument();
    expect(screen.queryByTestId('swipe-deck')).not.toBeInTheDocument();
    expect(mockVotingStore.mine(code, token).myStatus).toBe('PENDING');
  });
  it('disables the swipe controls visibly while the round is syncing', async () => {
    await ready();
    open();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    await waitFor(() => expect(useVotingStore.getState().recovering).toBe(false));
    act(() =>
      useVotingStore.getState().setConnection(useVotingStore.getState().scope!, true, false),
    );
    expect(screen.getByText('Reconnecting…')).toBeInTheDocument();
    expect(screen.getByTestId('swipe-like')).toBeDisabled();
    fireEvent.click(screen.getByTestId('swipe-like'));
    expect(useVotingStore.getState().cursor).toBe(0);
  });
  it('shows a safe invalid-deck error and does not create any choices', async () => {
    await ready();
    mockVotingStore.configure(code, { error: 'DECK_INVALID' });
    open();
    await screen.findByRole('heading', { name: 'Unable to load voting' });
    expect(screen.getByRole('heading', { name: 'Unable to load voting' })).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('places could not be loaded');
    expect(useVotingStore.getState().choices).toEqual({});
  });
  it('rejects malformed codes before connecting and clears scoped data on unmount', async () => {
    const view = open('/room/BAD/vote');
    await screen.findByRole('heading', { name: 'Invalid room code' });
    view.unmount();
    await ready();
    const next = open();
    await screen.findByRole('heading', { name: 'Evaluate places' });
    next.unmount();
    expect(useVotingStore.getState().entry).toBeNull();
  });
});
