import { create } from 'zustand';

import type { RoundResultDto } from '../api/result-schemas';
import type { Epic4ContextState } from '../api/context-schemas';

interface ResultState {
  scope: object | null;
  result: RoundResultDto | null;
  epic4: Epic4ContextState | null;
  role: 'HOST' | 'GUEST' | null;
  deckSize: number | null;
  inRound: boolean;
  version: number;
  error: string | null;
}

const empty = {
  result: null,
  epic4: null,
  role: null,
  deckSize: null,
  inRound: false,
  version: -1,
  error: null,
};
export const useResultStore = create<ResultState>(() => ({ scope: null, ...empty }));

export function activateResult(scope: object) {
  useResultStore.setState({ scope, ...empty });
}

export function updateResult(scope: object, update: Partial<Omit<ResultState, 'scope'>>) {
  useResultStore.setState((state) => {
    if (state.scope !== scope || (update.version ?? state.version) < state.version) return state;
    return update;
  });
}

export function clearResult(scope: object) {
  useResultStore.setState((state) => (state.scope === scope ? { scope: null, ...empty } : state));
}
