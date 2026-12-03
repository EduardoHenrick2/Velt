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

/** Estado da conexão de sinalização da chamada, para o indicador de status. */
export interface CallConnection {
  status: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'failed' | 'rejected';
  /** Tentativa em curso (1-based, "Tentativa X de N"); 0 = nenhuma. */
  attempt: number;
  maxAttempts: number;
  /** Date.now() da próxima tentativa agendada; null = nenhuma. */
  nextRetryAt: number | null;
}

export const IDLE_CONNECTION: CallConnection = Object.freeze({
  status: 'idle',
  attempt: 0,
  maxAttempts: 0,
  nextRetryAt: null,
}) as CallConnection;

interface CallState {
  /** null = nenhuma troca em andamento. */
  transition: CallTransition | null;
  /** Duração da última troca concluída, em ms (clique até a mídia fluir). null = ainda nenhuma. */
  lastSwitchMs: number | null;
  connection: CallConnection;
  /** Muda a cada pedido de "Reconectar"; o useSignaling observa. */
  reconnectNonce: number;
  beginTransition: (channelId: string, channelName: string, now?: number) => void;
  /** Encerra a troca e retorna quanto ela durou (null se não havia uma). */
  endTransition: (now?: number) => number | null;
  setConnection: (connection: CallConnection) => void;
  /** Botão "Reconectar": recomeça as tentativas já. */
  requestReconnect: () => void;
  /** A chamada acabou: nada de troca pendente nem estado de conexão. */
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
  connection: IDLE_CONNECTION,
  reconnectNonce: 0,
  beginTransition: (channelId, channelName, now = performance.now()) =>
    set({ transition: { channelId, channelName, startedAt: now } }),
  endTransition: (now = performance.now()) => {
    const { transition } = get();
    if (!transition) return null;
    const elapsed = Math.max(0, now - transition.startedAt);
    set({ transition: null, lastSwitchMs: elapsed });
    return elapsed;
  },
  setConnection: (connection) => set({ connection }),
  requestReconnect: () => set((state) => ({ reconnectNonce: state.reconnectNonce + 1 })),
  reset: () => set({ transition: null, connection: IDLE_CONNECTION }),
}));
