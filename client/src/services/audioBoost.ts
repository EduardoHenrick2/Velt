// client/src/services/audioBoost.ts
// Ganho acima de 100% para o áudio de um participante remoto.
//
// HTMLMediaElement.volume vai só até 1.0. Acima disso o áudio passa por um
// GainNode no AudioContext compartilhado, e o <video> fica mudo (continua com
// o stream, o que mantém a track consumida no Chromium). Até 100% nada disto
// é usado: o áudio sai direto do elemento, sem processamento.
import { acquireAudioContext, releaseAudioContext, setSharedAudioSink } from './sharedAudioContext';

export interface AudioBoost {
  /** Ajusta o ganho com rampa curta (sem estalos ao arrastar o slider). */
  setGain(gain: number): void;
  /** Desliga os nós e libera o AudioContext. Idempotente. */
  dispose(): void;
}

/** Constante de tempo da rampa de ganho (s). */
const GAIN_SMOOTHING = 0.015;

let active = 0;

/** Quantos ganhos estão ativos (diagnóstico/testes). */
export function activeAudioBoosts(): number {
  return active;
}

/**
 * Toca `stream` com ganho `gain` na saída `sinkId` (null = padrão).
 * Só lê o stream: nenhuma track é alterada ou clonada.
 */
export function createAudioBoost(stream: MediaStream, gain: number, sinkId: string | null): AudioBoost | null {
  const ctx = acquireAudioContext();
  if (!ctx) return null;
  setSharedAudioSink(sinkId);

  const gainNode = ctx.createGain();
  gainNode.gain.value = gain;
  gainNode.connect(ctx.destination);

  let source: MediaStreamAudioSourceNode | null = null;
  // A track de áudio remota pode chegar depois da de vídeo.
  const attach = (): void => {
    if (source || stream.getAudioTracks().length === 0) return;
    try {
      source = ctx.createMediaStreamSource(stream);
      source.connect(gainNode);
    } catch (error) {
      console.warn('[Velt] Volume: could not route remote audio', error);
    }
  };
  attach();
  stream.addEventListener('addtrack', attach);
  active++;

  let disposed = false;
  return {
    setGain(value) {
      if (disposed) return;
      gainNode.gain.setTargetAtTime(value, ctx.currentTime, GAIN_SMOOTHING);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      active--;
      stream.removeEventListener('addtrack', attach);
      source?.disconnect();
      gainNode.disconnect();
      releaseAudioContext();
    },
  };
}
