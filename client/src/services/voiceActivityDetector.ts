// client/src/services/voiceActivityDetector.ts
// Detector de atividade de voz: lógica pura (sem DOM), testada em tests/.

/**
 * Limiares e tempos do detector. Os níveis são RMS linear (0..1, 1 = 0 dBFS),
 * a mesma escala do `audioLevel` do WebRTC (RFC 6464) e do RMS de um
 * AnalyserNode, então local e remoto usam os mesmos números.
 */
export interface VadConfig {
  /** Nível para começar a contar como fala (~ -40 dBFS). */
  onLevel: number;
  /** Abaixo disto conta como silêncio (~ -48 dBFS). Entre os dois: histerese. */
  offLevel: number;
  /** Ticks seguidos acima de onLevel para ligar: ignora cliques e transientes. */
  attackTicks: number;
  /** Ticks seguidos abaixo de offLevel para desligar: segura pausas entre palavras. */
  releaseTicks: number;
}

/** Intervalo de amostragem do monitor. Com os valores abaixo: liga em ~200 ms, desliga em ~600 ms. */
export const VAD_TICK_MS = 100;

export const DEFAULT_VAD: VadConfig = {
  onLevel: 0.01,
  offLevel: 0.004,
  attackTicks: 2,
  releaseTicks: 6,
};

export interface VadState {
  speaking: boolean;
  /** Ticks seguidos acima de onLevel. */
  above: number;
  /** Ticks seguidos abaixo de offLevel. */
  below: number;
}

export const INITIAL_VAD: VadState = Object.freeze({ speaking: false, above: 0, below: 0 });

/**
 * Avança o detector um tick.
 *
 * `level === null` significa "sem áudio para medir" (microfone desligado,
 * track encerrada): desliga na hora, sem esperar o release, para o indicador
 * nunca sobreviver a um mute.
 */
export function stepVad(state: VadState, level: number | null, config: VadConfig = DEFAULT_VAD): VadState {
  if (level === null) return INITIAL_VAD;

  const above = level >= config.onLevel ? state.above + 1 : 0;
  const below = level < config.offLevel ? state.below + 1 : 0;

  let speaking = state.speaking;
  if (!speaking && above >= config.attackTicks) speaking = true;
  else if (speaking && below >= config.releaseTicks) speaking = false;

  return { speaking, above, below };
}

/** RMS das amostras (domínio do tempo, -1..1). */
export function rmsOf(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}
