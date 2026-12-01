// client/src/services/voiceActivity.ts
// Monitor de voz: mede o nível de áudio de cada participante e avisa quando
// ele começa/para de falar. Não depende do protocolo nem do servidor.
//
// - Um único timer (VAD_TICK_MS) para todos os participantes; ele para quando
//   não há ninguém sendo monitorado.
// - Os listeners só são chamados quando o estado "falando" muda.
// - Local: AnalyserNode sobre a track do microfone (um AudioContext
//   compartilhado, criado sob demanda e fechado quando o último analisador sai).
// - Remoto: `audioLevel` do RTP (RFC 6464) via
//   RTCRtpReceiver.getSynchronizationSources(), que o navegador já calcula;
//   sem AudioContext. Se o navegador não expõe o nível, cai no AnalyserNode
//   sobre a track remota.
import { INITIAL_VAD, VAD_TICK_MS, rmsOf, stepVad, type VadState } from './voiceActivityDetector';

/** Fonte de nível de áudio. */
export interface LevelSource {
  /** RMS linear (0..1), ou null quando não há áudio para medir (mudo, sem track). */
  read(): number | null;
  /** Libera nós de áudio e referências. Idempotente. */
  dispose(): void;
}

export type SpeakingListener = (speaking: boolean) => void;

interface Watch {
  source: LevelSource;
  state: VadState;
  listener: SpeakingListener;
}

const watches = new Set<Watch>();
let timer: number | undefined;

function tick(): void {
  // Aba/janela oculta: ninguém vê o indicador, não gasta CPU.
  if (document.hidden) return;
  for (const watch of watches) {
    const next = stepVad(watch.state, watch.source.read());
    const changed = next.speaking !== watch.state.speaking;
    watch.state = next;
    if (changed) watch.listener(next.speaking);
  }
}

/**
 * Passa a monitorar `source`. Devolve a função que para o monitoramento e
 * libera a fonte (chamar ao desmontar).
 */
export function watchVoiceActivity(source: LevelSource, listener: SpeakingListener): () => void {
  const watch: Watch = { source, state: INITIAL_VAD, listener };
  watches.add(watch);
  if (timer === undefined) timer = window.setInterval(tick, VAD_TICK_MS);

  return () => {
    if (!watches.delete(watch)) return;
    source.dispose();
    if (watches.size === 0 && timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  };
}

/** Quantos participantes estão sendo monitorados (diagnóstico/testes). */
export function activeVoiceWatches(): number {
  return watches.size;
}

// ---------------------------------------------------------------------------
// AudioContext compartilhado (contagem de referências)
// ---------------------------------------------------------------------------

let audioContext: AudioContext | null = null;
let audioContextUsers = 0;

/** Política de autoplay: se o contexto nasceu suspenso, retoma no próximo gesto. */
function resumeOnGesture(): void {
  if (audioContext?.state === 'suspended') {
    void audioContext.resume().catch(() => undefined);
  }
}

function acquireAudioContext(): AudioContext | null {
  if (!audioContext) {
    const Ctor =
      window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioContext = new Ctor();
    } catch (error) {
      console.warn('[Velt] Voice: AudioContext unavailable', error);
      return null;
    }
    window.addEventListener('pointerdown', resumeOnGesture, true);
    window.addEventListener('keydown', resumeOnGesture, true);
  }
  audioContextUsers++;
  resumeOnGesture();
  return audioContext;
}

function releaseAudioContext(): void {
  audioContextUsers = Math.max(0, audioContextUsers - 1);
  if (audioContextUsers > 0 || !audioContext) return;
  window.removeEventListener('pointerdown', resumeOnGesture, true);
  window.removeEventListener('keydown', resumeOnGesture, true);
  void audioContext.close().catch(() => undefined);
  audioContext = null;
}

/** Estado do AudioContext compartilhado (diagnóstico/testes). */
export function voiceAudioContextState(): AudioContextState | 'none' {
  return audioContext?.state ?? 'none';
}

// ---------------------------------------------------------------------------
// Fontes de nível
// ---------------------------------------------------------------------------

/** ~43 ms a 48 kHz: janela suficiente para RMS de fala. */
const ANALYSER_FFT_SIZE = 2048;

interface AnalyserGraph {
  track: MediaStreamTrack;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  buffer: Float32Array<ArrayBuffer>;
}

