// Indicador de conexão da chamada (T15): ponto colorido + texto curto, no lugar
// das linhas "Conexão perdida/restabelecida" que poluíam o chat.
// Módulo folha (sem React/DOM) para ser testado com node --test; os textos vêm
// do copy e entram por parâmetro.

/** Mesmo formato de useVeltCallStore.connection (T2 do bugfixer). */
export type CallConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'failed' | 'rejected';

export interface ConnectionSnapshot {
  status: CallConnectionStatus;
  /** Tentativa em curso, 1-based; 0 = nenhuma. */
  attempt: number;
  maxAttempts: number;
}

/** verde = ok, amarelo = tentando, vermelho = parou. */
export type ConnectionTone = 'ok' | 'pending' | 'error';

export interface ConnectionTexts {
  connected: string;
  connecting: string;
  reconnecting: string;
  rejected: string;
  failed: string;
  /** "Tentativa 2 de 5". */
  attempt: (attempt: number, total: number) => string;
}

export interface ConnectionView {
  tone: ConnectionTone;
  /** Texto principal (também anunciado pelo leitor de tela). */
  label: string;
  /** "Tentativa X de N" quando reconectando; null fora disso. */
  detail: string | null;
  /** Mostrar o botão "Reconectar" (só depois de desistir sozinho). */
  showReconnect: boolean;
  /** Mostrar o texto mesmo em telas pequenas (algo fora do normal). */
  prominent: boolean;
}

/**
 * Converte o estado da conexão no que o indicador mostra.
 * `mediaReady=false` (ICE ainda carregando) conta como "Conectando…" mesmo com
 * a sinalização aberta, como o ControlsBar fazia antes.
 */
export function connectionView(
  snap: ConnectionSnapshot,
  texts: ConnectionTexts,
  mediaReady = true,
): ConnectionView {
  switch (snap.status) {
    case 'connected':
      return mediaReady
        ? { tone: 'ok', label: texts.connected, detail: null, showReconnect: false, prominent: false }
        : { tone: 'pending', label: texts.connecting, detail: null, showReconnect: false, prominent: false };
    case 'reconnecting':
      return {
        tone: 'pending',
        label: texts.reconnecting,
        detail: snap.attempt > 0 && snap.maxAttempts > 0 ? texts.attempt(snap.attempt, snap.maxAttempts) : null,
        showReconnect: false,
        prominent: true,
      };
    case 'failed':
      return { tone: 'error', label: texts.failed, detail: null, showReconnect: true, prominent: true };
    case 'rejected':
      // A recusa já tem banner próprio com "Voltar"; reconectar não resolve.
      return { tone: 'error', label: texts.rejected, detail: null, showReconnect: false, prominent: true };
    case 'idle':
    case 'connecting':
    default:
      return { tone: 'pending', label: texts.connecting, detail: null, showReconnect: false, prominent: false };
  }
}

/** Cores do ponto e do texto por tom (texto ≥ 4,5:1 sobre #0a1017, ver tests/connectionStatus.test.ts). */
export const CONNECTION_TONE_COLORS: Record<ConnectionTone, { dot: string; text: string }> = {
  ok: { dot: '#22c55e', text: '#4ade80' },
  pending: { dot: '#facc15', text: '#facc15' },
  error: { dot: '#ef4444', text: '#f87171' },
};
