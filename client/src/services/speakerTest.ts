// client/src/services/speakerTest.ts
// Teste da saída de áudio do lobby: toca um som curto no dispositivo escolhido.
//
// O som é sintetizado na hora (Web Audio, sem arquivo) e sai por um
// <audio> com setSinkId: o mesmo caminho que o áudio da chamada usa para
// trocar de saída, então se o teste toca, a chamada toca no mesmo lugar.
// Cada reprodução usa AudioContext e elemento próprios, fechados ao terminar.
//
// Sem imports em tempo de execução (só tipos): testado direto pelo node --test.

// --- som de teste ------------------------------------------------------------

export interface ToneNote {
  /** Hz. */
  freq: number;
  /** Início, em segundos a partir do começo do som. */
  start: number;
  /** Duração até o fim do decaimento, em segundos. */
  duration: number;
}

/**
 * Som de teste do Velt: quatro notas ascendentes que se sobrepõem (Lá, Dó#,
 * Mi, Lá agudo), senoidais com ataque curto e decaimento suave. ~1,2 s.
 * Faixa de 440 a 880 Hz: audível em alto-falante de notebook e em fone.
 */
export const TEST_TONE_NOTES: readonly ToneNote[] = Object.freeze([
  { freq: 440, start: 0, duration: 0.4 },
  { freq: 554.37, start: 0.18, duration: 0.4 },
  { freq: 659.25, start: 0.36, duration: 0.4 },
  { freq: 880, start: 0.54, duration: 0.65 },
]);

/** Ganho de pico de cada nota (~ -14 dBFS somadas): claro sem assustar quem está de fone. */
export const TEST_TONE_GAIN = 0.2;

/** Duração total do som, em ms. */
export function toneDurationMs(notes: readonly ToneNote[] = TEST_TONE_NOTES): number {
  return Math.round(Math.max(0, ...notes.map((n) => n.start + n.duration)) * 1000);
}

/** Folga depois do som para o elemento esvaziar o buffer antes de ser fechado. */
const TAIL_MS = 250;
const LEVEL_TICK_MS = 50;

// --- suporte -----------------------------------------------------------------

/**
 * Dá para escolher a saída? Exige HTMLMediaElement.setSinkId (Chrome, Edge,
 * WebView2 e Firefox 116+; Safari não). Sem isso o som toca no padrão do sistema.
 */
export function supportsOutputSelection(
  proto: object | undefined = typeof HTMLMediaElement === 'undefined' ? undefined : HTMLMediaElement.prototype,
): boolean {
  return proto !== undefined && 'setSinkId' in proto;
}

// --- controlador -------------------------------------------------------------

/** Som de teste já agendado. A implementação do navegador fica em audioTestBrowser.ts. */
export interface ToneSource {
  /** Stream com o som (MediaStreamAudioDestinationNode). */
  stream: MediaStream;
  /** RMS atual do som (0..1): prova que há áudio saindo, e anima o medidor. */
  level(): number;
  /** Para os osciladores e fecha o AudioContext. */
  close(): void;
}

/** O que o teste usa de um HTMLAudioElement. */
export interface ToneOutput {
  srcObject: MediaStream | null;
  setSinkId?: (sinkId: string) => Promise<void>;
  play(): Promise<void>;
  pause(): void;
}

export interface SpeakerTestDeps {
  /** null = sem Web Audio. */
  createTone: () => ToneSource | null;
  createOutput: () => ToneOutput;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (id: unknown) => void;
}

export type SpeakerTestStatus = 'idle' | 'playing' | 'played' | 'error';

export type SpeakerTestError =
  /** Sem Web Audio. */
  | 'unsupported'
  /** A saída escolhida não existe mais (desconectada). */
  | 'device-unavailable'
  /** O navegador não deixou usar a saída escolhida. */
  | 'device-not-allowed'
  /** Política de autoplay bloqueou o som. */
  | 'playback-blocked'
  | 'unknown';

export interface SpeakerTestSnapshot {
  status: SpeakerTestStatus;
  error: SpeakerTestError | null;
  /** Saída pedida (null = padrão do sistema). */
  sinkId: string | null;
  /** O som foi direcionado à saída pedida. false = tocou no padrão (sem suporte ou sem escolha). */
  routed: boolean;
  /** Nível do som tocando agora (0..1). */
  level: number;
  /** O som chegou a ter nível > 0 enquanto tocava: confirmação técnica da reprodução. */
  confirmed: boolean;
}

