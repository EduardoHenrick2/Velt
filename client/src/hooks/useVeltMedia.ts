// client/src/hooks/useVeltMedia.ts
import { debugLog } from '@/lib/debugLog';
import { useCallback, useEffect, useRef, useState } from 'react';

import { acquireTrack, classifyMediaError, mediaIssue, MediaAccessError } from '../services/mediaAccess';
import type { MediaIssue } from '../services/mediaAccess';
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
   * Aberto com `exact`; se ele sumiu, a chamada entra com o padrão do sistema.
   */
  audioInputId?: string | null;
}

export interface SetDeviceOptions {
  /**
   * Ao desligar, para a track e libera o dispositivo (luz da câmera apaga).
   * Usado no lobby, onde não há conexões. Na sala, desligar só pausa a track
   * (`enabled = false`), sem renegociar.
   */
  release?: boolean;
}

export interface UseVeltMediaResult {
  /**
   * Stream local. Muda de identidade quando um dispositivo é trocado, ligado
   * pela primeira vez ou liberado. Pode não ter tracks (entrou sem câmera nem microfone).
   */
  stream: MediaStream | null;
  /** Intenção manual do microfone (false = mutado pelo usuário). Não reflete o PTT. */
  micOn: boolean;
  camOn: boolean;
  /**
   * Nada impede o microfone: há track viva, ou ele está desligado por escolha
   * (sem track). false quando o microfone ligado foi desconectado (track `ended`).
   */
  micAvailable: boolean;
  /** deviceId em uso por cada track local (sem track: o preferido, se houver). */
  selectedDevices: SelectedInputDevices;
  /** Abrindo o dispositivo (aguardando permissão/driver). */
  pending: Record<InputDeviceKind, boolean>;
  /** Problema atual de cada dispositivo (permissão negada, desconectado...). */
  issues: Record<InputDeviceKind, MediaIssue | null>;
  /** Último aviso de qualquer dispositivo (para o aviso flutuante da sala). */
  lastIssue: MediaIssue | null;
  clearLastIssue: () => void;
  /**
   * Legado: pede câmera e microfone juntos e liga os dois. Lança erro com
   * mensagem legível (describeMediaError). O lobby usa setMic/setCamera.
   */
  start: (options?: StartMediaOptions) => Promise<MediaStream>;
  /**
   * Liga/desliga o microfone. Sem track viva, ligar abre o microfone (só ele:
   * nunca pede câmera). Não lança: a falha fica em `issues`. Resolve com o estado final.
   */
  setMic: (on: boolean, options?: SetDeviceOptions) => Promise<boolean>;
  /** Liga/desliga a câmera. Mesmas regras do setMic (só pede a câmera). */
  setCamera: (on: boolean, options?: SetDeviceOptions) => Promise<boolean>;
  /** Dispositivo usado na próxima vez que o tipo for aberto (null = padrão do sistema). */
  preferDevice: (kind: InputDeviceKind, deviceId: string | null) => void;
  /** Stream atual, ou um vazio (sem pedir permissão) para entrar sem câmera nem microfone. */
  ensureStream: () => MediaStream;
  /** Para todas as tracks locais. */
  stop: () => void;
  /**
   * Inverte o mute manual. Prioridade sobre o PTT: mutado, nada sai.
   * Sem track viva (entrou sem microfone, ou ele foi desconectado), abre o microfone.
   */
  toggleMic: () => void;
  /** Liga/pausa a câmera. Sem track viva, abre a câmera (entrou sem webcam). */
  toggleCam: () => void;
  /**
   * Portão do Push-to-Talk: false fecha o áudio mesmo com o microfone ligado.
   * O áudio sai só com micOn && portão aberto. No modo normal fica aberto.
   * Aplicado na hora (síncrono) na track atual e herdado por novas tracks.
   */
  setTransmitGate: (open: boolean) => void;
  /**
   * Troca o dispositivo de entrada mantendo o estado mudo/câmera desligada/PTT.
   * Sem track desse tipo, só guarda a preferência (não liga nada).
   */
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

const NO_PENDING: Record<InputDeviceKind, boolean> = { audioinput: false, videoinput: false };
const NO_ISSUES: Record<InputDeviceKind, MediaIssue | null> = { audioinput: null, videoinput: null };

function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

function trackOf(stream: MediaStream | null, kind: InputDeviceKind): MediaStreamTrack | undefined {
  if (!stream) return undefined;
  return kind === 'audioinput' ? stream.getAudioTracks()[0] : stream.getVideoTracks()[0];
}

function deviceIdOf(track: MediaStreamTrack | undefined): string | null {
  return track?.getSettings().deviceId ?? null;
}

function isLive(track: MediaStreamTrack | undefined): track is MediaStreamTrack {
  return track !== undefined && track.readyState === 'live';
}

function trackKind(kind: InputDeviceKind): 'audio' | 'video' {
  return kind === 'audioinput' ? 'audio' : 'video';
}

/**
 * Mídia local do Velt: captura, mute/câmera, portão do PTT e troca de dispositivo.
 *
 * Microfone e câmera são abertos separadamente (setMic/setCamera): dá para
 * entrar só com áudio, só com vídeo ou sem nada, e ligar depois. A permissão
 * da câmera só é pedida quando a câmera é ligada.
 *
 * Mute, PTT e câmera usam `track.enabled`: a track continua enviada (silêncio /
 * quadro preto) e não há renegociação. O áudio tem dois controles independentes
 * (services/pushToTalk.ts, createAudioControl): o mute manual e o portão do PTT.
 * `track.enabled = micOn && portão`, recalculado a cada mudança de um dos dois e
 * a cada track nova; a track nunca é lida para decidir. Uma única track de
 * áudio por vez. A troca de dispositivo gera um novo MediaStream; o useWebRTC
 * troca a track nos senders com replaceTrack. Ligar um tipo que não existia
 * (câmera depois de entrar sem webcam) adiciona a track e o useWebRTC renegocia.
 */
export function useVeltMedia(): UseVeltMediaResult {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [micOn, setMicOnState] = useState(false);
  const [camOn, setCamOnState] = useState(false);
  const [micLive, setMicLive] = useState(false);
  const [pending, setPending] = useState(NO_PENDING);
  const [issues, setIssues] = useState(NO_ISSUES);
  const [lastIssue, setLastIssue] = useState<MediaIssue | null>(null);
  const [preferred, setPreferred] = useState<SelectedInputDevices>({ audioinput: null, videoinput: null });

  const streamRef = useRef<MediaStream | null>(null);
  const camOnRef = useRef(false);
  const preferredRef = useRef<SelectedInputDevices>(preferred);
  /** Cada abertura de dispositivo leva um número; uma mais nova (ou desligar) invalida as anteriores. */
  const seqRef = useRef<Record<InputDeviceKind, number>>({ audioinput: 0, videoinput: 0 });
  const audioRef = useRef<AudioControl | null>(null);
  if (!audioRef.current) {
    audioRef.current = createAudioControl();
    audioRef.current.setMicOn(false); // sem microfone até alguém ligar
  }
  const audio = audioRef.current;

  const setCam = useCallback((on: boolean): void => {
    camOnRef.current = on;
    setCamOnState(on);
  }, []);

  const setPendingKind = useCallback((kind: InputDeviceKind, value: boolean): void => {
    setPending((prev) => (prev[kind] === value ? prev : { ...prev, [kind]: value }));
  }, []);

  const report = useCallback((kind: InputDeviceKind, issue: MediaIssue | null): void => {
    setIssues((prev) => (prev[kind] === issue ? prev : { ...prev, [kind]: issue }));
    if (issue) setLastIssue(issue);
  }, []);

  /** Aplica micOn && portão em todas as tracks de áudio do stream. */
  const applyAudio = useCallback(
    (target: MediaStream | null): void => {
      if (target) audio.apply(target.getAudioTracks());
    },
    [audio],
  );

  const replaceStream = useCallback((next: MediaStream | null): void => {
    streamRef.current = next;
    setStream(next);
  }, []);

  /** Coloca `track` no stream no lugar da do mesmo tipo (que é parada). */
  const putTrack = useCallback(
    (track: MediaStreamTrack): void => {
      const base = streamRef.current;
      const others = base ? base.getTracks().filter((t) => t.kind !== track.kind) : [];
      const old = base ? base.getTracks().filter((t) => t.kind === track.kind) : [];
      replaceStream(new MediaStream([...others, track]));
      old.forEach((t) => t.stop());
    },
    [replaceStream],
  );

  /** Remove e para as tracks de um tipo (libera o dispositivo). */
  const dropKind = useCallback(
    (kind: InputDeviceKind): void => {
      const base = streamRef.current;
      if (!base) return;
      const old = base.getTracks().filter((t) => t.kind === trackKind(kind));
      if (old.length === 0) return;
      replaceStream(new MediaStream(base.getTracks().filter((t) => t.kind !== trackKind(kind))));
      old.forEach((t) => t.stop());
    },
    [replaceStream],
  );

  /** Cancela uma abertura em andamento desse tipo (o resultado dela é descartado). */
  const cancel = useCallback(
    (kind: InputDeviceKind): void => {
      seqRef.current[kind]++;
      setPendingKind(kind, false);
    },
    [setPendingKind],
  );

  /** Abre uma track de `kind` no dispositivo preferido. null = falhou (em `issues`) ou foi superada. */
  const acquire = useCallback(
    async (kind: InputDeviceKind): Promise<MediaStreamTrack | null> => {
      const seq = ++seqRef.current[kind];
      setPendingKind(kind, true);
      const md = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
      const gum = md?.getUserMedia ? md.getUserMedia.bind(md) : undefined;
      try {
        const { track, fellBack } = await acquireTrack(
          gum,
          kind,
          preferredRef.current[kind],
          kind === 'audioinput' ? AUDIO_CONSTRAINTS : VIDEO_CONSTRAINTS,
        );
        if (seq !== seqRef.current[kind]) {
          track.stop(); // desligado ou pedido de novo enquanto esperava a permissão
          return null;
        }
        report(kind, fellBack ? mediaIssue(kind, 'fallback') : null);
        return track;
      } catch (error: unknown) {
        if (seq === seqRef.current[kind]) {
          const reason = error instanceof MediaAccessError ? error.reason : 'error';
          report(kind, mediaIssue(kind, reason));
        }
        return null;
      } finally {
        if (seq === seqRef.current[kind]) setPendingKind(kind, false);
      }
    },
    [report, setPendingKind],
  );

  // Microfone desconectado: a track termina ('ended') e não volta sozinha.
  useEffect(() => {
    const track = stream?.getAudioTracks()[0];
    setMicLive(isLive(track));
    if (!track) return;
    const onEnded = (): void => {
      console.warn('[Velt] Media: microphone track ended (device disconnected?)');
      setMicLive(false);
      report('audioinput', mediaIssue('audioinput', 'disconnected'));
    };
    track.addEventListener('ended', onEnded);
    return () => track.removeEventListener('ended', onEnded);
  }, [stream, report]);

  // Câmera desconectada: desliga a câmera na interface. Ligar de novo abre outra.
  useEffect(() => {
    const track = stream?.getVideoTracks()[0];
    if (!track) return;
    const onEnded = (): void => {
      console.warn('[Velt] Media: camera track ended (device disconnected?)');
      setCam(false);
      report('videoinput', mediaIssue('videoinput', 'disconnected'));
    };
    track.addEventListener('ended', onEnded);
    return () => track.removeEventListener('ended', onEnded);
  }, [stream, report, setCam]);

  // Desmontagem real. No StrictMode o cleanup simulado roda com o ref ainda null.
  useEffect(
    () => () => {
      stopStream(streamRef.current);
      streamRef.current = null;
    },
    [],
  );

  const start = useCallback(
    async (options?: StartMediaOptions): Promise<MediaStream> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Câmera indisponível neste contexto. Abra o Velt via HTTPS ou localhost.');
      }
      const audioInputId = options?.audioInputId;
      const open = (audioConstraints: MediaTrackConstraints): Promise<MediaStream> =>
        navigator.mediaDevices.getUserMedia({ video: VIDEO_CONSTRAINTS, audio: audioConstraints });
      let fresh: MediaStream;
      try {
        // `exact`: o Chrome ignora deviceId `ideal`. Se o escolhido sumiu, cai no padrão.
        try {
          fresh = await open(audioInputId ? { ...AUDIO_CONSTRAINTS, deviceId: { exact: audioInputId } } : AUDIO_CONSTRAINTS);
        } catch (error: unknown) {
          if (!audioInputId || classifyMediaError(error) !== 'notfound') throw error;
          fresh = await open(AUDIO_CONSTRAINTS);
        }
      } catch (error: unknown) {
        console.error('[Velt] Media: getUserMedia failed', error);
        throw new Error(describeMediaError(error));
      }
      stopStream(streamRef.current);
      // Antes de publicar o stream: no modo PTT a track já nasce fechada.
      audio.setMicOn(true);
      applyAudio(fresh);
      replaceStream(fresh);
      setMicOnState(true);
      setCam(true);
      return fresh;
    },
    [replaceStream, applyAudio, audio, setCam],
  );

  const setMic = useCallback(
    async (on: boolean, options?: SetDeviceOptions): Promise<boolean> => {
      if (!on) {
        cancel('audioinput');
        audio.setMicOn(false);
        applyAudio(streamRef.current);
        if (options?.release) dropKind('audioinput');
        setMicOnState(false);
        return false;
      }
      const current = trackOf(streamRef.current, 'audioinput');
      if (isLive(current)) {
        cancel('audioinput');
        audio.setMicOn(true);
        applyAudio(streamRef.current);
        setMicOnState(true);
        report('audioinput', null);
        return true;
      }
      const track = await acquire('audioinput');
      if (!track) return audio.micOn && isLive(trackOf(streamRef.current, 'audioinput'));
      // Antes de publicar: no modo PTT a track já nasce fechada.
      audio.setMicOn(true);
      audio.apply([track]);
      putTrack(track);
      setMicOnState(true);
      return true;
    },
    [acquire, applyAudio, audio, cancel, dropKind, putTrack, report],
  );

  const setCamera = useCallback(
    async (on: boolean, options?: SetDeviceOptions): Promise<boolean> => {
      if (!on) {
        cancel('videoinput');
        if (options?.release) {
          dropKind('videoinput');
        } else {
          for (const track of streamRef.current?.getVideoTracks() ?? []) track.enabled = false;
        }
        setCam(false);
        return false;
      }
      const current = trackOf(streamRef.current, 'videoinput');
      if (isLive(current)) {
        cancel('videoinput');
        current.enabled = true;
        setCam(true);
        report('videoinput', null);
        return true;
      }
      const track = await acquire('videoinput');
      if (!track) return camOnRef.current;
      track.enabled = true;
      putTrack(track);
      setCam(true);
      return true;
    },
    [acquire, cancel, dropKind, putTrack, report, setCam],
  );

  const preferDevice = useCallback((kind: InputDeviceKind, deviceId: string | null): void => {
    preferredRef.current = { ...preferredRef.current, [kind]: deviceId };
    setPreferred(preferredRef.current);
  }, []);

  const ensureStream = useCallback((): MediaStream => {
    if (!streamRef.current) replaceStream(new MediaStream());
    return streamRef.current as MediaStream;
  }, [replaceStream]);

  const stop = useCallback((): void => {
    cancel('audioinput');
    cancel('videoinput');
    stopStream(streamRef.current);
    replaceStream(null);
    audio.setMicOn(false);
    setMicOnState(false);
    setCam(false);
    setIssues(NO_ISSUES);
    setLastIssue(null);
  }, [replaceStream, audio, cancel, setCam]);

  // O mute inverte a intenção guardada, não lê a track: com o PTT solto a
  // track está desligada, e lê-la religaria o microfone (transmitindo sem o PTT).
  const toggleMic = useCallback((): void => {
    if (!isLive(trackOf(streamRef.current, 'audioinput'))) {
      // Entrou sem microfone (ou ele foi desconectado): tenta abrir.
      void setMic(true);
      return;
    }
    const next = audio.toggleMic();
    applyAudio(streamRef.current);
    setMicOnState(next);
  }, [applyAudio, audio, setMic]);

  const setTransmitGate = useCallback(
    (open: boolean): void => {
      if (audio.setGate(open)) applyAudio(streamRef.current);
    },
    [applyAudio, audio],
  );

  const toggleCam = useCallback((): void => {
    void setCamera(!camOnRef.current);
  }, [setCamera]);

  const switchDevice = useCallback(
    async (kind: InputDeviceKind, deviceId: string): Promise<void> => {
      preferDevice(kind, deviceId);
      const initial = streamRef.current;
      const current = trackOf(initial, kind);
      // Sem track desse tipo (entrou sem câmera/microfone): só a preferência,
      // usada quando o usuário ligar o dispositivo.
      if (!initial || !current) return;
      // Mesmo dispositivo: nada a fazer, a não ser que a track tenha terminado
      // (microfone desconectado e reconectado): aí reabre.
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
      if (kind === 'audioinput') {
        audio.apply([track]);
      } else if (isLive(old)) {
        track.enabled = old.enabled;
      } else {
        // Câmera desconectada e outra escolhida: a escolha religa a câmera.
        track.enabled = true;
        setCam(true);
      }
      const next = new MediaStream([...base.getTracks().filter((t) => t.kind !== track.kind), track]);
      replaceStream(next);
      old?.stop();
      report(kind, null);
      debugLog(`[Velt] Media: ${kind} switched to ${deviceId}`);
    },
    [replaceStream, audio, preferDevice, report, setCam],
  );

  const clearLastIssue = useCallback((): void => setLastIssue(null), []);

  const selectedDevices: SelectedInputDevices = {
    audioinput: deviceIdOf(trackOf(stream, 'audioinput')) ?? preferred.audioinput,
    videoinput: deviceIdOf(trackOf(stream, 'videoinput')) ?? preferred.videoinput,
  };

  return {
    stream,
    micOn,
    camOn,
    micAvailable: micLive || !micOn,
    selectedDevices,
    pending,
    issues,
    lastIssue,
    clearLastIssue,
    start,
    setMic,
    setCamera,
    preferDevice,
    ensureStream,
    stop,
    toggleMic,
    toggleCam,
    setTransmitGate,
    switchDevice,
  };
}