/**
 * Nível via AnalyserNode. `getTrack` é relido a cada tick: a track de áudio
 * pode chegar depois (remoto) ou ser trocada (troca de dispositivo).
 * O grafo não é ligado ao destination: só mede, não toca nada.
 */
export function analyserSource(getTrack: () => MediaStreamTrack | null | undefined): LevelSource {
  let graph: AnalyserGraph | null = null;

  const detach = (): void => {
    if (!graph) return;
    graph.source.disconnect();
    graph = null;
    releaseAudioContext();
  };

  const attach = (track: MediaStreamTrack): void => {
    const ctx = acquireAudioContext();
    if (!ctx) return;
    try {
      const source = ctx.createMediaStreamSource(new MediaStream([track]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = ANALYSER_FFT_SIZE;
      source.connect(analyser);
      graph = { track, source, analyser, buffer: new Float32Array(analyser.fftSize) };
    } catch (error) {
      console.warn('[Velt] Voice: analyser setup failed', error);
      releaseAudioContext();
    }
  };

  return {
    read() {
      const track = getTrack() ?? null;
      if (!track || track.readyState === 'ended') {
        detach();
        return null;
      }
      if (graph && graph.track !== track) detach();
      if (!graph) attach(track);
      // Mudo (enabled=false) ou sem pacotes (muted): sem áudio. O grafo fica
      // montado para não recriar o AudioContext a cada mute/unmute.
      if (!graph || !track.enabled || track.muted) return null;
      graph.analyser.getFloatTimeDomainData(graph.buffer);
      return rmsOf(graph.buffer);
    },
    dispose: detach,
  };
}

/** Ticks sem pacote novo de um SSRC até considerá-lo silencioso (~300 ms). */
const STALE_TICKS = 3;
/** Ticks com SSRC mas sem `audioLevel` até desistir e usar o AnalyserNode (~1 s). */
const NO_LEVEL_TICKS = 10;

/**
 * Nível de um participante remoto a partir do `audioLevel` que o navegador
 * extrai do RTP (extensão ssrc-audio-level, negociada por padrão pelos
 * navegadores). Mute remoto via `track.enabled=false` chega como silêncio
 * (nível ~0), então não liga o indicador; o protocolo atual não informa
 * mute remoto, ver docs.
 */
export function receiverSource(
  pc: RTCPeerConnection,
  getStream: () => MediaStream | null | undefined,
): LevelSource {
  const lastSeen = new Map<number, { timestamp: number; stale: number }>();
  let fallback: LevelSource | null = null;
  let ticksWithoutLevel = 0;

  const switchToAnalyser = (reason: string): LevelSource => {
    console.info(`[Velt] Voice: using AnalyserNode for remote audio (${reason})`);
    fallback = analyserSource(() => getStream()?.getAudioTracks()[0]);
    return fallback;
  };

  return {
    read() {
      if (fallback) return fallback.read();
      if (pc.connectionState === 'closed') return null;

      const receivers = pc
        .getReceivers()
        .filter((r) => r.track.kind === 'audio' && r.track.readyState === 'live' && !r.track.muted);
      if (receivers.length === 0) return null;
      if (typeof receivers[0].getSynchronizationSources !== 'function') {
        return switchToAnalyser('getSynchronizationSources unsupported').read();
      }

      let level = 0;
      let sawSource = false;
      let sawLevel = false;
      const current = new Set<number>();
      for (const receiver of receivers) {
        for (const sync of receiver.getSynchronizationSources()) {
          sawSource = true;
          if (sync.audioLevel === undefined) continue;
          sawLevel = true;
          current.add(sync.source);
          const seen = lastSeen.get(sync.source);
          const stale = seen && seen.timestamp === sync.timestamp ? seen.stale + 1 : 0;
          lastSeen.set(sync.source, { timestamp: sync.timestamp, stale });
          if (stale < STALE_TICKS) level = Math.max(level, sync.audioLevel);
        }
      }
      for (const ssrc of lastSeen.keys()) if (!current.has(ssrc)) lastSeen.delete(ssrc);

      if (sawSource && !sawLevel) {
        ticksWithoutLevel++;
        if (ticksWithoutLevel >= NO_LEVEL_TICKS) return switchToAnalyser('no audioLevel in RTP').read();
      } else {
        ticksWithoutLevel = 0;
      }
      return level;
    },
    dispose() {
      fallback?.dispose();
      fallback = null;
      lastSeen.clear();
    },
  };
}
