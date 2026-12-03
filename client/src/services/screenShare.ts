// client/src/services/screenShare.ts
//
// Compartilhamento de tela: regras puras e a máquina de estados da captura
// (sem React e sem WebRTC), testadas em tests/screenShare.test.ts.
//
// A captura em si é do navegador (getDisplayMedia). Aqui fica:
// - quando o recurso existe e o que esperar de áudio em cada plataforma;
// - os erros do seletor nativo (cancelar não é erro);
// - o ciclo de vida: iniciar, trocar a fonte, parar, fim pelo sistema e
//   descarte ao sair da sala, inclusive com o seletor ainda aberto.

// Texto de copy/ sem imports (o teste resolve o '.ts' com registerHooks).
import { SCREEN_SHARE_AUDIO } from '../copy/screenShareText';

/** Tipo de superfície capturada (MediaTrackSettings.displaySurface). */
export type DisplaySurface = 'monitor' | 'window' | 'browser' | 'unknown';

/**
 * O que o navegador consegue capturar de áudio junto com a tela:
 * - system: Chromium no Windows/ChromeOS (áudio do sistema ao compartilhar a
 *   tela inteira, áudio da aba ao compartilhar uma aba);
 * - tab: Chromium no macOS/Linux (só áudio de aba);
 * - none: Firefox, Safari e o resto (só vídeo).
 * É uma expectativa: o que vale é a track que a captura devolve (hasAudio).
 */
export type AudioCapability = 'system' | 'tab' | 'none';

/** Motivo do fim de um compartilhamento. */
export type EndReason = 'user' | 'ended' | 'left';

/** Track/stream mínimos que a máquina de estados usa (MediaStreamTrack/MediaStream reais cabem aqui). */
export interface CaptureTrack {
  readonly kind: string;
  readonly readyState: MediaStreamTrackState;
  contentHint: string;
  stop(): void;
  getSettings(): { displaySurface?: string };
  addEventListener(type: 'ended', listener: () => void): void;
  removeEventListener(type: 'ended', listener: () => void): void;
}

export interface CaptureStream {
  getTracks(): CaptureTrack[];
  getVideoTracks(): CaptureTrack[];
  getAudioTracks(): CaptureTrack[];
}

export type ShareStatus = 'idle' | 'picking' | 'active';

export interface ScreenShareState<S extends CaptureStream = CaptureStream> {
  /** picking = seletor nativo aberto (iniciar ou trocar; ao trocar, `stream` segue no ar). */
  status: ShareStatus;
  stream: S | null;
  surface: DisplaySurface | null;
  /** A captura veio com áudio (aba ou sistema). */
  hasAudio: boolean;
  /** Última falha legível. Cancelar o seletor não gera erro. */
  error: string | null;
  /** Como terminou o último compartilhamento (null enquanto nada terminou). */
  endedBy: EndReason | null;
}

export const IDLE_SHARE: ScreenShareState<never> = Object.freeze({
  status: 'idle',
  stream: null,
  surface: null,
  hasAudio: false,
  error: null,
  endedBy: null,
});

/**
 * Resultado de start():
 * - started/replaced: no ar com a fonte nova;
 * - cancelled: o usuário fechou o seletor (nada muda);
 * - failed: erro (ver state.error); um compartilhamento anterior continua;
 * - busy: o seletor já está aberto;
 * - aborted: parado ou descartado enquanto o seletor estava aberto (a captura
 *   que chegar depois é encerrada na hora).
 */
export type StartResult = 'started' | 'replaced' | 'cancelled' | 'failed' | 'busy' | 'aborted';

export interface ScreenShareHost<S extends CaptureStream> {
  /** Abre o seletor nativo (getDisplayMedia). */
  capture(withAudio: boolean): Promise<S>;
  onChange(state: ScreenShareState<S>): void;
}

export interface ScreenShareController<S extends CaptureStream> {
  getState(): ScreenShareState<S>;
  /** Inicia, ou troca a fonte se já estiver compartilhando. */
  start(withAudio: boolean): Promise<StartResult>;
  /** Para o compartilhamento e invalida um seletor aberto. */
  stop(reason?: EndReason): void;
  /** Para tudo de vez (sair da sala). Depois disso start() não faz nada. */
  dispose(): void;
}

const MOBILE_UA = /Android|iPhone|iPad|iPod|Mobile/i;

/**
 * getDisplayMedia existe e é utilizável. Celulares ficam de fora: o Chrome
 * Android e o Safari iOS não compartilham tela pela web.
 */
export function isScreenShareSupported(
  mediaDevices: { getDisplayMedia?: unknown } | undefined,
  userAgent: string,
): boolean {
  return typeof mediaDevices?.getDisplayMedia === 'function' && !MOBILE_UA.test(userAgent);
}

