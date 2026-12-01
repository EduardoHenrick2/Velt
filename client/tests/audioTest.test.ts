// Testes do teste de áudio do lobby (microfone e saída), sem DOM.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_QUALITY,
  INITIAL_PICKUP,
  MIC_TEST_TICK_MS,
  MicTest,
  assessQuality,
  classifyMicError,
  createQualityHistory,
  measureFrame,
  meterFraction,
  pushFrame,
  stepPickup,
  toDbfs,
  type LevelMeter,
  type MicTestDeps,
} from '../src/services/micTest.ts';
import {
  SpeakerTest,
  TEST_TONE_GAIN,
  TEST_TONE_NOTES,
  supportsOutputSelection,
  toneDurationMs,
  type SpeakerTestDeps,
  type ToneOutput,
  type ToneSource,
} from '../src/services/speakerTest.ts';
import { DEFAULT_VAD } from '../src/services/voiceActivityDetector.ts';

// --- fakes -------------------------------------------------------------------

/** Relógio e timers manuais. */
function makeClock() {
  let now = 1000;
  let nextId = 1;
  const intervals = new Map<number, () => void>();
  const timeouts = new Map<number, { fn: () => void; at: number }>();
  return {
    now: () => now,
    setInterval: (fn: () => void) => {
      const id = nextId++;
      intervals.set(id, fn);
      return id;
    },
    clearInterval: (id: unknown) => {
      intervals.delete(id as number);
    },
    setTimeout: (fn: () => void, ms: number) => {
      const id = nextId++;
      timeouts.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimeout: (id: unknown) => {
      timeouts.delete(id as number);
    },
    /** Avança em passos de um tick, disparando intervals e timeouts vencidos. */
    advance(ms: number, step = MIC_TEST_TICK_MS) {
      for (let t = 0; t < ms; t += step) {
        now += step;
        [...intervals.values()].forEach((fn) => fn());
        for (const [id, timeout] of [...timeouts]) {
          if (timeout.at <= now && timeouts.has(id)) {
            timeouts.delete(id);
            timeout.fn();
          }
        }
      }
    },
    active: () => intervals.size + timeouts.size,
  };
}

class FakeTrack extends EventTarget {
  readyState: 'live' | 'ended' = 'live';
  stopped = false;
  readonly label: string;
  readonly deviceId: string;
  constructor(deviceId: string) {
    super();
    this.deviceId = deviceId;
    this.label = `Mic ${deviceId}`;
  }
  getSettings() {
    return { deviceId: this.deviceId };
  }
  stop() {
    this.stopped = true;
    this.readyState = 'ended'; // como no navegador: stop() não dispara 'ended'
  }
  /** Desconexão física: o navegador encerra a track e dispara 'ended'. */
  unplug() {
    this.readyState = 'ended';
    this.dispatchEvent(new Event('ended'));
  }
}

function fakeStream(track: FakeTrack | null): MediaStream {
  const tracks = track ? [track] : [];
  return { getTracks: () => tracks, getAudioTracks: () => tracks } as unknown as MediaStream;
}

class FakeMeter implements LevelMeter {
  samples = new Float32Array(256);
  closed = false;
  read() {
    return this.samples;
  }
  close() {
    this.closed = true;
  }
  /** Senoide com a amplitude pedida (RMS = amp / √2). */
  tone(amplitude: number) {
    for (let i = 0; i < this.samples.length; i++) this.samples[i] = amplitude * Math.sin((2 * Math.PI * i) / 32);
  }
  silence() {
    this.samples.fill(0);
  }
  saturate() {
    for (let i = 0; i < this.samples.length; i++) this.samples[i] = i % 8 < 4 ? 1 : -1;
  }
}

function domError(name: string): Error {
  return new DOMException('fake', name);
}

interface Harness {
  test: MicTest;
  clock: ReturnType<typeof makeClock>;
  tracks: FakeTrack[];
  meters: FakeMeter[];
  requests: MediaStreamConstraints[];
}

function micHarness(overrides: Partial<MicTestDeps> = {}): Harness {
  const clock = makeClock();
  const tracks: FakeTrack[] = [];
  const meters: FakeMeter[] = [];
  const requests: MediaStreamConstraints[] = [];
  const test = new MicTest({
    getUserMedia: async (constraints) => {
      requests.push(constraints);
      const audio = constraints.audio as MediaTrackConstraints;
      const id = (audio.deviceId as { exact?: string } | undefined)?.exact ?? 'default';
      const track = new FakeTrack(id);
      tracks.push(track);
      return fakeStream(track);
    },
    createMeter: () => {
      const meter = new FakeMeter();
      meters.push(meter);
      return meter;
    },
    constraints: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    now: clock.now,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    ...overrides,
  });
  return { test, clock, tracks, meters, requests };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// --- medição e diagnóstico ---------------------------------------------------

test('measureFrame: RMS, pico e saturação', () => {
  const silent = measureFrame(new Float32Array(128));
  assert.deepEqual(silent, { rms: 0, peak: 0, clipped: false });

  const half = measureFrame(new Float32Array(128).fill(0.5));
  assert.ok(Math.abs(half.rms - 0.5) < 1e-9);
  assert.equal(half.peak, 0.5);
  assert.equal(half.clipped, false);

  const onePeak = new Float32Array(128);
  onePeak[10] = 1;
  assert.equal(measureFrame(onePeak).clipped, false, 'um estalo isolado não é saturação');

  const flat = new Float32Array(128).fill(0.995);
  assert.equal(measureFrame(flat).clipped, true);
  assert.deepEqual(measureFrame(new Float32Array(0)), { rms: 0, peak: 0, clipped: false });
});

test('toDbfs e meterFraction', () => {
  assert.equal(toDbfs(1), 0);
  assert.ok(Math.abs(toDbfs(0.01) - -40) < 1e-9);
  assert.equal(toDbfs(0), -100);
  assert.equal(meterFraction(0), 0);
  assert.equal(meterFraction(1), 1);
  assert.equal(meterFraction(2), 1);
  assert.ok(Math.abs(meterFraction(0.001) - 0) < 1e-9, '-60 dBFS é o fundo do medidor');
  assert.ok(Math.abs(meterFraction(0.01) - 1 / 3) < 1e-9);
});

test('limiares do teste são os mesmos do indicador de voz da chamada', () => {
  assert.equal(DEFAULT_QUALITY.speechLevel, DEFAULT_VAD.onLevel);
  assert.equal(DEFAULT_QUALITY.pickupOffLevel, DEFAULT_VAD.offLevel);
});

test('pushFrame não muta o histórico e descarta o que saiu da janela', () => {
  const h0 = createQualityHistory(0);
  const h1 = pushFrame(h0, { rms: 0.1, peak: 0.2, clipped: false }, 0);
  assert.equal(h0.frames.length, 0);
  assert.equal(h1.frames.length, 1);
  const later = pushFrame(h1, { rms: 0.1, peak: 0.2, clipped: false }, 60_000);
  assert.equal(later.frames.length, 1, 'quadro de 60 s atrás foi descartado');
});

test('assessQuality: aguardando, bom, baixo, sem sinal e saturação', () => {
  const run = (frame: { rms: number; peak: number; clipped: boolean }, ms: number) => {
    let h = createQualityHistory(0);
    let verdict = assessQuality(h, 0);
    for (let t = MIC_TEST_TICK_MS; t <= ms; t += MIC_TEST_TICK_MS) {
      h = pushFrame(h, frame, t);
      verdict = assessQuality(h, t);
    }
    return verdict;
  };
  const speech = { rms: 0.05, peak: 0.1, clipped: false };
  const low = { rms: 0.003, peak: 0.006, clipped: false };
  const zero = { rms: 0, peak: 0, clipped: false };
  const clip = { rms: 0.6, peak: 1, clipped: true };

  assert.equal(run(low, 1000), 'waiting', 'ainda no tempo de começar a falar');
  assert.equal(run(speech, 500), 'good');
  assert.equal(run(low, 6000), 'too-low');
  assert.equal(run(zero, 1000), 'waiting', 'sem sinal só depois de noSignalMs');
  assert.equal(run(zero, 3500), 'no-signal');
  assert.equal(run(clip, 200), 'clipping');
});

test('fala boa seguida de pausa curta continua "good"; pausa longa volta a "too-low"', () => {
  let h = createQualityHistory(0);
  let t = 0;
  const feed = (frame: { rms: number; peak: number; clipped: boolean }, ms: number) => {
    for (let end = t + ms; t < end; ) {
      t += MIC_TEST_TICK_MS;
      h = pushFrame(h, frame, t);
    }
    return assessQuality(h, t);
  };
  feed({ rms: 0.05, peak: 0.1, clipped: false }, 1000);
  assert.equal(feed({ rms: 0.002, peak: 0.004, clipped: false }, 4000), 'good');
  assert.equal(feed({ rms: 0.002, peak: 0.004, clipped: false }, 6000), 'too-low');
});

test('indicador de captação tem histerese (não pisca entre sílabas)', () => {
  let s = INITIAL_PICKUP;
  s = stepPickup(s, 0.05);
  assert.equal(s.active, false, 'um tick não liga');
  s = stepPickup(s, 0.05);
  assert.equal(s.active, true);
  for (let i = 0; i < 5; i++) s = stepPickup(s, 0.001);
  assert.equal(s.active, true, 'pausa curta mantém');
  for (let i = 0; i < 20; i++) s = stepPickup(s, 0.001);
  assert.equal(s.active, false);
});

test('classifyMicError cobre os nomes atuais e os antigos', () => {
  assert.equal(classifyMicError(domError('NotAllowedError')), 'permission-denied');
  assert.equal(classifyMicError(domError('SecurityError')), 'permission-denied');
  assert.equal(classifyMicError({ name: 'PermissionDeniedError' }), 'permission-denied');
  assert.equal(classifyMicError(domError('NotFoundError')), 'not-found');
  assert.equal(classifyMicError(domError('OverconstrainedError')), 'not-found');
  assert.equal(classifyMicError(domError('NotReadableError')), 'busy');
  assert.equal(classifyMicError({ name: 'TrackStartError' }), 'busy');
  assert.equal(classifyMicError(new Error('x')), 'unknown');
  assert.equal(classifyMicError(null), 'unknown');
});

// --- MicTest -----------------------------------------------------------------

test('microfone funcionando: mede nível, acende captação e diagnostica "good"', async () => {
  const h = micHarness();
  await h.test.start(null);
  let snap = h.test.getSnapshot();
  assert.equal(snap.status, 'running');
  assert.equal(snap.deviceId, 'default');
  assert.equal(snap.deviceLabel, 'Mic default');
  assert.deepEqual(h.requests[0], {
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false,
  });

  h.meters[0].tone(0.1); // RMS ~0.07 (~ -23 dBFS)
  h.clock.advance(300);
  snap = h.test.getSnapshot();
  assert.ok(snap.level > 0.06 && snap.level < 0.08, `level ${snap.level}`);
  assert.ok(Math.abs(snap.peak - 0.1) < 1e-3, `peak ${snap.peak}`);
  assert.equal(snap.picking, true);
  assert.equal(snap.quality, 'good');
});

test('microfone sem sinal: silêncio digital vira "no-signal" após 3 s', async () => {
  const h = micHarness();
  await h.test.start(null);
  h.meters[0].silence();
  h.clock.advance(2000);
  assert.equal(h.test.getSnapshot().quality, 'waiting');
  h.clock.advance(1500);
  const snap = h.test.getSnapshot();
  assert.equal(snap.quality, 'no-signal');
  assert.equal(snap.picking, false);
  assert.equal(snap.status, 'running', 'o microfone continua aberto: o usuário pode desmutar');
});

test('entrada baixa e saturação são detectadas pelo controlador', async () => {
  const h = micHarness();
  await h.test.start(null);
  h.meters[0].tone(0.005); // ~ -49 dBFS: há som, mas abaixo do nível de fala
  h.clock.advance(5500);
  assert.equal(h.test.getSnapshot().quality, 'too-low');
  h.meters[0].saturate();
  h.clock.advance(150);
  assert.equal(h.test.getSnapshot().quality, 'clipping');
});

test('microfone desconectado: status "disconnected" e tudo liberado', async () => {
  const h = micHarness();
  await h.test.start('usb-1');
  h.tracks[0].unplug();
  const snap = h.test.getSnapshot();
  assert.equal(snap.status, 'disconnected');
  assert.equal(snap.deviceId, 'usb-1');
  assert.equal(snap.level, 0);
  assert.equal(h.meters[0].closed, true);
  assert.equal(h.clock.active(), 0, 'timer parado');
  assert.equal(h.test.hasLiveResources(), false);
  // Depois de desconectado, o medidor não volta a atualizar.
  h.clock.advance(500);
  assert.equal(h.test.getSnapshot().status, 'disconnected');
});

test('permissão negada: erro claro e nenhum recurso aberto', async () => {
  const h = micHarness({
    getUserMedia: () => Promise.reject(domError('NotAllowedError')),
  });
  await h.test.start(null);
  const snap = h.test.getSnapshot();
  assert.equal(snap.status, 'error');
  assert.equal(snap.error, 'permission-denied');
  assert.equal(h.meters.length, 0);
  assert.equal(h.clock.active(), 0);
  assert.equal(h.test.hasLiveResources(), false);
});

test('microfone escolhido não existe mais: "not-found"', async () => {
  const h = micHarness({ getUserMedia: () => Promise.reject(domError('OverconstrainedError')) });
  await h.test.start('sumiu');
  assert.deepEqual([h.test.getSnapshot().status, h.test.getSnapshot().error], ['error', 'not-found']);
});

test('microfone ocupado por outro app: "busy"', async () => {
  const h = micHarness({ getUserMedia: () => Promise.reject(domError('NotReadableError')) });
  await h.test.start(null);
  assert.equal(h.test.getSnapshot().error, 'busy');
});

test('sem getUserMedia ou sem Web Audio: "unsupported", sem deixar o microfone aberto', async () => {
  const noGum = micHarness({ getUserMedia: undefined });
  await noGum.test.start(null);
  assert.equal(noGum.test.getSnapshot().error, 'unsupported');

  const noAudio = micHarness({ createMeter: () => null });
  await noAudio.test.start(null);
  assert.equal(noAudio.test.getSnapshot().error, 'unsupported');
  assert.equal(noAudio.tracks[0].stopped, true, 'a track aberta foi parada');
});

test('stream sem track de áudio: "not-found"', async () => {
  const h = micHarness({ getUserMedia: async () => fakeStream(null) });
  await h.test.start(null);
  assert.equal(h.test.getSnapshot().error, 'not-found');
});

test('troca de microfone: libera o anterior antes de abrir o novo, com deviceId exato', async () => {
  const h = micHarness();
  await h.test.start('mic-a');
  await h.test.start('mic-b');
  assert.equal(h.tracks[0].stopped, true);
  assert.equal(h.meters[0].closed, true);
  assert.equal(h.tracks[1].stopped, false);
  assert.deepEqual((h.requests[1].audio as MediaTrackConstraints).deviceId, { exact: 'mic-b' });
  assert.equal((h.requests[1].audio as MediaTrackConstraints).echoCancellation, true, 'mesmo processamento da chamada');
  assert.equal(h.test.getSnapshot().deviceId, 'mic-b');
  assert.equal(h.clock.active(), 1, 'só um timer');

  // A track antiga desconectando depois não afeta o teste atual.
  h.tracks[0].unplug();
  assert.equal(h.test.getSnapshot().status, 'running');
});

test('stop() durante o pedido de permissão: o stream que chega depois é fechado na hora', async () => {
  const pending = deferred<MediaStream>();
  const track = new FakeTrack('late');
  const h = micHarness({ getUserMedia: () => pending.promise });
  const starting = h.test.start(null);
  assert.equal(h.test.getSnapshot().status, 'starting');
  h.test.stop();
  pending.resolve(fakeStream(track));
  await starting;
  assert.equal(track.stopped, true);
  assert.equal(h.test.getSnapshot().status, 'idle');
  assert.equal(h.meters.length, 0);
  assert.equal(h.test.hasLiveResources(), false);
});

test('troca rápida: a resposta antiga que chega por último não substitui a nova', async () => {
  const first = deferred<MediaStream>();
  const second = deferred<MediaStream>();
  const queue = [first, second];
  const h = micHarness({ getUserMedia: () => queue.shift()!.promise });
  const a = h.test.start('a');
  const b = h.test.start('b');
  const trackB = new FakeTrack('b');
  const trackA = new FakeTrack('a');
  second.resolve(fakeStream(trackB));
  await b;
  first.resolve(fakeStream(trackA));
  await a;
  assert.equal(h.test.getSnapshot().deviceId, 'b');
  assert.equal(trackA.stopped, true);
  assert.equal(trackB.stopped, false);
  h.test.stop();
});

test('permissão negada que chega depois de stop() não mostra erro', async () => {
  const pending = deferred<MediaStream>();
  const h = micHarness({ getUserMedia: () => pending.promise });
  const starting = h.test.start(null);
  h.test.stop();
  pending.reject(domError('NotAllowedError'));
  await starting;
  assert.equal(h.test.getSnapshot().status, 'idle');
});

test('encerramento: stop() para track, medidor e timer; é idempotente e reutilizável', async () => {
  const h = micHarness();
  let notifications = 0;
  const unsubscribe = h.test.subscribe(() => notifications++);
  await h.test.start(null);
  h.test.stop();
  assert.equal(h.tracks[0].stopped, true);
  assert.equal(h.meters[0].closed, true);
  assert.equal(h.clock.active(), 0);
  assert.equal(h.test.hasLiveResources(), false);
  assert.equal(h.test.getSnapshot().status, 'idle');

  const before = notifications;
  h.test.stop();
  assert.equal(notifications, before, 'segundo stop() não notifica');

  await h.test.start(null);
  assert.equal(h.test.getSnapshot().status, 'running', 'mesma instância volta a funcionar (StrictMode)');
  h.test.stop();
  unsubscribe();
});

test('privacidade: o snapshot só tem números, nenhuma amostra de áudio', async () => {
  const h = micHarness();
  await h.test.start(null);
  h.meters[0].tone(0.1);
  h.clock.advance(200);
  for (const value of Object.values(h.test.getSnapshot())) {
    assert.ok(!(value instanceof Float32Array), 'snapshot não expõe o buffer');
  }
  h.test.stop();
});

// --- SpeakerTest -------------------------------------------------------------

class FakeOutput implements ToneOutput {
  srcObject: MediaStream | null = null;
  paused = true;
  sinks: string[] = [];
  playError: Error | null = null;
  play() {
    if (this.playError) return Promise.reject(this.playError);
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
}

class SinkOutput extends FakeOutput {
  sinkError: Error | null = null;
  setSinkId(id: string) {
    if (this.sinkError) return Promise.reject(this.sinkError);
    this.sinks.push(id);
    return Promise.resolve();
  }
}

class FakeTone implements ToneSource {
  stream = fakeStream(new FakeTrack('tone'));
  closed = false;
  current = 0.05;
  level() {
    return this.current;
  }
  close() {
    this.closed = true;
  }
}

function speakerHarness(output: FakeOutput, overrides: Partial<SpeakerTestDeps> = {}) {
  const clock = makeClock();
  const tones: FakeTone[] = [];
  const test = new SpeakerTest({
    createTone: () => {
      const tone = new FakeTone();
      tones.push(tone);
      return tone;
    },
    createOutput: () => output,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    ...overrides,
  });
  return { test, clock, tones };
}

test('som de teste: curto, moderado e com duração conhecida', () => {
  const ms = toneDurationMs();
  assert.ok(ms > 500 && ms < 2000, `${ms} ms`);
  assert.ok(TEST_TONE_GAIN > 0 && TEST_TONE_GAIN <= 0.3);
  assert.ok(TEST_TONE_NOTES.every((n) => n.freq >= 200 && n.freq <= 2000));
  assert.equal(toneDurationMs([]), 0);
});

test('suporte à escolha de saída depende de setSinkId', () => {
  assert.equal(supportsOutputSelection({ setSinkId() {} }), true);
  assert.equal(supportsOutputSelection({}), false);
  assert.equal(supportsOutputSelection(undefined), false);
  // Node não tem HTMLMediaElement: o padrão é "sem suporte".
  assert.equal(supportsOutputSelection(), false);
});

test('saída de áudio: toca na saída escolhida, confirma por nível e libera tudo no fim', async () => {
  const output = new SinkOutput();
  const h = speakerHarness(output);
  await h.test.play('fone-usb');
  let snap = h.test.getSnapshot();
  assert.deepEqual(output.sinks, ['fone-usb']);
  assert.equal(snap.status, 'playing');
  assert.equal(snap.routed, true);
  assert.equal(output.paused, false);
  assert.equal(output.srcObject, h.tones[0].stream);

  h.clock.advance(100);
  snap = h.test.getSnapshot();
  assert.ok(snap.level > 0);
  assert.equal(snap.confirmed, true);

  h.clock.advance(toneDurationMs() + 500);
  snap = h.test.getSnapshot();
  assert.equal(snap.status, 'played');
  assert.equal(snap.confirmed, true);
  assert.equal(snap.level, 0);
  assert.equal(h.tones[0].closed, true);
  assert.equal(output.paused, true);
  assert.equal(output.srcObject, null);
  assert.equal(h.clock.active(), 0);
  assert.equal(h.test.hasLiveResources(), false);
});

test('som sem nível algum não é marcado como confirmado', async () => {
  const output = new SinkOutput();
  const h = speakerHarness(output);
  await h.test.play(null);
  h.tones[0].current = 0;
  h.clock.advance(toneDurationMs() + 500);
  assert.equal(h.test.getSnapshot().status, 'played');
  assert.equal(h.test.getSnapshot().confirmed, false);
});

test('navegador sem seleção de saída: toca no padrão, sem erro', async () => {
  const output = new FakeOutput(); // sem setSinkId
  const h = speakerHarness(output);
  await h.test.play('fone-usb');
  const snap = h.test.getSnapshot();
  assert.equal(snap.status, 'playing');
  assert.equal(snap.error, null);
  assert.equal(snap.routed, false, 'não finge que direcionou');
  h.clock.advance(toneDurationMs() + 500);
  assert.equal(h.test.getSnapshot().status, 'played');
});

test('saída padrão (null) não chama setSinkId', async () => {
  const output = new SinkOutput();
  const h = speakerHarness(output);
  await h.test.play(null);
  assert.deepEqual(output.sinks, []);
  assert.equal(h.test.getSnapshot().routed, false);
  h.test.stop();
});

test('saída desconectada: "device-unavailable" e nenhum som criado', async () => {
  const output = new SinkOutput();
  output.sinkError = domError('NotFoundError');
  const h = speakerHarness(output);
  await h.test.play('sumiu');
  const snap = h.test.getSnapshot();
  assert.equal(snap.status, 'error');
  assert.equal(snap.error, 'device-unavailable');
  assert.equal(h.tones.length, 0);
  assert.equal(h.test.hasLiveResources(), false);
});

test('saída não permitida: "device-not-allowed"', async () => {
  const output = new SinkOutput();
  output.sinkError = domError('NotAllowedError');
  const h = speakerHarness(output);
  await h.test.play('x');
  assert.equal(h.test.getSnapshot().error, 'device-not-allowed');
});

test('autoplay bloqueado: "playback-blocked" e o som é fechado', async () => {
  const output = new SinkOutput();
  output.playError = domError('NotAllowedError');
  const h = speakerHarness(output);
  await h.test.play(null);
  assert.equal(h.test.getSnapshot().error, 'playback-blocked');
  assert.equal(h.tones[0].closed, true);
  assert.equal(h.test.hasLiveResources(), false);
});

test('sem Web Audio: "unsupported"', async () => {
  const h = speakerHarness(new SinkOutput(), { createTone: () => null });
  await h.test.play(null);
  assert.equal(h.test.getSnapshot().error, 'unsupported');
  assert.equal(h.test.hasLiveResources(), false);
});

test('encerramento: stop() no meio do som libera tudo; tocar de novo funciona', async () => {
  const output = new SinkOutput();
  const h = speakerHarness(output);
  await h.test.play('a');
  h.clock.advance(100);
  h.test.stop();
  assert.equal(h.test.getSnapshot().status, 'idle');
  assert.equal(h.tones[0].closed, true);
  assert.equal(output.srcObject, null);
  assert.equal(h.clock.active(), 0);
  assert.equal(h.test.hasLiveResources(), false);
  h.test.stop(); // idempotente

  await h.test.play('a');
  assert.equal(h.test.getSnapshot().status, 'playing');
  assert.equal(h.tones.length, 2);
  h.test.stop();
});

test('stop() enquanto setSinkId está pendente: nada toca depois', async () => {
  const sink = deferred<void>();
  const output = new FakeOutput() as FakeOutput & { setSinkId: (id: string) => Promise<void> };
  output.setSinkId = () => sink.promise;
  const h = speakerHarness(output);
  const playing = h.test.play('lento');
  h.test.stop();
  sink.resolve();
  await playing;
  assert.equal(h.tones.length, 0);
  assert.equal(output.paused, true);
  assert.equal(h.test.getSnapshot().status, 'idle');
  assert.equal(h.test.hasLiveResources(), false);
});
