// client/src/services/mediaRecovery.ts
//
// Recuperação da conexão de mídia de UM peer (ICE restart com backoff), sem
// React e sem WebRTC: o useWebRTC fornece os efeitos (relógio, restartIce,
// estado da sinalização) e os testes (node --test) usam um relógio falso.
//
// Ideia: a RTCPeerConnection é mantida (mesmas tracks, mesmo stream remoto;
// PTT, mute e volume individual continuam valendo) e só o caminho de rede é
// renegociado com `restartIce()`. Nada muda no protocolo de sinalização.

/** Estado da mídia de um participante, como a interface mostra. */
export type MediaStatus =
  /** Ainda não conectou nenhuma vez. */
  | 'connecting'
  | 'connected'
  /** ICE `disconnected`: pacotes pararam; pode voltar sozinho. */
  | 'unstable'
  /** Tentando reconectar (ICE restart). A mídia não está chegando. */
  | 'recovering'
  /** Tentativas esgotadas. Só volta com uma nova tentativa manual (ou do outro lado). */
  | 'failed';

export interface RecoveryConfig {
  /** Quanto esperar em `disconnected` antes de reiniciar o ICE. */
  disconnectGraceMs: number;
  /** Quanto cada tentativa tem para chegar a `connected`. */
  attemptTimeoutMs: number;
  /** Espera antes de cada tentativa (índice = tentativa - 1; a última se repete). */
  backoffMs: readonly number[];
  /** Tentativas automáticas antes de declarar falha. */
  maxAttempts: number;
  /**
   * Atraso extra do lado "seguidor" (educado, na perfect negotiation): quem
   * lidera reinicia primeiro e o seguidor só age se nada acontecer. Evita os
   * dois lados enviando offers de restart ao mesmo tempo.
   */
  followerDelayMs: number;
  /** Com a sinalização fora do ar, de quanto em quanto tempo checar se voltou (sem gastar tentativa). */
  signalingPollMs: number;
}

export const DEFAULT_RECOVERY_CONFIG: RecoveryConfig = Object.freeze({
  disconnectGraceMs: 3_000,
  attemptTimeoutMs: 10_000,
  backoffMs: Object.freeze([0, 2_000, 4_000, 8_000, 15_000]),
  maxAttempts: 5,
  followerDelayMs: 2_500,
  signalingPollMs: 1_000,
});

/** Espera antes da tentativa `attempt` (1-based). */
export function backoffFor(config: RecoveryConfig, attempt: number, leader: boolean): number {
  const table = config.backoffMs;
  const base = table.length === 0 ? 0 : table[Math.min(Math.max(attempt, 1), table.length) - 1];
  return base + (leader ? 0 : config.followerDelayMs);
}

export type TimerHandle = unknown;

/** Efeitos que o controlador usa. Tudo injetável para teste. */
export interface RecoveryHost {
  setTimer: (fn: () => void, ms: number) => TimerHandle;
  clearTimer: (handle: TimerHandle) => void;
  /** A sinalização está aberta? Sem ela a offer de restart se perderia. */
  canSignal: () => boolean;
  /** Reinicia o ICE (rollback de offer presa + restartIce). */
  restartIce: () => void;
  /** Estado para a interface. */
  onStatus: (status: MediaStatus, attempt: number, maxAttempts: number) => void;
}

export interface RecoveryController {
  readonly status: MediaStatus;
  /** Tentativa atual (0 = nenhuma). */
  readonly attempt: number;
  /** Repassa `RTCPeerConnection.connectionState`. */
  onConnectionState: (state: RTCPeerConnectionState) => void;
  /** Chegou uma offer do outro lado enquanto não estamos conectados: ele está reiniciando. */
  onRemoteRestart: () => void;
  /** Tentativa manual (botão "Tentar de novo"): zera o contador. */
  retry: () => void;
  /** Peer saiu ou a sessão acabou: cancela tudo, para sempre. */
  dispose: () => void;
}

/**
 * Máquina de recuperação de um peer.
 *
 * - `disconnected`: mostra "instável" e espera `disconnectGraceMs`; se não
 *   voltar sozinho, começa a recuperar.
 * - `failed`: começa a recuperar na hora (ou passa para a próxima tentativa).
 * - Cada tentativa: espera o backoff, reinicia o ICE e dá `attemptTimeoutMs`
 *   para conectar. Após `maxAttempts`, para: status `failed` (sem loop infinito).
 * - Sinalização fora do ar: a tentativa espera, sem gastar o contador.
 * - Restart vindo do outro lado adia a nossa próxima tentativa (uma só
 *   renegociação por vez).
 * - Um único timer por peer: nunca há duas recuperações simultâneas.
 */
