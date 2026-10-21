import { describe, expect, it } from 'vitest';

import { criteriaInput, criteriaFixture, stateFixture } from '../test/context-fixtures';
import { createContextStore } from './context';

describe('private context store', () => {
  it('locks only the matching owner and round, without reverting a finalized deck', () => {
    const store = createContextStore();
    const scope = { roomCode: 'FIVE00', participantId: stateFixture().me.participantId };
    store.getState().activate(scope);
    store.getState().recover(scope, stateFixture());
    store.getState().markGenerating({ ...scope }, 1);
    store.getState().markGenerating(scope, 2);
    expect(store.getState().state?.round?.phase).toBe('COLLECTING');
    store.getState().markGenerating(scope, 1);
    expect(store.getState().state?.round?.phase).toBe('GENERATING');
    const ready = stateFixture();
    ready.round!.phase = 'DECK_READY';
    store.getState().recover(scope, ready);
    store.getState().markGenerating(scope, 1);
    expect(store.getState().state?.round?.phase).toBe('DECK_READY');
  });
  it('clears cancelled criteria immediately and ignores cancellation of another round', () => {
    const store = createContextStore();
    const scope = { roomCode: 'FIVE00', participantId: stateFixture().me.participantId };
    store.getState().activate(scope);
    store.getState().recover(scope, stateFixture());
    store.getState().editDraft(criteriaInput);
    store.getState().confirmCancelled(scope, 2);
    expect(store.getState().state?.round?.roundNo).toBe(1);
    store.getState().confirmCancelled(scope, 1);
    expect(store.getState().state?.round).toBeNull();
    expect(store.getState().state?.myCriteria).toBeNull();
    expect(store.getState().localDraft).toBeNull();
    expect(store.getState().state?.me.participantId).toBe(scope.participantId);
  });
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
  it('confirms own saves without an artificial cross-tab conflict', () => {
    const store = createContextStore();
    const scope = { roomCode: 'FIVE00', participantId: stateFixture().me.participantId };
    store.getState().activate(scope);
    store.getState().recover(scope, stateFixture());
    const sent = { ...criteriaInput, radiusKm: 5 as const };
    store.getState().editDraft(sent);
    const saved = criteriaFixture({ radiusKm: 5, version: 2 });
    // A socket recovery may arrive before the mutation's HTTP response.
    store.getState().recover(scope, stateFixture({ myCriteria: saved }));
    expect(store.getState().confirmCriteria(scope, 1, saved, sent)).toBe(true);
    expect(store.getState().conflict).toBeNull();
    expect(store.getState().localDraft).toBeNull();
  });
  it('does not let a late save acknowledgment overwrite a newer tab or discard new local edits', () => {
    const store = createContextStore();
    const scope = { roomCode: 'FIVE00', participantId: stateFixture().me.participantId };
    store.getState().activate(scope);
    store.getState().recover(scope, stateFixture());
    store.getState().editDraft({ ...criteriaInput, radiusKm: 5 });
    store
      .getState()
      .recover(scope, stateFixture({ myCriteria: criteriaFixture({ radiusKm: 10, version: 3 }) }));
    expect(
      store
        .getState()
        .confirmCriteria(scope, 1, criteriaFixture({ radiusKm: 5, version: 2 }), criteriaInput),
    ).toBe(false);
    expect(store.getState().state?.myCriteria?.radiusKm).toBe(10);
    expect(store.getState().localDraft?.radiusKm).toBe(5);
    expect(store.getState().conflict?.version).toBe(3);
    store.getState().editDraft({ ...criteriaInput, radiusKm: 15 });
    expect(
      store.getState().confirmCriteria(scope, 1, criteriaFixture({ radiusKm: 5, version: 4 }), {
        ...criteriaInput,
        radiusKm: 5,
      }),
    ).toBe(true);
    expect(store.getState().localDraft?.radiusKm).toBe(15);
  });
  it('rejects acknowledgments from a previous round or after locking', () => {
    const store = createContextStore();
    const scope = { roomCode: 'FIVE00', participantId: stateFixture().me.participantId };
    store.getState().activate(scope);
    const state = stateFixture();
    state.round!.roundNo = 2;
    state.status!.round = state.round!;
    store.getState().recover(scope, state);
    expect(
      store.getState().confirmCriteria(scope, 1, criteriaFixture({ version: 9 }), criteriaInput),
    ).toBe(false);
    state.round!.phase = 'GENERATING';
    store.getState().recover(scope, state);
    expect(
      store.getState().confirmCriteria(scope, 2, criteriaFixture({ version: 9 }), criteriaInput),
    ).toBe(false);
    expect(store.getState().state?.myCriteria?.version).toBe(1);
  });
});
