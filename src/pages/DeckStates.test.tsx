import type * as Environment from '../config/env';
vi.mock('../config/env', async (original) => {
  const actual = await original<typeof Environment>();
  return { env: { ...actual.env, enableEpic3Voting: true } };
});
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  generateDeck,
  getContextState,
  saveCriteriaDraft,
  startContext,
  submitCriteria,
} from '../api/context';
import { joinRoom } from '../api/rooms';
import { env } from '../config/env';
import type { CriteriaInput } from '../api/types';
import type * as ContextRealtime from '../lib/context-realtime';
import type * as VotingRealtime from '../lib/voting-realtime';
import { saveSession } from '../lib/session';
import { mockContextStore, type MockGeneration } from '../mocks/context-store';
import { mockRoomStore } from '../mocks/room-store';
import { server } from '../mocks/server';
import { routes } from '../routes';
import { useContextStore } from '../stores/context';
import { getVoting } from '../api/voting';
import { useVotingStore } from '../stores/voting';
import { ContextPage } from './ContextPage';
import { criteriaInput, deckFixture } from '../test/context-fixtures';

vi.mock('../lib/lobby-realtime', () => ({ watchLobby: vi.fn(() => () => {}) }));
vi.mock('../lib/context-realtime', async (original) => {
  const actual = await original<typeof ContextRealtime>();
  return {
    ...actual,
    watchContext: (options: Parameters<typeof actual.watchContext>[0]) =>
      actual.watchContext({ ...options, useMock: true }),
  };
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
const stateUrl = `${env.apiUrl}/api/v1/rooms/${code}/context/state`;
beforeEach(async () => {
  localStorage.clear();
  mockRoomStore.reset();
  mockContextStore.reset();
  useContextStore.getState().reset();
  await startContext(code, token());
  await Promise.all([1, 2, 3, 4, 5].map((n) => submitCriteria(code, token(n), criteriaInput)));
});
async function open(n = 1, path = `/room/${code}/status?view=true`) {
  const own = await getContextState(code, token(n));
  saveSession(code, { participantId: own.me.participantId, participantToken: token(n) });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  await waitFor(() => expect(useContextStore.getState().state).not.toBeNull());
  await waitFor(() => expect(useContextStore.getState().recovering).toBe(false));
  return router;
}
async function begin() {
  const result = await mockRoomStore.run(() =>
    mockContextStore.run(() => mockContextStore.beginGenerate(code, token(), {})),
  );
  if ('existing' in result) throw new Error('Expected a new generation');
  return result;
}
async function finish(job: MockGeneration, failure?: 'GENERATION_FAILED' | 'NO_MATCHING_PLACES') {
  return mockRoomStore.run(() =>
    mockContextStore.run(() => mockContextStore.finishGenerate(code, job, failure)),
  );
}

describe('T14 generation, deck ready and no-match states', () => {
  it.each([1, 2])(
    'restores generating feedback and locked controls for participant %s',
    async (n) => {
      await begin();
      await open(n, `/room/${code}/deck`);
      await screen.findByRole('heading', { name: 'Generating Master Deck' });
      expect(screen.getByText('Preparing your shared deck…')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit My Criteria' })).toBeDisabled();
      expect(screen.queryByRole('button', { name: 'Cancel Round' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Edit My Criteria' })).not.toBeInTheDocument();
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      if (n === 1) expect(screen.getByRole('button', { name: 'Generating…' })).toBeDisabled();
      else expect(screen.queryByTestId('group-generate')).not.toBeInTheDocument();
    },
  );
  it.each([1, 2])(
    'automatically opens the same ordered deck for participant %s without a Continue click',
    async (n) => {
      const router = await open(n);
      let job!: MockGeneration;
      await act(async () => {
        job = await begin();
      });
      await screen.findByRole('heading', { name: 'Generating Master Deck' });
      await act(() => finish(job));
      await screen.findByRole('heading', { name: 'Evaluate places' });
      expect(router.state.location.pathname).toBe(`/room/${code}/vote`);
      expect(
        screen.queryByRole('button', { name: /Continue to Evaluation/i }),
      ).not.toBeInTheDocument();
      const expected = (await getContextState(code, token(n))).deck!;
      expect(useVotingStore.getState().entry?.places.map((p) => p.placeId)).toEqual(
        expected.places.map((p) => p.placeId),
      );
      expect(screen.getByText(`Card 1 of ${expected.size}`)).toBeInTheDocument();
      expect(screen.queryByText(/score|NO_PREFERENCE|SESAME/)).not.toBeInTheDocument();
    },
  );
  it.each([1, 7, 20])('renders the actual deck size %s on recovery', async (size) => {
    await generateDeck(code, token());
    const state = await getContextState(code, token());
    state.deck = {
      ...deckFixture(),
      size,
      places: Array.from({ length: size }, (_, i) => ({
        ...deckFixture().places[0]!,
        rank: i + 1,
        placeId: `place-${i + 1}`,
        name: `Place ${i + 1}`,
      })),
    };
    const entry = await getVoting(code, token());
    server.use(
      http.get(stateUrl, () => HttpResponse.json(state)),
      http.get(`${env.apiUrl}/api/v1/rooms/${code}/voting`, () =>
        HttpResponse.json({ ...entry, places: state.deck!.places }),
      ),
    );
    await open(1, `/room/${code}/criteria?edit=true`);
    await screen.findByRole('heading', { name: 'Evaluate places' });
    expect(screen.getByText(`Card 1 of ${size}`)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Edit|Review/ })).not.toBeInTheDocument();
  });
  it.each([
    ['seed', ['TEAM_SEED']],
    ['mixed', ['PROVIDER', 'TEAM_SEED']],
    ['provider', ['PROVIDER']],
  ] as const)(
    'shows a demo-data notice only when the %s deck contains TEAM_SEED',
    async (_kind, sources) => {
      await generateDeck(code, token());
      const state = await getContextState(code, token());
      state.deck = {
        ...deckFixture(),
        size: sources.length,
        places: sources.map((metadataSource, i) => ({
          ...deckFixture().places[0]!,
          rank: i + 1,
          placeId: `place-${i + 1}`,
          metadataSource,
        })),
      };
      // Retain coverage of the legacy Epic 2 snapshot component independently;
      // production DECK_READY handoff is now tested above against VotingPage.
      const scope = { roomCode: code, participantId: state.me.participantId };
      useContextStore.getState().activate(scope);
      useContextStore.getState().recover(scope, state);
      render(<ContextPage />);
      await screen.findByRole('heading', { name: 'Master Deck is ready' });
      const notice = screen.queryByRole('complementary', { name: 'Demo data notice' });
      if (sources.some((source) => source === 'TEAM_SEED')) {
        expect(notice).toHaveTextContent(
          'Dietary and allergy information in this deck is fictional',
        );
        expect(notice).toHaveTextContent('Do not use it to make real dining decisions.');
      } else expect(notice).not.toBeInTheDocument();
    },
  );
  it('restores No Match on refresh with unchanged input blocked and Review available', async () => {
    await submitCriteria(code, token(2), { ...criteriaInput, allergies: ['SESAME'] });
    await expect(generateDeck(code, token())).rejects.toMatchObject({ code: 'NO_MATCHING_PLACES' });
    await open();
    await screen.findByRole('heading', { name: 'No matching places' });
    expect(screen.getByText('Mandatory constraints were not relaxed.')).toBeInTheDocument();
    expect(screen.getByText('5 of 5 participants submitted.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry Master Deck generation' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Review My Criteria' })).toBeInTheDocument();
    expect(screen.queryByTestId('deck-ready-page')).not.toBeInTheDocument();
    expect((await getContextState(code, token(2))).myCriteria?.status).toBe('SUBMITTED');
  });
  it('updates No Match after another participant edits, blocks identical resubmission and allows a changed retry', async () => {
    const strict: CriteriaInput = { ...criteriaInput, allergies: ['SESAME'] };
    await submitCriteria(code, token(2), { ...strict, allergies: [...strict.allergies] });
    await expect(generateDeck(code, token())).rejects.toMatchObject({ code: 'NO_MATCHING_PLACES' });
    await open();
    await screen.findByRole('heading', { name: 'No matching places' });
    await act(() => saveCriteriaDraft(code, token(2), strict));
    await screen.findByRole('heading', { name: 'Group completion' });
    expect(screen.getByText('In Progress')).toBeInTheDocument();
    await act(() => submitCriteria(code, token(2), strict));
    await waitFor(() => expect(screen.getByTestId('group-generate')).toBeDisabled());
    await act(() => submitCriteria(code, token(2), criteriaInput));
    await waitFor(() => expect(screen.getByTestId('group-generate')).toBeEnabled());
    fireEvent.click(screen.getByTestId('group-generate'));
    await screen.findByRole('heading', { name: 'Evaluate places' });
  });
  it('lets a Guest review only their own criteria after No Match', async () => {
    await submitCriteria(code, token(2), { ...criteriaInput, radiusKm: 5, allergies: ['SESAME'] });
    await expect(generateDeck(code, token())).rejects.toMatchObject({ code: 'NO_MATCHING_PLACES' });
    const router = await open(2);
    await screen.findByRole('heading', { name: 'No matching places' });
    expect(screen.queryByTestId('group-generate')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel Round' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Review My Criteria' }));
    await screen.findByRole('heading', { name: 'Personal criteria' });
    expect(router.state.location.pathname).toBe(`/room/${code}/criteria`);
    expect(useContextStore.getState().state?.myCriteria?.radiusKm).toBe(5);
    expect(useContextStore.getState().state?.myCriteria?.allergies).toEqual(['SESAME']);
  });
  it('shows technical failure to a Guest without publishing a partial deck or exposing server text', async () => {
    await open(2);
    let job!: MockGeneration;
    await act(async () => {
      job = await begin();
    });
    await screen.findByRole('heading', { name: 'Generating Master Deck' });
    await act(() => finish(job, 'GENERATION_FAILED'));
    await screen.findByRole('heading', { name: 'Could not generate the deck' });
    expect(screen.getByText(/No partial deck was published/)).toBeInTheDocument();
    expect(screen.queryByTestId('group-generate')).not.toBeInTheDocument();
    expect((await getContextState(code, token(2))).myCriteria?.status).toBe('SUBMITTED');
    expect(useContextStore.getState().state?.deck).toBeNull();
  });
  it('distinguishes failure from No Match and retries only once with retained submissions', async () => {
    const job = await begin();
    await finish(job, 'GENERATION_FAILED');
    await open();
    await screen.findByRole('heading', { name: 'Could not generate the deck' });
    expect(screen.queryByRole('heading', { name: 'No matching places' })).not.toBeInTheDocument();
    expect(screen.getByText('5 of 5 participants submitted.')).toBeInTheDocument();
    const writes = vi.fn();
    server.use(
      http.post(generateUrl, () => {
        writes();
        return undefined;
      }),
    );
    const retry = screen.getByRole('button', { name: 'Retry Master Deck generation' });
    fireEvent.click(retry);
    fireEvent.click(retry);
    await screen.findByRole('heading', { name: 'Evaluate places' });
    expect(writes).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole('heading', { name: 'Could not generate the deck' }),
    ).not.toBeInTheDocument();
  });
  it('does not give an excluded Host access to a ready deck', async () => {
    await saveCriteriaDraft(code, token(), criteriaInput);
    await generateDeck(code, token(), { proceedWithSubmittedOnly: true });
    const router = await open();
    await screen.findByText(
      'You are waiting for the next round. Only public group status is shown here.',
    );
    expect(screen.queryByTestId('deck-ready-page')).not.toBeInTheDocument();
    await act(() => router.navigate(`/room/${code}/deck`));
    await screen.findByRole('heading', { name: 'Lobby' });
  });
  it('keeps a late Guest in Lobby when opening a ready deck deep link', async () => {
    await generateDeck(code, token());
    const guest = await joinRoom(code, { nickname: 'Late guest' });
    saveSession(code, {
      participantId: guest.participant.participantId,
      participantToken: guest.participantToken,
    });
    const router = createMemoryRouter(routes, { initialEntries: [`/room/${code}/deck`] });
    render(<RouterProvider router={router} />);
    await screen.findByRole('heading', { name: 'Lobby' });
    expect(router.state.location.pathname).toBe(`/room/${code}`);
    expect(screen.queryByTestId('deck-ready-page')).not.toBeInTheDocument();
  });
  it.each(['ROOM_EXPIRED', 'ROOM_CLOSED'])(
    'shows %s during generation without a deck or automatic Home redirect',
    async (errorCode) => {
      const job = await begin();
      const router = await open();
      await screen.findByRole('heading', { name: 'Generating Master Deck' });
      server.use(
        http.get(stateUrl, () =>
          HttpResponse.json(
            { error: { code: errorCode, message: 'SQL private stack' } },
            { status: 410 },
          ),
        ),
      );
      await act(() => finish(job));
      await screen.findByRole('heading', {
        name: errorCode === 'ROOM_EXPIRED' ? 'Room expired' : 'Room closed',
      });
      expect(router.state.location.pathname).toBe(`/room/${code}/status`);
      expect(screen.queryByText('SQL private stack')).not.toBeInTheDocument();
      expect(screen.queryByTestId('deck-ready-page')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Back to Home' })).toBeInTheDocument();
    },
  );
});
