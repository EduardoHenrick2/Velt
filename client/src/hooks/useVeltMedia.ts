// client/src/hooks/useVeltMedia.ts
import { useCallback, useEffect, useRef, useState } from 'react';

/** Dispositivos de entrada que trocam a track local. */
export type InputDeviceKind = 'audioinput' | 'videoinput';

export interface SelectedInputDevices {
  audioinput: string | null;
  videoinput: string | null;
}

export interface UseVeltMediaResult {
  /** Stream local. Muda de identidade quando um dispositivo é trocado. */
  stream: MediaStream | null;
  micOn: boolean;
  camOn: boolean;
  /** deviceId em uso por cada track local. */
  selectedDevices: SelectedInputDevices;
  /** Pede câmera e microfone. Lança erro com mensagem legível (describeMediaError). */
  start: () => Promise<MediaStream>;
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

  const start = useCallback(async (): Promise<MediaStream> => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Câmera indisponível neste contexto. Abra o Velt via HTTPS ou localhost.');
    }
    let fresh: MediaStream;
    try {
      fresh = await navigator.mediaDevices.getUserMedia({ video: VIDEO_CONSTRAINTS, audio: AUDIO_CONSTRAINTS });
    } catch (error: unknown) {
      console.error('[Velt] Media: getUserMedia failed', error);
      throw new Error(describeMediaError(error));
    }
    stopStream(streamRef.current);
    replaceStream(fresh);
    setMicOn(true);
    setCamOn(true);
    return fresh;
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

  return { stream, micOn, camOn, selectedDevices, start, stop, toggleMic, toggleCam, switchDevice };
}
