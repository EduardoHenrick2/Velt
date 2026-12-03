// client/src/services/reconnectPolicy.ts
//
// Regra de reconexão dos WebSockets do app (sinalização da chamada, presença e
// chat de texto). Sem React nem DOM: relógio, timers e aleatoriedade entram por
// parâmetro, para o node --test.
//
// - Backoff exponencial 1s, 2s, 4s, 8s, 16s, teto de 30s, com jitter de ±20%.
// - Piso de 2s entre INÍCIOS de tentativas: o backoff conta a partir do
//   fechamento; se o servidor aceitou e fechou logo em seguida (1011/1013), a
//   próxima tentativa espera pelo menos 2s desde a anterior. Uma conexão que
//   durou mais que isso volta em ~1s.
// - A contagem só zera depois de a conexão ficar estável por STABLE_MS. Zerar no
//   `open` criava um loop de 1s quando o servidor fechava logo após aceitar.
// - Limite de tentativas opcional (a chamada usa 5; presença e chat, nenhum).

export const RECONNECT_BASE_MS = 1_000;
export const RECONNECT_MAX_MS = 30_000;
/** Intervalo mínimo entre o início de duas tentativas seguidas. */
export const MIN_ATTEMPT_GAP_MS = 2_000;
/** Tempo aberta para a conexão contar como estável e zerar a contagem. */
export const STABLE_MS = 10_000;
/** Tentativas da chamada antes de desistir e mostrar "Reconectar". */
export const CALL_MAX_ATTEMPTS = 5;
/** ±20% sobre o degrau. */
export const JITTER_RATIO = 0.2;

/** 1013 Try Again Later: servidor ocupado; começa num degrau mais alto (~4s). */
export const CLOSE_TRY_AGAIN_LATER = 1013;
const TRY_AGAIN_LATER_MIN_ATTEMPT = 2;

/** Degrau sem jitter para a tentativa `attempt` (0 = primeira nova tentativa). */
export function backoffStep(attempt: number): number {
  return Math.min(RECONNECT_BASE_MS * 2 ** Math.max(0, attempt), RECONNECT_MAX_MS);
}

/** Degrau com jitter de ±20%, nunca acima do teto. `random` em [0, 1). */
export function jitteredDelay(attempt: number, random: () => number = Math.random): number {
  const step = backoffStep(attempt);
  const factor = 1 - JITTER_RATIO + 2 * JITTER_RATIO * random();
  return Math.min(Math.round(step * factor), RECONNECT_MAX_MS);
}

export interface DelayInput {
  attempt: number;
  now: number;
  /** Início da tentativa anterior; null = nenhuma ainda. */
  lastAttemptStartedAt: number | null;
  closeCode?: number;
  random?: () => number;
}

/** Espera até a próxima tentativa, com jitter, degrau mínimo para 1013 e piso de 2s. */
export function reconnectDelayMs({ attempt, now, lastAttemptStartedAt, closeCode, random }: DelayInput): number {
  const effective = closeCode === CLOSE_TRY_AGAIN_LATER ? Math.max(attempt, TRY_AGAIN_LATER_MIN_ATTEMPT) : attempt;
  return Math.max(jitteredDelay(effective, random), floorWait(now, lastAttemptStartedAt));
}

function floorWait(now: number, lastAttemptStartedAt: number | null): number {
  if (lastAttemptStartedAt === null) return 0;
  return Math.max(0, MIN_ATTEMPT_GAP_MS - (now - lastAttemptStartedAt));
}

export type CloseDecision =
  | { kind: 'retry'; delayMs: number; /** 1-based: "Tentativa X de N". */ attempt: number }
  | { kind: 'failed'; attempt: number }
  | { kind: 'fatal' };

export interface TrackerTimers {
  set: (callback: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

export interface ReconnectTrackerOptions {
  now: () => number;
  timers: TrackerTimers;
  random?: () => number;
  /** null = sem limite. */
  maxAttempts?: number | null;
  stableMs?: number;
  isFatal?: (code: number) => boolean;
}

/**
 * Contagem de tentativas de UMA conexão. O dono chama markAttemptStart ao abrir
 * o socket, markOpen no `open` e markClose no `close`, e agenda a próxima
 * tentativa com o delay devolvido.
 */
export class ReconnectTracker {
  private readonly options: ReconnectTrackerOptions;
  private failures = 0;
  private lastStart: number | null = null;
  private stableTimer: unknown = null;

  constructor(options: ReconnectTrackerOptions) {
    this.options = options;
  }

  /** Falhas seguidas desde a última conexão estável. */
  get attempt(): number {
    return this.failures;
  }

  get maxAttempts(): number | null {
    return this.options.maxAttempts ?? null;
  }

  markAttemptStart(): void {
    this.lastStart = this.options.now();
  }

  /** A conexão abriu: só zera a contagem se ficar aberta por stableMs. */
  markOpen(): void {
    this.cancelStable();
    this.stableTimer = this.options.timers.set(() => {
      this.stableTimer = null;
      this.failures = 0;
    }, this.options.stableMs ?? STABLE_MS);
  }

  /** A conexão fechou. Decide se tenta de novo, e quando. */
  markClose(code: number): CloseDecision {
    this.cancelStable();
    if (this.options.isFatal?.(code)) return { kind: 'fatal' };
    const max = this.maxAttempts;
    if (max !== null && this.failures >= max) return { kind: 'failed', attempt: this.failures };
    const delayMs = reconnectDelayMs({
      attempt: this.failures,
      now: this.options.now(),
      lastAttemptStartedAt: this.lastStart,
      closeCode: code,
      random: this.options.random,
    });
    this.failures += 1;
    return { kind: 'retry', delayMs, attempt: this.failures };
  }

  /** Espera mínima para tentar já (rede voltou, troca de sala): só o piso de 2s. */
  immediateDelay(): number {
    return floorWait(this.options.now(), this.lastStart);
  }

  /** Recomeça a contagem (botão "Reconectar" ou rede voltou). */
  reset(): void {
    this.cancelStable();
    this.failures = 0;
  }

  dispose(): void {
    this.cancelStable();
  }

  private cancelStable(): void {
    if (this.stableTimer !== null) this.options.timers.clear(this.stableTimer);
    this.stableTimer = null;
  }
}