export function createRecovery(
  host: RecoveryHost,
  options: { leader: boolean; config?: RecoveryConfig },
): RecoveryController {
  const config = options.config ?? DEFAULT_RECOVERY_CONFIG;
  const { leader } = options;

  let status: MediaStatus = 'connecting';
  let attempt = 0;
  let timer: TimerHandle | null = null;
  let disposed = false;

  const setStatus = (next: MediaStatus): void => {
    status = next;
    host.onStatus(next, attempt, config.maxAttempts);
  };

  const clear = (): void => {
    if (timer !== null) host.clearTimer(timer);
    timer = null;
  };

  const schedule = (fn: () => void, ms: number): void => {
    clear();
    timer = host.setTimer(() => {
      timer = null;
      if (!disposed) fn();
    }, ms);
  };

  const dispose = (): void => {
    disposed = true;
    clear();
  };

  const giveUp = (): void => {
    clear();
    setStatus('failed');
  };

  /** Agenda a tentativa `n`, ou desiste se passou do limite. */
  const scheduleAttempt = (n: number): void => {
    if (n > config.maxAttempts) {
      giveUp();
      return;
    }
    if (status !== 'recovering') setStatus('recovering');
    schedule(() => runAttempt(n), backoffFor(config, n, leader));
  };

  const runAttempt = (n: number): void => {
    if (!host.canSignal()) {
      // Sem sinalização a offer se perderia: espera sem gastar a tentativa.
      schedule(() => runAttempt(n), config.signalingPollMs);
      return;
    }
    attempt = n;
    setStatus('recovering'); // publica o número da tentativa
    host.restartIce();
    schedule(() => scheduleAttempt(n + 1), config.attemptTimeoutMs);
  };

  return {
    get status() {
      return status;
    },
    get attempt() {
      return attempt;
    },

    onConnectionState(state) {
      if (disposed) return;
      switch (state) {
        case 'connected':
          clear();
          attempt = 0;
          setStatus('connected');
          break;
        case 'disconnected':
          // Já recuperando: a tentativa em curso tem o próprio prazo.
          if (status === 'recovering' || status === 'failed') return;
          setStatus('unstable');
          schedule(() => scheduleAttempt(1), config.disconnectGraceMs);
          break;
        case 'failed':
          if (status === 'failed') return; // desistimos; só retry() ou o outro lado
          // Durante uma tentativa, `failed` é o fim dela: vai para a próxima.
          scheduleAttempt(status === 'recovering' ? attempt + 1 : 1);
          break;
        case 'closed':
          dispose();
          break;
        default:
          // 'new' | 'connecting': negociação normal ou restart em curso.
          break;
      }
    },

    onRemoteRestart() {
      if (disposed || status === 'connected' || status === 'connecting') return;
      // O outro lado está renegociando: não competir. A tentativa dele conta
      // no nosso orçamento (os dois lados dividem as mesmas `maxAttempts`;
      // sem isso, quando um desistisse o outro recomeçaria do zero e a falha
      // definitiva demoraria o dobro). Dá a ela o prazo de uma tentativa.
      attempt = Math.min(attempt + 1, config.maxAttempts);
      setStatus('recovering');
      const next = attempt + 1;
      schedule(() => scheduleAttempt(next), config.attemptTimeoutMs);
    },

    retry() {
      if (disposed || status === 'connected') return;
      attempt = 0;
      clear();
      runAttempt(1);
    },

    dispose,
  };
}

// ---------------------------------------------------------------------------
// Candidatos ICE de gerações antigas
// ---------------------------------------------------------------------------

/** `a=ice-ufrag` da descrição (com BUNDLE é o mesmo em todas as m-lines). */
export function iceUfragOf(sdp: string | undefined | null): string | null {
  if (!sdp) return null;
  const match = /^a=ice-ufrag:(\S+)/m.exec(sdp);
  return match ? match[1] : null;
}

/** `ufrag` declarado na linha do candidato, se houver. */
export function candidateUfrag(candidate: string): string | null {
  const match = / ufrag (\S+)/.exec(candidate);
  return match ? match[1] : null;
}

/**
 * O candidato é de outra geração ICE (anterior a um restart)? Candidatos sem
 * ufrag, ou sem descrição remota para comparar, são aceitos.
 */
export function isStaleCandidate(candidate: string, remoteSdp: string | undefined | null): boolean {
  const ours = iceUfragOf(remoteSdp);
  const theirs = candidateUfrag(candidate);
  return ours !== null && theirs !== null && ours !== theirs;
}
