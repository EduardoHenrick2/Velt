// client/src/hooks/useVeltMedia.ts
import { useCallback, useEffect, useRef, useState } from 'react';

/** Dispositivos de entrada que trocam a track local. */
export type InputDeviceKind = 'audioinput' | 'videoinput';

export interface SelectedInputDevices {
  audioinput: string | null;
  videoinput: string | null;
}

/** Resultado de `start`: a stream pode ter só áudio, só vídeo ou nenhuma track (espectador). */
export interface StartMediaResult {
  stream: MediaStream;
  hasAudio: boolean;
  hasVideo: boolean;
}

export interface UseVeltMediaResult {
  /** Stream local. Muda de identidade quando um dispositivo é trocado. */
  stream: MediaStream | null;
  micOn: boolean;
  camOn: boolean;
  /** A stream local tem uma track de áudio / vídeo. */
  hasAudio: boolean;
  hasVideo: boolean;
  /** deviceId em uso por cada track local. */
  selectedDevices: SelectedInputDevices;
  /**
   * Pede câmera e microfone, com fallback: áudio+vídeo, só áudio, só vídeo e,
   * por fim, uma stream vazia (espectador). Só lança erro para permissão negada
   * (NotAllowedError) ou falhas não recuperáveis (describeMediaError).
   */
  start: () => Promise<StartMediaResult>;
  /** Para todas as tracks locais. */
  stop: () => void;
  toggleMic: () => void;
  toggleCam: () => void;
  /** Troca o dispositivo de entrada mantendo o estado mudo/câmera desligada. */
  switchDevice: (kind: InputDeviceKind, deviceId: string) => Promise<void>;
}

const VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 60 },
};

const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

export function describeMediaError(error: unknown): string {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
        return 'Permissão de câmera/microfone negada. Libere o acesso nas configurações do navegador.';
      case 'NotFoundError':
        return 'Dispositivo não encontrado. Ele pode ter sido desconectado.';
      case 'NotReadableError':
        return 'Câmera ou microfone em uso por outro aplicativo.';
      case 'OverconstrainedError':
        return 'O dispositivo não suporta as configurações de mídia pedidas.';
      default:
        return `Erro ao acessar a mídia: ${error.name}.`;
    }
  }
  if (error instanceof Error) return error.message;
  return 'Erro desconhecido ao acessar a mídia.';
}

/** Erros que significam "este dispositivo não está disponível": vale tentar sem ele. */
const RECOVERABLE_ERRORS: ReadonlySet<string> = new Set([
  'NotFoundError',
  'OverconstrainedError',
  'NotReadableError',
]);

function isRecoverableMediaError(error: unknown): boolean {
  return error instanceof DOMException && RECOVERABLE_ERRORS.has(error.name);
}

/** Cascata: áudio+vídeo, só áudio, só vídeo, stream vazia. NotAllowedError e afins propagam. */
async function acquireLocalMedia(): Promise<MediaStream> {
  const attempts: MediaStreamConstraints[] = [
    { video: VIDEO_CONSTRAINTS, audio: AUDIO_CONSTRAINTS },
    { audio: AUDIO_CONSTRAINTS },
    { video: VIDEO_CONSTRAINTS },
  ];
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error: unknown) {
      if (!isRecoverableMediaError(error)) {
        console.error('[Velt] Media: getUserMedia failed', error);
        throw new Error(describeMediaError(error));
      }
      console.warn('[Velt] Media: getUserMedia fallback after', error);
    }
  }
  console.warn('[Velt] Media: no input device available, joining as spectator');
  return new MediaStream();
}

function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

function trackOf(stream: MediaStream, kind: InputDeviceKind): MediaStreamTrack | undefined {
  return kind === 'audioinput' ? stream.getAudioTracks()[0] : stream.getVideoTracks()[0];
}

function deviceIdOf(track: MediaStreamTrack | undefined): string | null {
  return track?.getSettings().deviceId ?? null;
}

/**
 * Mídia local do Velt: captura, mute/câmera e troca de dispositivo.
 *
 * Mute e câmera usam `track.enabled`: a track continua enviada (silêncio /
 * quadro preto) e não há renegociação. A troca de dispositivo gera um novo
 * MediaStream; o useWebRTC troca a track nos senders com replaceTrack.
 */
