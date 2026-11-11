import { create } from 'zustand';

import type { ContextStateDto, CriteriaInput, MyCriteriaDto } from '../api/types';
import { toCriteriaInput } from '../lib/context-validation';

export interface ContextScope {
  roomCode: string;
  participantId: string;
}
interface ContextStoreState {
  scope: ContextScope | null;
  state: ContextStateDto | null;
  error: string | null;
  reconnecting: boolean;
  recovering: boolean;
  localDraft: CriteriaInput | null;
  conflict: MyCriteriaDto | null;
  activate: (scope: ContextScope) => void;
  recover: (scope: ContextScope, state: ContextStateDto) => void;
  confirmCriteria: (
    scope: ContextScope,
    roundNo: number,
    criteria: MyCriteriaDto,
    sent: CriteriaInput,
  ) => boolean;
  confirmCancelled: (scope: ContextScope, roundNo: number) => void;
  markGenerating: (scope: ContextScope, roundNo: number) => void;
  editDraft: (draft: CriteriaInput | null) => void;
  acceptServerCriteria: () => void;
  setError: (code: string | null) => void;
  setReconnecting: (value: boolean) => void;
  setRecovering: (value: boolean) => void;
  reset: () => void;
}
const empty = {
  scope: null,
  state: null,
  error: null,
  reconnecting: false,
  recovering: false,
  localDraft: null,
  conflict: null,
};

export function createContextStore() {
  return create<ContextStoreState>((set, get) => ({
    ...empty,
    activate: (scope) => set({ ...empty, scope }),
    recover: (scope, state) => {
      const current = get();
      if (current.scope !== scope || state.me.participantId !== scope.participantId) return;
      const oldRound = current.state?.round?.roundNo;
      if (oldRound !== undefined && state.round && state.round.roundNo < oldRound) return;
      const sameRound = oldRound === state.round?.roundNo;
      const editable =
        state.me.inRound && ['COLLECTING', 'NO_MATCH'].includes(state.round?.phase ?? '');
      const oldVersion = current.state?.myCriteria?.version ?? 0;
      if (
        sameRound &&
        state.me.inRound &&
        current.state?.myCriteria &&
        (!state.myCriteria || state.myCriteria.version < oldVersion)
      )
        state = { ...state, myCriteria: current.state!.myCriteria };
      const localDraft = sameRound && editable ? current.localDraft : null;
      const conflict =
        localDraft && state.myCriteria && state.myCriteria.version > oldVersion
          ? state.myCriteria
          : localDraft
            ? current.conflict
            : null;
      set({ state, localDraft, conflict, error: null });
    },
    markGenerating: (scope, roundNo) => {
      const current = get();
      const state = current.state;
      if (
        current.scope !== scope ||
        state?.round?.roundNo !== roundNo ||
        !['COLLECTING', 'NO_MATCH'].includes(state.round.phase)
      )
        return;
      const round = { ...state.round, phase: 'GENERATING' as const };
      set({
        state: {
          ...state,
          round,
          status: state.status
            ? { ...state.status, round, canGenerate: false, requiresConfirmation: false }
            : null,
        },
        localDraft: null,
        conflict: null,
        error: null,
      });
    },
    confirmCancelled: (scope, roundNo) => {
      const current = get();
      if (current.scope !== scope || current.state?.round?.roundNo !== roundNo) return;
      set({
        state: {
          round: null,
          me: { ...current.state.me, inRound: false, waitingReason: null },
          status: null,
          myCriteria: null,
          deck: null,
        },
        localDraft: null,
        conflict: null,
        error: null,
      });
    },
    confirmCriteria: (scope, roundNo, criteria, sent) => {
      const current = get();
      const state = current.state;
      if (
        current.scope !== scope ||
        state?.round?.roundNo !== roundNo ||
        !state.me.inRound ||
        !['COLLECTING', 'NO_MATCH'].includes(state.round.phase)
      )
        return false;
      // Another tab can commit after us but before our HTTP response arrives.
      if ((state.myCriteria?.version ?? 0) > criteria.version) {
        set({ conflict: state.myCriteria });
        return false;
      }
      const unchanged =
        !current.localDraft ||
        JSON.stringify(current.localDraft) === JSON.stringify(toCriteriaInput(sent));
      set({
        state: { ...state, myCriteria: structuredClone(criteria) },
        localDraft: unchanged ? null : current.localDraft,
        conflict: null,
        error: null,
      });
      return true;
    },
    editDraft: (localDraft) =>
      set({ localDraft: localDraft ? structuredClone(toCriteriaInput(localDraft)) : null }),
    acceptServerCriteria: () => set({ localDraft: null, conflict: null }),
    setError: (error) => set({ error }),
    setReconnecting: (reconnecting) => set({ reconnecting }),
    setRecovering: (recovering) => set({ recovering }),
    reset: () => set(empty),
  }));
}
export type ContextStore = ReturnType<typeof createContextStore>;
export const useContextStore = createContextStore();
