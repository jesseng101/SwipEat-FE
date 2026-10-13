import { describe, expect, it } from 'vitest';
import { criteriaFixture, deckFixture, stateFixture } from '../test/context-fixtures';
import { contextRoute } from './context-routing';

describe('context recovery routing', () => {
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
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00/deck');
  });
  it('keeps waiting participants and cancelled rounds in the Lobby', () => {
    const state = stateFixture();
    state.me.inRound = false;
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00');
    state.round = null;
    expect(contextRoute('FIVE00', state)).toBe('/room/FIVE00');
  });
});
