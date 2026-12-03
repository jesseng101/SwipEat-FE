import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { contextStateSchema } from '../api/context-schemas';
import * as contextApi from '../api/context';
import * as resultApi from '../api/result';
import type { RoundResultDto } from '../api/result-schemas';
import type { DeckPlaceDto, ParticipantRole } from '../api/types';
import { RoomTransportContext } from '../lib/room-transport';
import type { LobbySocket } from '../lib/socket';
import { saveSession } from '../lib/session';
import { deckFixture, stateFixture } from '../test/context-fixtures';
import { mockNativeDialog } from '../test/native-dialog';
import { ResultPage } from './ResultPage';

const roomCode = 'FIVE00';
const place = deckFixture().places[0]!;
const direct = {
  roundId: 'round-1',
  deckId: 'deck-1',
  roomStateVersion: 4,
  resultId: 'result-1',
  phase: 'RESOLVED',
  trigger: 'ALL_SUBMITTED',
  method: 'DIRECT_SCORE',
  includedVoterCount: 3,
  acceptedVoterCount: 3,
  winnerPlaceId: place.placeId,
  winnerPlaceSnapshotRef: `deck-1/${place.placeId}`,
  tiedTopPlaceIds: [],
} satisfies RoundResultDto;

function show(
  result: RoundResultDto,
  role: ParticipantRole = 'GUEST',
  card = place,
  exclusionCount?: number,
  tiedPlaces: DeckPlaceDto[] = [],
) {
  const listeners = new Map<string, (payload: unknown) => void>();
  const socket = {
    connected: true,
    on: vi.fn((event: string, fn: (payload: unknown) => void) => listeners.set(event, fn)),
    off: vi.fn((event: string) => listeners.delete(event)),
  } as unknown as LobbySocket;
  const transport = { socketFor: () => socket, isReconnecting: () => false, disconnect: vi.fn() };
  const base = stateFixture();
  saveSession(roomCode, { participantId: base.me.participantId, participantToken: 'token_123' });
  const resultRead = vi.spyOn(resultApi, 'getRoundResult').mockResolvedValue(result);
  const initial = {
    ...base,
    round: {
      ...base.round!,
      roundId: result.roundId,
      roomStateVersion: result.roomStateVersion,
      phase: result.phase,
    },
    me: { ...base.me, role, inRound: false, waitingReason: 'JOINED_DURING_ROUND' },
    myCriteria: null,
    deck: null,
    epic4: {
      resultPresentation: { winnerPlace: card, tiedPlaces },
      hostActions: null,
      rematchRequest: null,
      rematchExcludedPlaceCount: exclusionCount,
      votingProgress: null,
    },
  } satisfies Awaited<ReturnType<typeof contextApi.getContextState>>;
  // Exercise the real response parser for the Host-outside-roster case.
  const contextRead = vi.spyOn(contextApi, 'getContextState').mockResolvedValue(
    exclusionCount === undefined
      ? initial
      : contextStateSchema.parse({
          ...initial,
          status: { ...base.status!, round: initial.round, participants: [] },
        }),
  );
  const rendered = render(
    <MemoryRouter initialEntries={[`/room/${roomCode}/result`]}>
      <RoomTransportContext.Provider value={transport}>
        <Routes>
          <Route path="/room/:roomCode/result" element={<ResultPage />} />
          <Route path="/room/:roomCode/criteria" element={<h1>New Criteria</h1>} />
          <Route path="/room/:roomCode" element={<h1>Lobby</h1>} />
        </Routes>
      </RoomTransportContext.Provider>
    </MemoryRouter>,
  );
  return { listeners, contextRead, resultRead, unmount: rendered.unmount };
}

