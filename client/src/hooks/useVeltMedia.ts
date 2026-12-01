// client/src/hooks/useVeltMedia.ts
import { useCallback, useEffect, useRef, useState } from 'react';

import { AUDIO_CONSTRAINTS, VIDEO_CONSTRAINTS } from '../services/mediaConstraints';
import { createAudioControl } from '../services/pushToTalk';
import type { AudioControl } from '../services/pushToTalk';

/** Dispositivos de entrada que trocam a track local. */
export type InputDeviceKind = 'audioinput' | 'videoinput';

export interface SelectedInputDevices {
  audioinput: string | null;
  videoinput: string | null;
}

export interface StartMediaOptions {
  /**
   * Microfone preferido (ex.: o escolhido no teste de áudio do lobby).
   * É `ideal`, não `exact`: se ele sumiu, a chamada entra com o padrão do sistema.
   */
  audioInputId?: string | null;
}

export interface UseVeltMediaResult {
  /** Stream local. Muda de identidade quando um dispositivo é trocado. */
  stream: MediaStream | null;
  /** Intenção manual do microfone (false = mutado pelo usuário). Não reflete o PTT. */
  micOn: boolean;
  camOn: boolean;
  /** Existe track de áudio viva. false quando o microfone foi desconectado (track `ended`). */
  micAvailable: boolean;
  /** deviceId em uso por cada track local. */
  selectedDevices: SelectedInputDevices;
  /** Pede câmera e microfone. Lança erro com mensagem legível (describeMediaError). */
  start: (options?: StartMediaOptions) => Promise<MediaStream>;
  /** Para todas as tracks locais. */
  stop: () => void;
  /** Inverte o mute manual. Prioridade sobre o PTT: mutado, nada sai. */
  toggleMic: () => void;
  toggleCam: () => void;
  /**
   * Portão do Push-to-Talk: false fecha o áudio mesmo com o microfone ligado.
   * O áudio sai só com micOn && portão aberto. No modo normal fica aberto.
   * Aplicado na hora (síncrono) na track atual e herdado por novas tracks.
   */
  setTransmitGate: (open: boolean) => void;
  /** Troca o dispositivo de entrada mantendo o estado mudo/câmera desligada/PTT. */
  switchDevice: (kind: InputDeviceKind, deviceId: string) => Promise<void>;
}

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

function isLive(track: MediaStreamTrack | undefined): track is MediaStreamTrack {
  return track !== undefined && track.readyState === 'live';
}

/**
 * Mídia local do Velt: captura, mute/câmera, portão do PTT e troca de dispositivo.
 *
 * Mute, PTT e câmera usam `track.enabled`: a track continua enviada (silêncio /
 * quadro preto) e não há renegociação. O áudio tem dois controles independentes
 * (services/pushToTalk.ts, createAudioControl): o mute manual e o portão do PTT.
 * `track.enabled = micOn && portão`, recalculado a cada mudança de um dos dois e
 * a cada track nova; a track nunca é lida para decidir. Uma única track de
 * áudio por vez. A troca de dispositivo gera um novo MediaStream; o useWebRTC
 * troca a track nos senders com replaceTrack.
 */
export function useVeltMedia(): UseVeltMediaResult {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [micAvailable, setMicAvailable] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<AudioControl | null>(null);
  audioRef.current ??= createAudioControl();
  const audio = audioRef.current;

  /** Aplica micOn && portão em todas as tracks de áudio do stream. */
  const applyAudio = useCallback(
    (target: MediaStream | null): void => {
      if (target) audio.apply(target.getAudioTracks());
    },
    [audio],
  );

  // Microfone desconectado: a track termina ('ended') e não volta sozinha.
  useEffect(() => {
    const track = stream?.getAudioTracks()[0];
    setMicAvailable(isLive(track));
    if (!track) return;
    const onEnded = (): void => {
      console.warn('[Velt] Media: microphone track ended (device disconnected?)');
      setMicAvailable(false);
    };
    track.addEventListener('ended', onEnded);
    return () => track.removeEventListener('ended', onEnded);
  }, [stream]);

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

  const start = useCallback(async (options?: StartMediaOptions): Promise<MediaStream> => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Câmera indisponível neste contexto. Abra o Velt via HTTPS ou localhost.');
    }
    const audioInputId = options?.audioInputId;
    const audioConstraints: MediaTrackConstraints = audioInputId
      ? { ...AUDIO_CONSTRAINTS, deviceId: { ideal: audioInputId } }
      : AUDIO_CONSTRAINTS;
    let fresh: MediaStream;
    try {
      fresh = await navigator.mediaDevices.getUserMedia({ video: VIDEO_CONSTRAINTS, audio: audioConstraints });
    } catch (error: unknown) {
      console.error('[Velt] Media: getUserMedia failed', error);
      throw new Error(describeMediaError(error));
    }
    stopStream(streamRef.current);
    // Antes de publicar o stream: no modo PTT a track já nasce fechada.
    audio.setMicOn(true);
    applyAudio(fresh);
    replaceStream(fresh);
    setMicOn(true);
    setCamOn(true);
    return fresh;
  }, [replaceStream, applyAudio, audio]);

  const stop = useCallback((): void => {
    stopStream(streamRef.current);
    replaceStream(null);
  }, [replaceStream]);

  // O mute inverte a intenção guardada, não lê a track: com o PTT solto a
  // track está desligada, e lê-la religaria o microfone (transmitindo sem o PTT).
  const toggleMic = useCallback((): void => {
    if ((streamRef.current?.getAudioTracks().length ?? 0) === 0) return;
    const next = audio.toggleMic();
    applyAudio(streamRef.current);
    setMicOn(next);
  }, [applyAudio, audio]);

  const setTransmitGate = useCallback(
    (open: boolean): void => {
      if (audio.setGate(open)) applyAudio(streamRef.current);
    },
    [applyAudio, audio],
  );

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
      if (!initial) return;
      // Mesmo dispositivo: nada a fazer, a não ser que a track tenha terminado
      // (microfone desconectado e reconectado): aí reabre.
      const current = trackOf(initial, kind);
      if (isLive(current) && deviceIdOf(current) === deviceId) return;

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
      // Áudio: mute manual + portão do PTT (não copia o enabled da track antiga,
      // que pode estar desligada só porque o PTT estava solto).
      if (kind === 'audioinput') audio.apply([track]);
      else track.enabled = old?.enabled ?? true;
      const next = new MediaStream([...base.getTracks().filter((t) => t.kind !== track.kind), track]);
      replaceStream(next);
      old?.stop();
      console.log(`[Velt] Media: ${kind} switched to ${deviceId}`);
    },
    [replaceStream, audio],
  );

  const selectedDevices: SelectedInputDevices = {
    audioinput: stream ? deviceIdOf(trackOf(stream, 'audioinput')) : null,
    videoinput: stream ? deviceIdOf(trackOf(stream, 'videoinput')) : null,
  };

  return {
    stream,
    micOn,
    camOn,
    micAvailable,
    selectedDevices,
    start,
    stop,
    toggleMic,
    toggleCam,
    setTransmitGate,
    switchDevice,
  };
}
