// client/src/services/micTest.ts
// Teste de microfone do lobby: mede o nível e diagnostica a captação antes da chamada.
//
// Independente da chamada: stream, medidor (AudioContext próprio) e timer são
// do teste e são liberados no stop(). Não usa o AudioContext compartilhado, o
// detector de voz, o PTT nem o volume por participante.
//
// Privacidade: as amostras são lidas só para calcular nível e pico, quadro a
// quadro, e descartadas. Nada é gravado, guardado ou transmitido.
//
// Sem imports em tempo de execução (só tipos): testado direto pelo node --test,
// com getUserMedia, medidor e relógio injetados.

// --- medição -----------------------------------------------------------------

/** Intervalo de leitura do medidor (~20 quadros/s). */
export const MIC_TEST_TICK_MS = 50;

/** Amostra a partir da qual conta como no limite da escala (0 dBFS). */
const CLIP_SAMPLE = 0.99;
/** Amostras no limite num mesmo quadro para considerar o quadro saturado (ignora um pico isolado). */
const CLIP_MIN_SAMPLES = 3;

export interface LevelFrame {
  /** RMS linear (0..1, 1 = 0 dBFS): mesma escala do detector de voz. */
  rms: number;
  /** Maior amostra absoluta do quadro. */
  peak: number;
  /** O quadro encostou no teto da escala. */
  clipped: boolean;
}

/** Mede um quadro de amostras no domínio do tempo (-1..1). */
export function measureFrame(samples: Float32Array): LevelFrame {
  const n = samples.length;
  if (n === 0) return { rms: 0, peak: 0, clipped: false };
  let sum = 0;
  let peak = 0;
  let atLimit = 0;
  for (let i = 0; i < n; i++) {
    const v = samples[i];
    const a = Math.abs(v);
    sum += v * v;
    if (a > peak) peak = a;
    if (a >= CLIP_SAMPLE) atLimit++;
  }
  return { rms: Math.sqrt(sum / n), peak, clipped: atLimit >= CLIP_MIN_SAMPLES };
}

export const DBFS_FLOOR = -100;

/** Nível linear em dBFS, com piso em DBFS_FLOOR (silêncio absoluto não vira -Infinity). */
export function toDbfs(linear: number): number {
  return linear > 0 ? Math.max(DBFS_FLOOR, 20 * Math.log10(linear)) : DBFS_FLOOR;
}

/** Parte de baixo do medidor: -60 dBFS = vazio, 0 dBFS = cheio. */
export const METER_MIN_DBFS = -60;

/** Posição no medidor (0..1). Escala em dB: acompanha a percepção de volume, não a amplitude. */
export function meterFraction(linear: number): number {
  const fraction = (toDbfs(linear) - METER_MIN_DBFS) / -METER_MIN_DBFS;
  return Math.min(1, Math.max(0, fraction));
}

// --- diagnóstico -------------------------------------------------------------

export type InputQuality =
  /** Ainda medindo: o usuário tem alguns segundos para falar. */
  | 'waiting'
  /** Silêncio digital: microfone mudo no hardware/sistema ou dispositivo errado. */
  | 'no-signal'
  /** Há som, mas a fala não chega ao nível que os outros ouvem bem. */
  | 'too-low'
  /** Fala num nível bom. */
  | 'good'
  /** Picos no teto da escala: a voz chega distorcida. */
  | 'clipping';

export interface QualityConfig {
  /** Pico abaixo disto é silêncio digital (~ -70 dBFS). Um microfone ligado sempre capta algum ruído. */
  silenceLevel: number;
  /**
   * RMS de fala boa. É o mesmo nível que liga o indicador de voz na chamada
   * (DEFAULT_VAD.onLevel, ~ -40 dBFS); um teste garante que os dois não divergem.
   */
  speechLevel: number;
  /** RMS abaixo do qual a captação para (DEFAULT_VAD.offLevel, ~ -48 dBFS). Histerese do indicador. */
  pickupOffLevel: number;
  /** Silêncio digital contínuo por este tempo = sem sinal. */
  noSignalMs: number;
  /** Tempo para o usuário começar a falar antes de concluir que o nível está baixo. */
  speakGraceMs: number;
  /** Janela de fala considerada: pausas entre frases não derrubam o diagnóstico. */
  speechWindowMs: number;
  /** Janela da saturação. */
  clipWindowMs: number;
  /** Quadros saturados na janela para avisar (um estalo isolado não conta). */
  clipFrames: number;
}

export const DEFAULT_QUALITY: QualityConfig = Object.freeze({
  silenceLevel: 0.0003,
  speechLevel: 0.01,
  pickupOffLevel: 0.004,
  noSignalMs: 3000,
  speakGraceMs: 5000,
  speechWindowMs: 8000,
  clipWindowMs: 3000,
  clipFrames: 2,
});

interface TimedFrame extends LevelFrame {
  t: number;
}

/** Histórico curto de quadros (só números: nenhuma amostra de áudio é guardada). */
export interface QualityHistory {
  startedAt: number;
  frames: readonly TimedFrame[];
}

