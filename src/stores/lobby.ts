import { create } from 'zustand';
import type { LobbyStateDto } from '../api/types';

interface LobbyStore {
  state: LobbyStateDto | null;
  setState: (state: LobbyStateDto) => void;
  reset: () => void;
}

/** Each snapshot replaces the complete state, including after changing rooms. */
export const useLobbyStore = create<LobbyStore>((set) => ({
  state: null,
  setState: (state) => set({ state }),
  reset: () => set({ state: null }),
}));