const IDLE: SpeakerTestSnapshot = Object.freeze({
  status: 'idle',
  error: null,
  sinkId: null,
  routed: false,
  level: 0,
  confirmed: false,
});

function errorName(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const name = (error as { name: unknown }).name;
    if (typeof name === 'string') return name;
  }
  return '';
}

/** Erro do setSinkId. */
export function classifySinkError(error: unknown): SpeakerTestError {
  switch (errorName(error)) {
    case 'NotFoundError':
      return 'device-unavailable';
    case 'NotAllowedError':
    case 'SecurityError':
      return 'device-not-allowed';
    default:
      return 'unknown';
  }
}

/** Erro do play(). */
export function classifyPlayError(error: unknown): SpeakerTestError {
  return errorName(error) === 'NotAllowedError' ? 'playback-blocked' : 'unknown';
}

/** Sessão de teste da saída. Compatível com useSyncExternalStore. */
export class SpeakerTest {
  private readonly deps: SpeakerTestDeps;
  private readonly listeners = new Set<() => void>();
  private snapshot: SpeakerTestSnapshot = IDLE;
  private generation = 0;
  private output: ToneOutput | null = null;
  private tone: ToneSource | null = null;
  private doneTimer: unknown = null;
  private levelTimer: unknown = null;

  constructor(deps: SpeakerTestDeps) {
    this.deps = deps;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SpeakerTestSnapshot => this.snapshot;

  hasLiveResources(): boolean {
    return this.output !== null || this.tone !== null || this.doneTimer !== null || this.levelTimer !== null;
  }

  /** Toca o som de teste na saída pedida (null = padrão). Reinicia se já estiver tocando. */
  async play(sinkId: string | null = null): Promise<void> {
    const generation = ++this.generation;
    this.release();
    this.set({ ...IDLE, status: 'playing', sinkId });

    const output = this.deps.createOutput();
    this.output = output;

    let routed = false;
    if (sinkId && typeof output.setSinkId === 'function') {
      try {
        await output.setSinkId(sinkId);
        routed = true;
      } catch (error: unknown) {
        if (generation !== this.generation) return;
        this.fail(classifySinkError(error), sinkId);
        return;
      }
      if (generation !== this.generation) return;
    }

    const tone = this.deps.createTone();
    if (!tone) {
      this.fail('unsupported', sinkId);
      return;
    }
    this.tone = tone;
    output.srcObject = tone.stream;

    try {
      await output.play();
    } catch (error: unknown) {
      if (generation !== this.generation) return;
      this.fail(classifyPlayError(error), sinkId);
      return;
    }
    if (generation !== this.generation) return;

    this.set({ ...this.snapshot, routed });
    this.levelTimer = (this.deps.setInterval ?? ((fn, ms) => setInterval(fn, ms)))(() => {
      const level = this.tone?.level() ?? 0;
      this.set({ ...this.snapshot, level, confirmed: this.snapshot.confirmed || level > 0 });
    }, LEVEL_TICK_MS);
    this.doneTimer = (this.deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms)))(() => {
      this.doneTimer = null;
      const { confirmed } = this.snapshot;
      this.release();
      this.set({ ...this.snapshot, status: 'played', level: 0, confirmed });
    }, toneDurationMs() + TAIL_MS);
  }

  /** Interrompe o som e libera tudo. Idempotente. */
  stop(): void {
    this.generation++;
    const wasIdle = this.snapshot.status === 'idle' && !this.hasLiveResources();
    this.release();
    if (!wasIdle) this.set({ ...IDLE, sinkId: this.snapshot.sinkId });
  }

  private fail(error: SpeakerTestError, sinkId: string | null): void {
    this.release();
    this.set({ ...IDLE, status: 'error', error, sinkId });
  }

  private release(): void {
    if (this.doneTimer !== null) {
      (this.deps.clearTimeout ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>)))(this.doneTimer);
      this.doneTimer = null;
    }
    if (this.levelTimer !== null) {
      (this.deps.clearInterval ?? ((id) => clearInterval(id as ReturnType<typeof setInterval>)))(this.levelTimer);
      this.levelTimer = null;
    }
    if (this.output) {
      this.output.pause();
      this.output.srcObject = null;
      this.output = null;
    }
    this.tone?.close();
    this.tone = null;
  }

  private set(next: SpeakerTestSnapshot): void {
    this.snapshot = next;
    this.listeners.forEach((listener) => listener());
  }
}
