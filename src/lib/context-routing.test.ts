import { afterEach, describe, expect, it } from 'vitest';
import { env } from '../config/env';
import { criteriaFixture, deckFixture, stateFixture } from '../test/context-fixtures';
import { contextRoute } from './context-routing';
const originalFlag = env.enableEpic3Voting;
afterEach(() => {
  env.enableEpic3Voting = originalFlag;
});

describe('context recovery routing', () => {
  it('allows explicit public Status for an unsubmitted participant but keeps default recovery', () => {
    const state = stateFixture({ myCriteria: null });
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00/criteria');
    expect(contextRoute('FIVE00', state, false, true)).toBe('/room/FIVE00/status');
    state.me.inRound = false;
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00');
    expect(contextRoute('FIVE00', state, false, true)).toBe('/room/FIVE00/status');
    state.me.role = 'GUEST';
    expect(contextRoute('FIVE00', state, false, true)).toBe('/room/FIVE00');
    state.round = null;
    expect(contextRoute('FIVE00', state, false, true)).toBe('/room/FIVE00');
  });
  it('routes draft, submitted, generating, No Match and deck states', () => {
    const state = stateFixture();
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00/criteria');
    state.myCriteria = criteriaFixture({ status: 'SUBMITTED' });
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00/status');
    expect(contextRoute('FIVE00', state, true)).toBe('/room/FIVE00/criteria');
    state.round!.phase = 'GENERATING';
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00/status');
    expect(contextRoute('FIVE00', state, true)).toBe('/room/FIVE00/criteria');
    state.round!.phase = 'NO_MATCH';
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00/status');
    state.round!.phase = 'DECK_READY';
    state.deck = deckFixture();
    env.enableEpic3Voting = false;
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00/deck');
    env.enableEpic3Voting = true;
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00/vote');
    state.me.inRound = false;
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00');
  });
  it('opens Epic 4 results for waiting members and keeps the voting rollout flag', () => {
    const state = stateFixture();
    state.round!.phase = 'VOTING';
    state.deck = deckFixture();
    env.enableEpic3Voting = false;
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00/deck');
    env.enableEpic3Voting = true;
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00/vote');

    state.me.inRound = false;
    state.deck = null;
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00');
    for (const phase of ['FINALIZING', 'TIE_ROULETTE', 'RESOLVED', 'NO_POSITIVE'] as const) {
      state.round!.phase = phase;
      expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00/result');
    }
  });
  it('keeps waiting participants and cancelled rounds in the Lobby', () => {
    const state = stateFixture();
    state.me.inRound = false;
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00');
    state.round = null;
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00');
  });
});