export function createQualityHistory(startedAt: number): QualityHistory {
  return { startedAt, frames: [] };
}

/** Acrescenta um quadro e descarta o que saiu da maior janela. Não muta o histórico recebido. */
export function pushFrame(
  history: QualityHistory,
  frame: LevelFrame,
  now: number,
  config: QualityConfig = DEFAULT_QUALITY,
): QualityHistory {
  const keep = Math.max(config.noSignalMs, config.speechWindowMs, config.clipWindowMs);
  const frames = history.frames.filter((f) => now - f.t < keep);
  frames.push({ ...frame, t: now });
  return { startedAt: history.startedAt, frames };
}

export function assessQuality(history: QualityHistory, now: number, config: QualityConfig = DEFAULT_QUALITY): InputQuality {
  const within = (ms: number): TimedFrame[] => history.frames.filter((f) => now - f.t < ms);
  const elapsed = now - history.startedAt;

  // Saturação primeiro: é o problema mais audível para os outros.
  if (within(config.clipWindowMs).filter((f) => f.clipped).length >= config.clipFrames) return 'clipping';

  const recent = within(config.noSignalMs);
  if (elapsed >= config.noSignalMs && recent.length > 0 && recent.every((f) => f.peak < config.silenceLevel)) {
    return 'no-signal';
  }

  if (within(config.speechWindowMs).some((f) => f.rms >= config.speechLevel)) return 'good';
  return elapsed < config.speakGraceMs ? 'waiting' : 'too-low';
}

// --- indicador de captação ---------------------------------------------------

export interface PickupState {
  active: boolean;
  above: number;
  below: number;
}

export const INITIAL_PICKUP: PickupState = Object.freeze({ active: false, above: 0, below: 0 });

/** Liga em ~100 ms de fala e desliga após ~600 ms abaixo do limiar: não pisca entre sílabas. */
const PICKUP_ATTACK_TICKS = 2;
const PICKUP_RELEASE_TICKS = Math.round(600 / MIC_TEST_TICK_MS);

/** "Captando voz": mesma histerese do indicador de voz da chamada, em ticks do teste. */
export function stepPickup(state: PickupState, rms: number, config: QualityConfig = DEFAULT_QUALITY): PickupState {
  const above = rms >= config.speechLevel ? state.above + 1 : 0;
  const below = rms < config.pickupOffLevel ? state.below + 1 : 0;
  let active = state.active;
  if (!active && above >= PICKUP_ATTACK_TICKS) active = true;
  else if (active && below >= PICKUP_RELEASE_TICKS) active = false;
  return { active, above, below };
}

// --- erros -------------------------------------------------------------------

export type MicTestError =
  /** Usuário ou sistema negou o acesso ao microfone. */
  | 'permission-denied'
  /** Nenhum microfone, ou o escolhido não existe mais. */
  | 'not-found'
  /** Microfone ocupado por outro app ou falha do driver. */
  | 'busy'
  /** Sem getUserMedia/Web Audio (contexto inseguro ou navegador antigo). */
  | 'unsupported'
  | 'unknown';

function errorName(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const name = (error as { name: unknown }).name;
    if (typeof name === 'string') return name;
  }
  return '';
}

/** Traduz o erro do getUserMedia (nomes atuais e os antigos do Chrome). */
export function classifyMicError(error: unknown): MicTestError {
  switch (errorName(error)) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'permission-denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return 'not-found';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'busy';
    default:
      return 'unknown';
  }
}

// --- controlador -------------------------------------------------------------

/** Medidor de nível de um stream. A implementação do navegador fica em audioTestBrowser.ts. */
export interface LevelMeter {
  /** Quadro atual, domínio do tempo (-1..1). Pode reaproveitar o mesmo buffer. */
  read(): Float32Array;
  /** Desconecta e fecha o AudioContext próprio do medidor. */
  close(): void;
}

export interface MicTestDeps {
  /** undefined = navegador sem getUserMedia (ou página fora de HTTPS). */
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  /** null = sem Web Audio. */
  createMeter: (stream: MediaStream) => LevelMeter | null;
  /** Constraints de áudio da chamada, para medir o mesmo processamento. */
  constraints?: MediaTrackConstraints;
  now?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (id: unknown) => void;
  quality?: QualityConfig;
}

export type MicTestStatus = 'idle' | 'starting' | 'running' | 'disconnected' | 'error';

export interface MicTestSnapshot {
  status: MicTestStatus;
  error: MicTestError | null;
  /** Dispositivo pedido (ou o efetivo, depois de aberto). null = padrão do sistema. */
  deviceId: string | null;
  deviceLabel: string;
  /** RMS do último quadro. */
  level: number;
  /** Pico do último quadro. */
  peak: number;
  /** Captando voz agora. */
  picking: boolean;
  quality: InputQuality;
}

const IDLE: MicTestSnapshot = Object.freeze({
  status: 'idle',
  error: null,
  deviceId: null,
  deviceLabel: '',
  level: 0,
  peak: 0,
  picking: false,
  quality: 'waiting',
});