describe('Epic 4 Result page', () => {
  mockNativeDialog();
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows the exact exclusion count to a Host without access to the previous deck', async () => {
    show(direct, 'HOST', place, 7);
    fireEvent.click(await screen.findByRole('button', { name: 'Start New Round' }));
    expect(screen.getByRole('dialog')).toHaveTextContent(
      '7 places from the last round will be excluded.',
    );
  });

  it('moves focus to the result heading once the outcome is committed (NFR-07)', async () => {
    show(direct);
    const heading = await screen.findByRole('heading', { name: 'Winning venue' });
    expect(heading).toHaveFocus();
    expect(screen.getByText('Result ready')).toHaveAttribute('role', 'status');
  });

  it('wraps long venue names without omitting accessible text badges on Result', async () => {
    const longPlace: DeckPlaceDto = {
      ...place,
      name: 'Supercalifragilisticexpialidocious Restaurant With An Extraordinarily Long Unbroken VenueTitleFor375pxCheck',
    };
    show({ ...direct, winnerPlaceId: longPlace.placeId }, 'GUEST', longPlace);
    const nameHeading = await screen.findByRole('heading', { name: longPlace.name });
    expect(nameHeading).toHaveClass('wrap-anywhere');
    expect(screen.getByText('Everyone voted')).toBeVisible();
    expect(screen.getByText('Top score')).toBeVisible();
  });

  it('describes the rematch dialog, closes it with Escape and returns focus to its trigger', async () => {
    show(direct, 'HOST', place, 7);
    const trigger = await screen.findByRole('button', { name: 'Start New Round' });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleDescription('The room and its current members stay the same.');
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('shows the locked snapshot to a waiting member without a deck', async () => {
    show(direct);
    expect(await screen.findByRole('heading', { name: place.name })).toBeVisible();
    expect(screen.getByText('Everyone voted')).toBeVisible();
    expect(screen.getByText('Top score')).toBeVisible();
    expect(screen.getByText('Counted 3 of 3 votes')).toBeVisible();
    expect(screen.queryByTestId('place-progress')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: place.name })).toHaveAttribute('src', place.photoUrl);
  });

  it('labels the forced result without displaying individual votes', async () => {
    show({ ...direct, trigger: 'HOST_FORCE_FINISH', acceptedVoterCount: 2 });
    expect(await screen.findByText('Host finished early')).toBeVisible();
    expect(screen.getByText('Counted 2 of 3 votes')).toBeVisible();
    expect(screen.getByText('Only submitted votes were counted.')).toBeVisible();
    expect(screen.queryByText(/pending participant|super like/i)).not.toBeInTheDocument();
  });

  it.each([
    ['HOST', 'Start New Round'],
    ['GUEST', 'Request Rematch'],
  ] as const)('shows No Positive and the %s Rematch entry point', async (role, action) => {
    show(
      {
        ...direct,
        phase: 'NO_POSITIVE',
        method: 'NONE',
        winnerPlaceId: null,
        winnerPlaceSnapshotRef: null,
      },
      role,
    );
    expect(await screen.findByRole('heading', { name: 'No venue received a Like' })).toBeVisible();
    expect(screen.getByText('No winner')).toBeVisible();
    expect(screen.getByRole('button', { name: action })).toBeEnabled();
    expect(screen.queryByTestId('place-card')).not.toBeInTheDocument();
  });

  it('keeps the winner hidden before roulette reveal', async () => {
    show({ ...direct, method: 'ROULETTE', tiedTopPlaceIds: [place.placeId, 'place-2'] });
    expect(await screen.findByText('Tie roulette')).toBeVisible();
    expect(screen.queryByText(place.name)).not.toBeInTheDocument();
    expect(screen.queryByTestId('place-card')).not.toBeInTheDocument();
  });

  it('reveals rematch controls after roulette reveal and when reopening a resolved roulette result', async () => {
    const secondPlace: DeckPlaceDto = { ...place, placeId: 'place-2', name: 'Second Place' };
    const rouletteResult: RoundResultDto = {
      ...direct,
      method: 'ROULETTE',
      tiedTopPlaceIds: [place.placeId, secondPlace.placeId],
    };

    const first = show(rouletteResult, 'HOST', place, 5, [place, secondPlace]);
    const skipButton = await screen.findByRole('button', { name: 'Skip animation' });
    expect(screen.queryByRole('button', { name: 'Start New Round' })).not.toBeInTheDocument();

    fireEvent.click(skipButton);
    expect(await screen.findByRole('heading', { name: place.name })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Start New Round' })).toBeEnabled();

    first.unmount();
    show(rouletteResult, 'HOST', place, 5, [place, secondPlace]);
    expect(await screen.findByRole('heading', { name: place.name })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Skip animation' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start New Round' })).toBeEnabled();
  });

  it('shows resolving while finalization is pending', async () => {
    show({ roundId: direct.roundId, roomStateVersion: 3, phase: 'TIE_ROULETTE' });
    expect(await screen.findByRole('status')).toHaveTextContent(/resolving/i);
    expect(screen.queryByTestId('place-card')).not.toBeInTheDocument();
  });

  it('sends a previously waiting member to criteria when the new round includes them', async () => {
    const { listeners, contextRead, resultRead } = show(direct);
    expect(await screen.findByRole('heading', { name: 'Winning venue' })).toBeVisible();
    const context = stateFixture({ myCriteria: null });
    const round = {
      ...context.round!,
      phase: 'COLLECTING' as const,
      roundId: 'round-2',
      previousRoundId: direct.roundId,
      roomStateVersion: 5,
    };
    resultRead.mockResolvedValue({
      roundId: round.roundId,
      roomStateVersion: 5,
      phase: 'COLLECTING',
    });
    contextRead.mockResolvedValue({ ...context, round });
    act(() => listeners.get('context:started')?.({ status: { round } }));
    expect(await screen.findByRole('heading', { name: 'New Criteria' })).toBeVisible();
  });

  it('offers recovery for a snapshot that does not match the committed winner', async () => {
    show(direct, 'GUEST', { ...place, placeId: 'another-place' });
    expect(
      await screen.findByRole('heading', { name: 'Unable to load the winning place' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.queryByTestId('place-card')).not.toBeInTheDocument();
  });
});