/** Ver AudioCapability. Edge e WebView2 (Tauri) contam como Chromium. */
export function audioCapability(userAgent: string): AudioCapability {
  // "HeadlessChrome/" (automação) também é Chromium.
  const chromium = /(?:\b|Headless)(?:Chrome|Chromium|Edg)\/\d/.test(userAgent) && !/\bFirefox\//.test(userAgent);
  if (!chromium || MOBILE_UA.test(userAgent)) return 'none';
  return /Windows NT|CrOS/.test(userAgent) ? 'system' : 'tab';
}

/** Texto de ajuda sobre áudio para a interface. */
export function audioHint(capability: AudioCapability): string {
  switch (capability) {
    case 'system':
      return SCREEN_SHARE_AUDIO.audioPickOption;
    case 'tab':
      return SCREEN_SHARE_AUDIO.audioTabOnly;
    case 'none':
      return SCREEN_SHARE_AUDIO.audioNotCaptured;
  }
}

/**
 * Opções do getDisplayMedia. Os campos marcados como dica só existem no
 * Chromium e são ignorados nos outros navegadores.
 */
export function displayMediaOptions(withAudio: boolean): DisplayMediaStreamOptions {
  const options: DisplayMediaStreamOptions & Record<string, unknown> = {
    video: {
      width: { max: 1920 },
      height: { max: 1080 },
      frameRate: { ideal: 60, max: 60 },
    },
    // Áudio de tela é conteúdo (música, jogo): sem o processamento de voz.
    audio: withAudio
      ? ({
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          // Dica: não capturar o próprio Velt (a voz dos outros voltaria para eles).
          restrictOwnAudio: true,
        } as MediaTrackConstraints)
      : false,
    // Dicas do Chromium:
    selfBrowserSurface: 'exclude', // não oferecer a própria aba do Velt (efeito espelho)
    surfaceSwitching: 'include', // botão "compartilhar esta aba" na barra do navegador
    systemAudio: withAudio ? 'include' : 'exclude',
    monitorTypeSurfaces: 'include',
  };
  return options;
}

export function surfaceOf(track: Pick<CaptureTrack, 'getSettings'> | undefined): DisplaySurface {
  const surface = track?.getSettings().displaySurface;
  return surface === 'monitor' || surface === 'window' || surface === 'browser' ? surface : 'unknown';
}

export function surfaceLabel(surface: DisplaySurface | null): string {
  switch (surface) {
    case 'monitor':
      return 'Tela inteira';
    case 'window':
      return 'Janela';
    case 'browser':
      return 'Aba do navegador';
    default:
      return 'Tela';
  }
}

/**
 * Dica de conteúdo do vídeo: 'detail' prioriza nitidez (texto de uma aba),
 * 'motion' prioriza fluidez (jogo em janela ou tela cheia, o caso comum aqui).
 */
export function contentHintFor(surface: DisplaySurface): 'detail' | 'motion' {
  return surface === 'browser' ? 'detail' : 'motion';
}

export type DisplayFailure = { kind: 'cancelled' } | { kind: 'error'; message: string };

/** Erro do getDisplayMedia em algo apresentável. Cancelar o seletor não é erro. */
export function classifyDisplayError(error: unknown): DisplayFailure {
  const name = typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined;
  const message = typeof error === 'object' && error !== null ? String((error as { message?: unknown }).message ?? '') : '';
  switch (name) {
    case 'NotAllowedError':
      // O Chromium usa o mesmo erro para "cancelou" e "o sistema bloqueou".
      if (/system/i.test(message)) {
        return {
          kind: 'error',
          message: 'O sistema bloqueou a captura de tela. Libere a gravação de tela para o navegador/app nas configurações do sistema.',
        };
      }
      return { kind: 'cancelled' };
    case 'AbortError':
      return { kind: 'error', message: 'A captura foi interrompida antes de começar. Tente de novo.' };
    case 'NotReadableError':
      return { kind: 'error', message: 'Não foi possível capturar a fonte escolhida (ela pode estar protegida ou em uso).' };
    case 'NotFoundError':
      return { kind: 'error', message: 'Nenhuma tela ou janela disponível para compartilhar.' };
    case 'InvalidStateError':
      return { kind: 'error', message: 'O compartilhamento precisa começar a partir de um clique.' };
    case 'NotSupportedError':
    case 'TypeError':
      return { kind: 'error', message: 'Este navegador não permite compartilhar a tela.' };
    default:
      return { kind: 'error', message: 'Não foi possível compartilhar a tela.' };
  }
}

