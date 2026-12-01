// client/src/services/audioTestBrowser.ts
// Implementações de navegador do teste de áudio (Web Audio + <audio>).
//
// Cada medidor e cada som têm o seu próprio AudioContext, fechado no close():
// o teste não toca no contexto compartilhado da chamada (sharedAudioContext).
// Nenhum nó chega ao destination do contexto do microfone: o que o microfone
// capta não volta para os alto-falantes (sem microfonia) e não é gravado.

import type { LevelMeter, MicTestDeps } from './micTest';
import type { SpeakerTestDeps, ToneOutput, ToneSource } from './speakerTest';
import { TEST_TONE_GAIN, TEST_TONE_NOTES } from './speakerTest';
import { AUDIO_CONSTRAINTS } from './mediaConstraints';

function newAudioContext(): AudioContext | null {
  const Ctor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch (error: unknown) {
    console.warn('[Velt] AudioTest: AudioContext unavailable', error);
    return null;
  }
}

function closeContext(ctx: AudioContext): void {
  void ctx.close().catch(() => undefined);
}

/** Medidor do microfone: MediaStreamSource -> Analyser (não conectado à saída). */
export function createBrowserMeter(stream: MediaStream): LevelMeter | null {
  const ctx = newAudioContext();
  if (!ctx) return null;
  try {
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048; // ~43 ms a 48 kHz: cobre um tick de 50 ms
    source.connect(analyser);
    // O teste começa num clique, mas o contexto pode nascer suspenso mesmo assim.
    void ctx.resume().catch(() => undefined);
    const buffer = new Float32Array(analyser.fftSize);
    return {
      read() {
        analyser.getFloatTimeDomainData(buffer);
        return buffer;
      },
      close() {
        source.disconnect();
        closeContext(ctx);
      },
    };
  } catch (error: unknown) {
    console.warn('[Velt] AudioTest: meter setup failed', error);
    closeContext(ctx);
    return null;
  }
}

/** Agenda o som de teste num contexto novo e devolve o stream dele. */
export function createBrowserTone(): ToneSource | null {
  const ctx = newAudioContext();
  if (!ctx) return null;
  try {
    const destination = ctx.createMediaStreamDestination();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    const master = ctx.createGain();
    master.connect(analyser);
    master.connect(destination);

    const t0 = ctx.currentTime + 0.05;
    const oscillators = TEST_TONE_NOTES.map((note) => {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = note.freq;
      const start = t0 + note.start;
      const end = start + note.duration;
      env.gain.setValueAtTime(0, start);
      env.gain.linearRampToValueAtTime(TEST_TONE_GAIN, start + 0.015);
      env.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(env);
      env.connect(master);
      osc.start(start);
      osc.stop(end + 0.02);
      return osc;
    });
    void ctx.resume().catch(() => undefined);

    const buffer = new Float32Array(analyser.fftSize);
    return {
      stream: destination.stream,
      level() {
        analyser.getFloatTimeDomainData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
        return Math.sqrt(sum / buffer.length);
      },
      close() {
        oscillators.forEach((osc) => {
          try {
            osc.stop();
          } catch {
            // já parado
          }
        });
        master.disconnect();
        destination.stream.getTracks().forEach((track) => track.stop());
        closeContext(ctx);
      },
    };
  } catch (error: unknown) {
    console.warn('[Velt] AudioTest: tone setup failed', error);
    closeContext(ctx);
    return null;
  }
}

/** <audio> solto, fora do DOM: só existe enquanto o som toca. */
export function createBrowserOutput(): ToneOutput {
  return new Audio() as HTMLAudioElement & ToneOutput;
}

export function browserMicTestDeps(): MicTestDeps {
  const md = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  return {
    getUserMedia: md?.getUserMedia ? (constraints) => md.getUserMedia(constraints) : undefined,
    createMeter: createBrowserMeter,
    constraints: AUDIO_CONSTRAINTS,
  };
}

export function browserSpeakerTestDeps(): SpeakerTestDeps {
  return { createTone: createBrowserTone, createOutput: createBrowserOutput };
}