function stopTracks(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop());
}

/**
 * Sessão de teste do microfone. Compatível com useSyncExternalStore
 * (subscribe/getSnapshot). Reutilizável: start() de novo troca o microfone,
 * stop() libera tudo e volta a idle.
 */
export class MicTest {
  private readonly deps: MicTestDeps;
  private readonly listeners = new Set<() => void>();
  private snapshot: MicTestSnapshot = IDLE;
  /** Cada start()/stop() invalida as aberturas ainda pendentes. */
  private generation = 0;
  private stream: MediaStream | null = null;
  private track: MediaStreamTrack | null = null;
  private meter: LevelMeter | null = null;
  private timer: unknown = null;
  private history: QualityHistory = createQualityHistory(0);
  private pickup: PickupState = INITIAL_PICKUP;

  constructor(deps: MicTestDeps) {
    this.deps = deps;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): MicTestSnapshot => this.snapshot;

  /** Recursos vivos (diagnóstico e testes): stream, medidor e timer. */
  hasLiveResources(): boolean {
    return this.stream !== null || this.meter !== null || this.timer !== null;
  }

  /** Abre o microfone (null = padrão) e começa a medir. Troca o microfone se já estiver rodando. */
  async start(deviceId: string | null = null): Promise<void> {
    const generation = ++this.generation;
    // Libera o anterior antes de abrir o novo: alguns drivers não abrem o mesmo hardware duas vezes.
    this.release();

    if (!this.deps.getUserMedia) {
      this.set({ ...IDLE, status: 'error', error: 'unsupported', deviceId });
      return;
    }
    this.set({ ...IDLE, status: 'starting', deviceId });

    const audio: MediaTrackConstraints = { ...(this.deps.constraints ?? {}) };
    if (deviceId) audio.deviceId = { exact: deviceId };

    let stream: MediaStream;
    try {
      stream = await this.deps.getUserMedia({ audio, video: false });
    } catch (error: unknown) {
      if (generation !== this.generation) return;
      this.set({ ...IDLE, status: 'error', error: classifyMicError(error), deviceId });
      return;
    }

    // stop() ou outra troca chegou enquanto a permissão estava aberta: este stream já nasce órfão.
    if (generation !== this.generation) {
      stopTracks(stream);
      return;
    }

    const track = stream.getAudioTracks()[0];
    if (!track || track.readyState === 'ended') {
      stopTracks(stream);
      this.set({ ...IDLE, status: 'error', error: 'not-found', deviceId });
      return;
    }

    const meter = this.deps.createMeter(stream);
    if (!meter) {
      stopTracks(stream);
      this.set({ ...IDLE, status: 'error', error: 'unsupported', deviceId });
      return;
    }

    this.stream = stream;
    this.track = track;
    this.meter = meter;
    track.addEventListener('ended', this.handleEnded);
    this.history = createQualityHistory(this.now());
    this.pickup = INITIAL_PICKUP;
    this.timer = (this.deps.setInterval ?? ((fn, ms) => setInterval(fn, ms)))(this.tick, MIC_TEST_TICK_MS);

    this.set({
      ...IDLE,
      status: 'running',
      deviceId: track.getSettings().deviceId ?? deviceId,
      deviceLabel: track.label,
    });
  }

  /** Para o teste e libera microfone, medidor e timer. Idempotente. */
  stop(): void {
    this.generation++;
    const wasIdle = this.snapshot.status === 'idle' && !this.hasLiveResources();
    this.release();
    if (!wasIdle) this.set({ ...IDLE, deviceId: this.snapshot.deviceId, deviceLabel: this.snapshot.deviceLabel });
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private readonly tick = (): void => {
    if (!this.meter) return;
    const config = this.deps.quality ?? DEFAULT_QUALITY;
    const frame = measureFrame(this.meter.read());
    const now = this.now();
    this.history = pushFrame(this.history, frame, now, config);
    this.pickup = stepPickup(this.pickup, frame.rms, config);
    this.set({
      ...this.snapshot,
      level: frame.rms,
      peak: frame.peak,
      picking: this.pickup.active,
      quality: assessQuality(this.history, now, config),
    });
  };

  /** Microfone desconectado (ou revogado pelo sistema) com o teste rodando. */
  private readonly handleEnded = (): void => {
    const { deviceId, deviceLabel } = this.snapshot;
    this.generation++;
    this.release();
    this.set({ ...IDLE, status: 'disconnected', deviceId, deviceLabel });
  };

  private release(): void {
    if (this.timer !== null) {
      (this.deps.clearInterval ?? ((id) => clearInterval(id as ReturnType<typeof setInterval>)))(this.timer);
      this.timer = null;
    }
    this.track?.removeEventListener('ended', this.handleEnded);
    this.track = null;
    this.meter?.close();
    this.meter = null;
    if (this.stream) stopTracks(this.stream);
    this.stream = null;
  }

  private set(next: MicTestSnapshot): void {
    this.snapshot = next;
    this.listeners.forEach((listener) => listener());
  }
}
