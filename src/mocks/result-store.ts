import { mockVotingId, mockVotingRoundId } from './voting-store';
import type { RoundResultDto } from '../api/result-schemas';
import type { ContextStateDto } from '../api/types';
import { mockContextStore } from './context-store';
import { MockApiError } from './room-store';

export const MOCK_RESULT_EVENT = 'swipeat:mock:result-changed';
type Scenario =
  'voting' | 'finalizing' | 'direct' | 'tie' | 'all-pass' | 'forced' | 'forced-no-positive';

const scenarios = new Map<
  string,
  { scenario: Scenario | null; version: number; acceptedCount?: number; roundId?: string }
>();

export function setMockResult(roomCode: string, scenario: Scenario | null, acceptedCount?: number) {
  const code = roomCode.toUpperCase();
  const version = (scenarios.get(code)?.version ?? 0) + 1;
  scenarios.set(code, { scenario, version, acceptedCount });
  window.dispatchEvent(new CustomEvent(MOCK_RESULT_EVENT, { detail: code }));
}

export function mockResultRoundSnapshot(
  roomCode: string,
  token: string | null,
  state: ContextStateDto,
) {
  if (!state.round) return null;
  const { code, lobby } = mockContextStore.access(roomCode, token);
  return {
    ...state.round,
    roundId: mockVotingRoundId(
      code,
      lobby.room.createdAt,
      state.round.roundNo,
      state.round.startedAt,
    ),
    roomStateVersion: 0,
  };
}

export function mockResultState(roomCode: string, token: string | null, state: ContextStateDto) {
  const configured = scenarios.get(roomCode.toUpperCase());
  if (!configured?.scenario || !state.round) return null;
  const round = mockContextStore.access(roomCode, token).round;
  if (!round?.deck) return null;
  const { scenario, version: roomStateVersion } = configured;
  const roundId = mockResultRoundSnapshot(roomCode, token, state)!.roundId;
  if (configured.roundId && configured.roundId !== roundId) return null;
  configured.roundId = roundId;
  if (scenario === 'voting' || scenario === 'finalizing') {
    const phase = scenario === 'voting' ? 'VOTING' : 'FINALIZING';
    const roundDto = { ...state.round, roundId, roomStateVersion, phase } as const;
    const includedCount = round.members.length;
    const acceptedCount = Math.min(configured.acceptedCount ?? 2, includedCount);
    const pendingCount = includedCount - acceptedCount;
    return {
      result: { roundId, roomStateVersion, phase },
      context: {
        ...state,
        round: roundDto,
        status: state.status && { ...state.status, round: roundDto },
        epic4: {
          resultPresentation: null,
          votingProgress:
            phase === 'VOTING' ? { includedCount, acceptedCount, pendingCount } : null,
          hostActions:
            phase === 'VOTING' && state.me.role === 'HOST'
              ? {
                  canForceFinish: acceptedCount >= 2 && pendingCount >= 1,
                  canAbandon: acceptedCount <= 1 && pendingCount >= 1,
                }
              : null,
          rematchRequest: null,
        },
      },
    };
  }
  const deckId = mockVotingId(`${roundId}:deck`);
  const forced = scenario === 'forced' || scenario === 'forced-no-positive';
  const noPositive = scenario === 'all-pass' || scenario === 'forced-no-positive';
  const tiedPlaces = scenario === 'tie' ? round.deck.places.slice(0, 2) : [];
  if (scenario === 'tie' && tiedPlaces.length < 2) throw new MockApiError('DECK_INVALID', 409);
  const winnerPlace = noPositive ? null : (round.deck.places[0] ?? null);
  const result: RoundResultDto = {
    roundId,
    deckId,
    roomStateVersion,
    resultId: `${roundId}:result:${roomStateVersion}`,
    phase: noPositive ? 'NO_POSITIVE' : 'RESOLVED',
    trigger: forced ? 'HOST_FORCE_FINISH' : 'ALL_SUBMITTED',
    method: noPositive ? 'NONE' : scenario === 'tie' ? 'ROULETTE' : 'DIRECT_SCORE',
    includedVoterCount: round.members.length,
    acceptedVoterCount: forced ? (configured.acceptedCount ?? 2) : round.members.length,
    winnerPlaceId: winnerPlace?.placeId ?? null,
    winnerPlaceSnapshotRef: winnerPlace ? `${deckId}/${winnerPlace.placeId}` : null,
    tiedTopPlaceIds: tiedPlaces.map((place) => place.placeId),
  };
  const roundDto = { ...state.round, roundId, roomStateVersion, phase: result.phase };
  const context: ContextStateDto = {
    ...state,
    round: roundDto,
    status: state.status && { ...state.status, round: roundDto },
    epic4: {
      resultPresentation: { winnerPlace, tiedPlaces },
      votingProgress: null,
      hostActions: null,
      rematchRequest: null,
    },
  };
  return { result, context };
}