function stopAll(stream: CaptureStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * Máquina de estados do compartilhamento.
 *
 * Cada start() recebe uma geração; stop()/dispose() avançam a geração, então
 * uma captura que chega depois (seletor aberto ao sair da sala) é encerrada na
 * hora em vez de ficar transmitindo. Trocar a fonte só solta a captura antiga
 * depois que a nova chegou: cancelar a troca mantém a fonte atual no ar.
 */
export function createScreenShare<S extends CaptureStream>(host: ScreenShareHost<S>): ScreenShareController<S> {
  let state: ScreenShareState<S> = IDLE_SHARE;
  let generation = 0;
  let disposed = false;
  let detachEnded: (() => void) | null = null;

  const set = (patch: Partial<ScreenShareState<S>>): void => {
    state = { ...state, ...patch };
    if (!disposed) host.onChange(state);
  };

  const release = (stream: S | null): void => {
    detachEnded?.();
    detachEnded = null;
    stopAll(stream);
  };

  const stop = (reason: EndReason = 'user'): void => {
    generation++; // um seletor aberto passa a ser descartado
    const current = state.stream;
    if (!current && state.status !== 'picking') return;
    release(current);
    set({ status: 'idle', stream: null, surface: null, hasAudio: false, endedBy: current ? reason : state.endedBy });
  };

  const start = async (withAudio: boolean): Promise<StartResult> => {
    if (disposed) return 'aborted';
    if (state.status === 'picking') return 'busy';
    const mine = ++generation;
    set({ status: 'picking', error: null, endedBy: null });

    let fresh: S;
    try {
      fresh = await host.capture(withAudio);
    } catch (error: unknown) {
      if (mine !== generation || disposed) return 'aborted';
      const failure = classifyDisplayError(error);
      // Lido agora: a fonte anterior pode ter terminado com o seletor aberto.
      set({ status: state.stream ? 'active' : 'idle', error: failure.kind === 'error' ? failure.message : null });
      return failure.kind === 'cancelled' ? 'cancelled' : 'failed';
    }

    if (mine !== generation || disposed) {
      stopAll(fresh);
      return 'aborted';
    }

    const video = fresh.getVideoTracks()[0];
    if (!video || video.readyState === 'ended') {
      stopAll(fresh);
      set({ status: state.stream ? 'active' : 'idle', error: 'A fonte escolhida não entregou vídeo.' });
      return 'failed';
    }

    const previous = state.stream;
    release(previous);

    const surface = surfaceOf(video);
    video.contentHint = contentHintFor(surface);

    // "Parar compartilhamento" do navegador, janela fechada, aba fechada,
    // bloqueio de tela/permissão revogada no sistema: a track termina sozinha.
    const onEnded = (): void => {
      if (state.stream !== fresh) return;
      if (state.status === 'picking') {
        // Trocando de fonte: solta a antiga e espera o seletor.
        release(fresh);
        set({ stream: null, surface: null, hasAudio: false, endedBy: 'ended' });
        return;
      }
      stop('ended');
    };
    video.addEventListener('ended', onEnded);
    detachEnded = () => video.removeEventListener('ended', onEnded);

    set({
      status: 'active',
      stream: fresh,
      surface,
      hasAudio: fresh.getAudioTracks().length > 0,
      error: null,
      endedBy: null,
    });
    return previous ? 'replaced' : 'started';
  };

  return {
    getState: () => state,
    start,
    stop,
    dispose() {
      if (disposed) return;
      stop('left');
      disposed = true;
    },
  };
}

// --- Avisos para quem compartilha e para os outros (T37) ---------------------

export type ShareNotice = 'cancelled' | 'audio-unsupported' | 'audio-not-captured';

/**
 * Aviso depois de tentar compartilhar:
 * - cancelou o seletor: lembrete curto (nada foi compartilhado);
 * - navegador sem áudio de tela (Firefox, Safari): "só a imagem";
 * - navegador com áudio, mas a captura veio sem (não marcou a opção, ou
 *   escolheu uma janela, que nunca tem áudio): como ligar o áudio.
 * Sem nada a dizer: null. Não bloqueia nada.
 */
export function shareNoticeAfterStart(
  result: StartResult,
  capability: AudioCapability,
  hasAudio: boolean,
): ShareNotice | null {
  if (result === 'cancelled') return 'cancelled';
  if (result !== 'started' && result !== 'replaced') return null;
  if (capability === 'none') return 'audio-unsupported';
  if (!hasAudio) return 'audio-not-captured';
  return null;
}

/** Faixa no cabeçalho da sala: você compartilhando (com "Parar") ou quem está compartilhando. */
export type ShareBanner = { kind: 'self' } | { kind: 'remote'; names: string[] } | null;

export function shareBanner(localSharing: boolean, remoteSharers: readonly string[]): ShareBanner {
  if (localSharing) return { kind: 'self' };
  if (remoteSharers.length > 0) return { kind: 'remote', names: [...remoteSharers] };
  return null;
}
