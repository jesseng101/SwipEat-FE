import { describe, expect, it } from 'vitest';

import { criteriaInput, criteriaFixture, stateFixture } from '../test/context-fixtures';
import { createContextStore } from './context';

describe('private context store', () => {
  it('isolates owners, ignores stale responses and clears private data when switching rooms', () => {
    const store = createContextStore();
    const a = { roomCode: 'FIVE00', participantId: stateFixture().me.participantId };
    store.getState().activate(a);
    store.getState().recover(a, stateFixture());
    const b = { ...a, roomCode: 'AB12CD' };
    store.getState().activate(b);
    store.getState().recover(a, stateFixture());
    expect(store.getState().state).toBeNull();
  });
  it('preserves unsaved changes and signals an update from another tab', () => {
    const store = createContextStore();
    const scope = { roomCode: 'FIVE00', participantId: stateFixture().me.participantId };
    store.getState().activate(scope);
    store.getState().recover(scope, stateFixture());
    store.getState().editDraft({ ...criteriaInput, radiusKm: 5 });
    store
      .getState()
      .recover(scope, stateFixture({ myCriteria: criteriaFixture({ version: 2, radiusKm: 10 }) }));
    expect(store.getState().localDraft?.radiusKm).toBe(5);
    expect(store.getState().conflict?.version).toBe(2);
    store.getState().recover(scope, stateFixture({ myCriteria: criteriaFixture({ version: 1 }) }));
    expect(store.getState().state?.myCriteria?.version).toBe(2);
    store.getState().recover(scope, stateFixture({ myCriteria: null }));
    expect(store.getState().state?.myCriteria?.version).toBe(2);
    store.getState().acceptServerCriteria();
    expect(store.getState().localDraft).toBeNull();
  });
  it('resets version and local changes for a new round, ignoring an older round', () => {
    const store = createContextStore();
    const scope = { roomCode: 'FIVE00', participantId: stateFixture().me.participantId };
    store.getState().activate(scope);
    store.getState().recover(scope, stateFixture({ myCriteria: criteriaFixture({ version: 9 }) }));
    store.getState().editDraft(criteriaInput);
    const next = stateFixture();
    next.round!.roundNo = 2;
    next.status!.round = next.round!;
    store.getState().recover(scope, next);
    expect(store.getState().state?.myCriteria?.version).toBe(1);
    expect(store.getState().localDraft).toBeNull();
    store.getState().recover(scope, stateFixture());
    expect(store.getState().state?.round?.roundNo).toBe(2);
  });
  it('clears local criteria when excluded or locked', () => {
    const store = createContextStore();
    const scope = { roomCode: 'FIVE00', participantId: stateFixture().me.participantId };
    store.getState().activate(scope);
    store.getState().recover(scope, stateFixture());
    store.getState().editDraft(criteriaInput);
    const waiting = stateFixture({ myCriteria: null });
    waiting.me.inRound = false;
    waiting.me.waitingReason = 'NOT_SUBMITTED_WHEN_PROCEEDED';
    store.getState().recover(scope, waiting);
    expect(store.getState().localDraft).toBeNull();
    expect(store.getState().state?.myCriteria).toBeNull();
    store.getState().reset();
    expect(store.getState().scope).toBeNull();
  });
});
