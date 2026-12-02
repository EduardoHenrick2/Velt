// client/src/store/useVeltCallStore.ts
import { create } from 'zustand';

/** Troca de canal em andamento: do clique até a mídia do canal novo fluir. */
export interface CallTransition {
  channelId: string;
  /** Nome do canal de destino, para "Migrando para o canal X...". */
  channelName: string;
  /** performance.now() no clique. */
  startedAt: number;
}

interface CallState {
  /** null = nenhuma troca em andamento. */
  transition: CallTransition | null;
  /** Duração da última troca concluída, em ms (clique até a mídia fluir). null = ainda nenhuma. */
  lastSwitchMs: number | null;
  beginTransition: (channelId: string, channelName: string, now?: number) => void;
  /** Encerra a troca e retorna quanto ela durou (null se não havia uma). */
  endTransition: (now?: number) => number | null;
  /** A chamada acabou: nada de troca pendente. */
  reset: () => void;
}

/**
 * Estado da chamada compartilhado entre a barra lateral (indicador de
 * "migrando"), a sala (que sabe quando a mídia voltou a fluir) e o App (que
 * decide a troca). Não é persistido: some com a aba.
 */
export const useVeltCallStore = create<CallState>()((set, get) => ({
  transition: null,
  lastSwitchMs: null,
  beginTransition: (channelId, channelName, now = performance.now()) =>
    set({ transition: { channelId, channelName, startedAt: now } }),
  endTransition: (now = performance.now()) => {
    const { transition } = get();
    if (!transition) return null;
    const elapsed = Math.max(0, now - transition.startedAt);
    set({ transition: null, lastSwitchMs: elapsed });
    return elapsed;
  },
  reset: () => set({ transition: null }),
}));
