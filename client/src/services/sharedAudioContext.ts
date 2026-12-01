// client/src/services/sharedAudioContext.ts
// Um único AudioContext para o app inteiro (detector de voz e ganho de volume),
// com contagem de referências: nasce no primeiro uso e fecha quando o último
// usuário libera.

let audioContext: AudioContext | null = null;
let users = 0;
/** Saída de áudio desejada ('' = padrão do sistema). */
let sinkId = '';

/** AudioContext.setSinkId (Chromium 110+, WebView2). Ainda não está no lib.dom do TypeScript. */
type SinkAwareContext = AudioContext & { sinkId?: unknown; setSinkId?: (id: string) => Promise<void> };

function applySink(ctx: AudioContext): void {
  const sinkCtx = ctx as SinkAwareContext;
  if (typeof sinkCtx.setSinkId !== 'function' || sinkCtx.sinkId === sinkId) return;
  sinkCtx.setSinkId(sinkId).catch((error: unknown) => {
    console.warn('[Velt] Audio: AudioContext.setSinkId failed', error);
  });
}

/** Política de autoplay: se o contexto nasceu suspenso, retoma no próximo gesto. */
function resumeOnGesture(): void {
  if (audioContext?.state === 'suspended') {
    void audioContext.resume().catch(() => undefined);
  }
}

/** Pega (ou cria) o contexto compartilhado. Toda chamada bem-sucedida exige um releaseAudioContext(). */
export function acquireAudioContext(): AudioContext | null {
  if (!audioContext) {
    const Ctor =
      window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioContext = new Ctor();
    } catch (error) {
      console.warn('[Velt] Audio: AudioContext unavailable', error);
      return null;
    }
    applySink(audioContext);
    window.addEventListener('pointerdown', resumeOnGesture, true);
    window.addEventListener('keydown', resumeOnGesture, true);
  }
  users++;
  resumeOnGesture();
  return audioContext;
}

export function releaseAudioContext(): void {
  users = Math.max(0, users - 1);
  if (users > 0 || !audioContext) return;
  window.removeEventListener('pointerdown', resumeOnGesture, true);
  window.removeEventListener('keydown', resumeOnGesture, true);
  void audioContext.close().catch(() => undefined);
  audioContext = null;
}

/**
 * Saída de áudio do contexto (mesma do <video> remoto). Só o ganho de volume
 * toca algo por ele; os analisadores do detector de voz não emitem som.
 */
export function setSharedAudioSink(deviceId: string | null): void {
  sinkId = deviceId ?? '';
  if (audioContext) applySink(audioContext);
}

/** Estado do contexto compartilhado (diagnóstico/testes). */
export function sharedAudioContextState(): AudioContextState | 'none' {
  return audioContext?.state ?? 'none';
}
