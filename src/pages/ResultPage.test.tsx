import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as contextApi from '../api/context';
import * as resultApi from '../api/result';
import type { RoundResultDto } from '../api/result-schemas';
import type { ParticipantRole } from '../api/types';
import { saveSession } from '../lib/session';
import { deckFixture, stateFixture } from '../test/context-fixtures';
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

function show(result: RoundResultDto, role: ParticipantRole = 'GUEST', card = place) {
  const base = stateFixture();
  saveSession(roomCode, { participantId: base.me.participantId, participantToken: 'token_123' });
  vi.spyOn(resultApi, 'getRoundResult').mockResolvedValue(result);
  vi.spyOn(contextApi, 'getContextState').mockResolvedValue({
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
      resultPresentation: { winnerPlace: card, tiedPlaces: [] },
      hostActions: null,
      rematchRequest: null,
      votingProgress: null,
    },
  });
  render(
    <MemoryRouter initialEntries={[`/room/${roomCode}/result`]}>
      <Routes>
        <Route path="/room/:roomCode/result" element={<ResultPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Epic 4 Result page', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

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
    expect(screen.getByRole('button', { name: action })).toBeDisabled();
    expect(screen.queryByTestId('place-card')).not.toBeInTheDocument();
  });

  it('keeps the winner hidden before roulette reveal', async () => {
    show({ ...direct, method: 'ROULETTE', tiedTopPlaceIds: [place.placeId, 'place-2'] });
    expect(await screen.findByText('Tie roulette')).toBeVisible();
    expect(screen.queryByText(place.name)).not.toBeInTheDocument();
    expect(screen.queryByTestId('place-card')).not.toBeInTheDocument();
  });

  it('shows resolving while finalization is pending', async () => {
    show({ roundId: direct.roundId, roomStateVersion: 3, phase: 'TIE_ROULETTE' });
    expect(await screen.findByRole('status')).toHaveTextContent(/resolving/i);
    expect(screen.queryByTestId('place-card')).not.toBeInTheDocument();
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