export function useVeltMedia(): UseVeltMediaResult {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const streamRef = useRef<MediaStream | null>(null);

  // Desmontagem real. No StrictMode o cleanup simulado roda com o ref ainda null.
  useEffect(
    () => () => {
      stopStream(streamRef.current);
      streamRef.current = null;
    },
    [],
  );

  const replaceStream = useCallback((next: MediaStream | null): void => {
    streamRef.current = next;
    setStream(next);
  }, []);

  const start = useCallback(async (): Promise<StartMediaResult> => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Câmera indisponível neste contexto. Abra o Velt via HTTPS ou localhost.');
    }
    const fresh = await acquireLocalMedia();
    const hasAudio = fresh.getAudioTracks().length > 0;
    const hasVideo = fresh.getVideoTracks().length > 0;
    stopStream(streamRef.current);
    replaceStream(fresh);
    setMicOn(hasAudio);
    setCamOn(hasVideo);
    return { stream: fresh, hasAudio, hasVideo };
  }, [replaceStream]);

  const stop = useCallback((): void => {
    stopStream(streamRef.current);
    replaceStream(null);
  }, [replaceStream]);

  // Leem o estado da própria track: sem closures obsoletas nos atalhos de teclado.
  const toggleMic = useCallback((): void => {
    const tracks = streamRef.current?.getAudioTracks() ?? [];
    if (tracks.length === 0) return;
    const next = !tracks[0].enabled;
    tracks.forEach((track) => {
      track.enabled = next;
    });
    setMicOn(next);
  }, []);

  const toggleCam = useCallback((): void => {
    const tracks = streamRef.current?.getVideoTracks() ?? [];
    if (tracks.length === 0) return;
    const next = !tracks[0].enabled;
    tracks.forEach((track) => {
      track.enabled = next;
    });
    setCamOn(next);
  }, []);

  const switchDevice = useCallback(
    async (kind: InputDeviceKind, deviceId: string): Promise<void> => {
      const initial = streamRef.current;
      if (!initial || deviceIdOf(trackOf(initial, kind)) === deviceId) return;

      const constraints: MediaStreamConstraints =
        kind === 'audioinput'
          ? { audio: { ...AUDIO_CONSTRAINTS, deviceId: { exact: deviceId } } }
          : { video: { ...VIDEO_CONSTRAINTS, deviceId: { exact: deviceId } } };

      let fresh: MediaStream;
      try {
        fresh = await navigator.mediaDevices.getUserMedia(constraints);
      } catch (error: unknown) {
        console.error(`[Velt] Media: switching ${kind} failed`, error);
        throw new Error(describeMediaError(error));
      }

      const track = trackOf(fresh, kind);
      // Relê o stream atual: o usuário pode ter saído ou trocado outro dispositivo durante o await.
      const base = streamRef.current;
      if (!track || !base) {
        stopStream(fresh);
        if (!track) throw new Error('O dispositivo não entregou uma track de mídia.');
        return;
      }

      const old = trackOf(base, kind);
      track.enabled = old?.enabled ?? true;
      // Primeira track desse tipo (entrou sem o dispositivo): passa a valer como ligada.
      if (!old) (kind === 'audioinput' ? setMicOn : setCamOn)(true);
      const next = new MediaStream([...base.getTracks().filter((t) => t.kind !== track.kind), track]);
      replaceStream(next);
      old?.stop();
      console.log(`[Velt] Media: ${kind} switched to ${deviceId}`);
    },
    [replaceStream],
  );

  const selectedDevices: SelectedInputDevices = {
    audioinput: stream ? deviceIdOf(trackOf(stream, 'audioinput')) : null,
    videoinput: stream ? deviceIdOf(trackOf(stream, 'videoinput')) : null,
  };

  const hasAudio = (stream?.getAudioTracks().length ?? 0) > 0;
  const hasVideo = (stream?.getVideoTracks().length ?? 0) > 0;

  return { stream, micOn, camOn, hasAudio, hasVideo, selectedDevices, start, stop, toggleMic, toggleCam, switchDevice };
}
