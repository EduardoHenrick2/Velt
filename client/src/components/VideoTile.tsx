// client/src/components/VideoTile.tsx
import { memo, useEffect, useMemo, useRef } from 'react';
import { motion } from 'framer-motion';
import { AudioLines, MicOff, MonitorUp, VideoOff } from 'lucide-react';

import { cn } from '../lib/utils';
import { useStreamHasVideo } from '../hooks/useStreamHasVideo';
import { useVoiceActivity } from '../hooks/useVoiceActivity';
import { useWebRTCStats } from '../hooks/useWebRTCStats';
import { createAudioBoost, type AudioBoost } from '../services/audioBoost';
import type { MediaStatus } from '../services/mediaRecovery';
import { playbackPlan, type PlaybackPlan } from '../services/peerVolume';
import { setSharedAudioSink } from '../services/sharedAudioContext';
import { usePeerAudioPref } from '../store/useVolumeStore';
import { ParticipantVolume } from './ParticipantVolume';
import { QualityIndicator } from './QualityIndicator';

export interface VideoTileProps {
  userId: string;
  nickname: string;
  stream: MediaStream | null;
  isLocal: boolean;
  /**
   * Força o indicador "falando" (borda ciano). Ausente: detectado pelo áudio
   * (useVoiceActivity) — microfone local ou nível RTP do peer.
   */
  isSpeaking?: boolean;
  /** Microfone desligado: overlay escuro + badge MUTED. */
  isMuted?: boolean;
  /** Câmera desligada: mostra o avatar no lugar do vídeo. */
  isCameraOff?: boolean;
  /** Estado P2P do peer. Ausente no tile local. */
  connectionState?: RTCPeerConnectionState;
  /**
   * Conexão do peer, usada para medir a qualidade. As medições acontecem num
   * filho próprio, então o tile (e o <video>) não re-renderiza a cada segundo.
   */
  peerConnection?: RTCPeerConnection | null;
  /** Saída de áudio (setSinkId). Ignorado no tile local, que é mudo. */
  audioOutputId?: string | null;
  /**
   * Estado da mídia com a recuperação automática (só remotos). Quando
   * presente, tem prioridade sobre `connectionState`.
   */
  mediaStatus?: MediaStatus;
  recoveryAttempt?: number;
  recoveryMaxAttempts?: number;
  /** "Tentar de novo" depois da falha definitiva. */
  onRetryMedia?: (userId: string) => void;
  /** Está compartilhando a tela: selo ao lado do nome. */
  isSharingScreen?: boolean;
  className?: string;
}

/**
 * - live: mídia chegando.
 * - unstable: ICE `disconnected` (pacotes pararam há pouco). O vídeo fica, com
 *   um aviso: pode estar congelado.
 * - recovering: reiniciando o ICE. A mídia não está chegando: avatar.
 * - disconnected: falha definitiva (ou estado fechado/sem recuperação).
 */
type TileStatus = 'live' | 'connecting' | 'unstable' | 'recovering' | 'disconnected';

function tileStatus(
  stream: MediaStream | null,
  state: RTCPeerConnectionState | undefined,
  media: MediaStatus | undefined,
): TileStatus {
  if (media) {
    if (media === 'failed') return 'disconnected';
    if (media === 'recovering') return 'recovering';
    if (media === 'unstable') return stream ? 'unstable' : 'recovering';
    // Conectado sem stream: o peer entrou sem câmera e sem microfone (só ouvindo).
    if (media === 'connecting') return 'connecting';
    return 'live';
  }
  if (state === 'failed' || state === 'disconnected' || state === 'closed') return 'disconnected';
  if (!stream) return 'connecting';
  return 'live';
}

function initials(nickname: string): string {
  const parts = nickname.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : nickname.slice(0, 2);
  return letters.toUpperCase();
}

/**
 * Liga o MediaStream ao <video> sem recriar o elemento e aplica o volume
 * escolhido para o participante (só remoto; o tile local é sempre mudo).
 * Também usado pela tela compartilhada (ScreenShareTile): `fit="contain"`
 * mostra a tela inteira, sem corte, e `mirror={false}` não espelha texto.
 */
export function TileVideo({
  stream,
  isLocal,
  audioOutputId,
  plan,
  fit = 'cover',
  mirror = isLocal,
}: {
  stream: MediaStream;
  isLocal: boolean;
  audioOutputId: string | null;
  plan: PlaybackPlan;
  fit?: 'cover' | 'contain';
  mirror?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const boostRef = useRef<AudioBoost | null>(null);
  const boostGainRef = useRef(1);
  const audioOutputIdRef = useRef(audioOutputId);
  const boosting = !isLocal && plan.boostGain !== null;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch((error: unknown) => {
      console.warn('[Velt] VideoTile: video.play() rejected', error);
    });
    return () => {
      el.srcObject = null;
    };
  }, [stream]);

  useEffect(() => {
    const el = ref.current;
    if (!el || isLocal || !('setSinkId' in el)) return;
    // '' = saída padrão do sistema.
    el.setSinkId(audioOutputId ?? '').catch((error: unknown) => {
      console.warn('[Velt] VideoTile: setSinkId failed', error);
    });
  }, [audioOutputId, isLocal]);

  // 0–100%: volume nativo do elemento, sem processamento (qualidade original).
  useEffect(() => {
    const el = ref.current;
    if (!el || isLocal) return;
    el.volume = plan.elementVolume;
    el.muted = plan.elementMuted;
  }, [isLocal, plan.elementVolume, plan.elementMuted]);

  // Acima de 100%: ganho no AudioContext compartilhado. Recriado só ao entrar
  // nessa faixa ou trocar de stream; o slider só muda o ganho e a troca de
  // saída só muda o sink. (Os efeitos rodam na ordem: refs antes da criação.)
  useEffect(() => {
    boostGainRef.current = plan.boostGain ?? 1;
    boostRef.current?.setGain(boostGainRef.current);
  }, [plan.boostGain]);

  useEffect(() => {
    audioOutputIdRef.current = audioOutputId;
    if (boostRef.current) setSharedAudioSink(audioOutputId);
  }, [audioOutputId]);

  useEffect(() => {
    if (!boosting) return;
    const boost = createAudioBoost(stream, boostGainRef.current, audioOutputIdRef.current);
    boostRef.current = boost;
    return () => {
      boost?.dispose();
      boostRef.current = null;
    };
  }, [boosting, stream]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={isLocal}
      className={cn('h-full w-full', fit === 'contain' ? 'object-contain' : 'object-cover', mirror && '-scale-x-100')}
    />
  );
}

/**
 * Coleta stats do peer e mostra o QualityIndicator. Re-renderiza sozinho a
 * cada segundo. `stream` limita a medição ao vídeo desse stream (a câmera, sem
 * misturar com uma tela compartilhada na mesma conexão).
 */
function TileQuality({ peerConnection, stream }: { peerConnection: RTCPeerConnection; stream: MediaStream | null }) {
  const stats = useWebRTCStats({ peerConnection, stream });
  return <QualityIndicator stats={stats} showDetails className="text-xs" />;
}

/**
 * Tile de vídeo de um participante (design system Cyber Ciano).
 *
 * @example
 * <VideoTile userId={id} nickname="Ana" stream={stream} isLocal={false} peerConnection={pc} />
 */
export const VideoTile = memo(function VideoTile({
  userId,
  nickname,
  stream,
  isLocal,
  isSpeaking,
  isMuted = false,
  isCameraOff = false,
  connectionState,
  peerConnection,
  audioOutputId = null,
  mediaStatus,
  recoveryAttempt = 0,
  recoveryMaxAttempts = 0,
  onRetryMedia,
  isSharingScreen = false,
  className,
}: VideoTileProps) {
  const status = tileStatus(stream, connectionState, mediaStatus);
  // Quem entrou sem webcam não manda vídeo: avatar em vez de quadro preto.
  const hasVideo = useStreamHasVideo(stream);
  const cameraOff = isCameraOff || !hasVideo;
  // Instável mantém o vídeo (com aviso); recuperando/falha mostram o avatar.
  const showAvatar = !stream || cameraOff || (status !== 'live' && status !== 'unstable');
  const label = isLocal ? `${nickname} (você)` : nickname;

  // Só re-renderiza o tile quando liga/desliga. Microfone desligado nunca conta como fala.
  const detectedSpeaking = useVoiceActivity({
    stream,
    isLocal,
    peerConnection,
    enabled: isSpeaking === undefined && status === 'live',
  });
  const speaking = (isSpeaking ?? detectedSpeaking) && !isMuted && status === 'live';

  // Volume que você ouve deste participante (por apelido; ver useVolumeStore).
  const audioPref = usePeerAudioPref(nickname);
  const plan = useMemo(() => playbackPlan(audioPref), [audioPref]);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={{ duration: 0.2, ease: 'easeInOut' }}
      data-user-id={userId}
      data-speaking={speaking || undefined}
      role="group"
      aria-label={`Vídeo de ${label}`}
      className={cn(
        // transition-all do .velt-video-tile brigaria com os transforms do Framer Motion.
        'velt-video-tile aspect-video w-full transition-[border-color,box-shadow]',
        speaking && 'speaking',
        className,
      )}
    >
      {stream && <TileVideo stream={stream} isLocal={isLocal} audioOutputId={audioOutputId} plan={plan} />}

      {showAvatar && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-velt-bg-secondary">
          <div
            className={cn(
              'flex h-16 w-16 items-center justify-center rounded-full border border-velt-border bg-velt-bg-primary text-xl font-semibold text-velt-text-secondary transition-[border-color,box-shadow] duration-200',
              (status === 'connecting' || status === 'recovering') && 'border-velt-accent animate-pulse-ciano',
              speaking && 'border-velt-accent text-velt-accent shadow-glow',
              status === 'disconnected' && 'border-velt-error',
            )}
            aria-hidden="true"
          >
            {initials(nickname)}
          </div>
          {status === 'connecting' && (
            <span className="flex items-center gap-2 text-sm text-velt-accent" role="status">
              <span className="velt-status-connecting" aria-hidden="true" />
              Conectando...
            </span>
          )}
          {status === 'recovering' && (
            <span className="flex flex-col items-center gap-0.5 text-sm text-velt-accent" role="status">
              <span className="flex items-center gap-2">
                <span className="velt-status-connecting" aria-hidden="true" />
                Reconectando mídia...
              </span>
              {recoveryAttempt > 0 && recoveryMaxAttempts > 0 && (
                <span className="font-mono text-xs text-velt-text-muted">
                  tentativa {recoveryAttempt} de {recoveryMaxAttempts}
                </span>
              )}
            </span>
          )}
          {status === 'disconnected' && (
            <span className="flex flex-col items-center gap-2 text-sm text-velt-error" role="status">
              <span className="flex items-center gap-2">
                <span className="velt-status-disconnected" aria-hidden="true" />
                {mediaStatus === 'failed' ? 'Falha na conexão de mídia' : 'Desconectado'}
              </span>
              {mediaStatus === 'failed' && onRetryMedia && (
                <button
                  type="button"
                  onClick={() => onRetryMedia(userId)}
                  className="velt-btn-secondary px-3 py-1 text-xs"
                >
                  Tentar de novo
                </button>
              )}
            </span>
          )}
          {status === 'live' && cameraOff && (
            <span className="flex items-center gap-2 text-sm text-velt-text-muted">
              <VideoOff className="h-4 w-4" aria-hidden="true" />
              Câmera desligada
            </span>
          )}
        </div>
      )}

      {status === 'unstable' && (
        <span
          className="velt-badge absolute left-2 top-2 gap-1.5 border border-velt-warning/50 bg-velt-bg-primary/90 font-mono text-velt-warning"
          role="status"
        >
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-velt-warning motion-reduce:animate-none" aria-hidden="true" />
          Conexão instável
        </span>
      )}

      {isMuted && (
        <div className="pointer-events-none absolute inset-0 bg-velt-bg-primary/60" aria-hidden="true" />
      )}

      {isMuted && (
        <span className="velt-badge-error absolute right-2 top-2 gap-1 font-mono">
          <MicOff className="h-3 w-3" aria-hidden="true" />
          MUTED
        </span>
      )}

      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/80 to-transparent px-3 pb-2 pt-6">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-velt-text-primary">
          {isMuted && <MicOff className="h-4 w-4 shrink-0 text-velt-error" aria-label="Microfone mutado" />}
          {speaking && <AudioLines className="h-4 w-4 shrink-0 text-velt-accent" aria-label="Falando" />}
          <span className="truncate">{label}</span>
          {isSharingScreen && (
            <MonitorUp className="h-4 w-4 shrink-0 text-velt-accent" aria-label="Compartilhando a tela" />
          )}
        </span>
        {!isLocal && (
          <div className="flex shrink-0 items-center gap-1.5">
            <ParticipantVolume nickname={nickname} />
            {peerConnection && status === 'live' && (hasVideo || isSharingScreen) && (
              <TileQuality peerConnection={peerConnection} stream={hasVideo ? stream : null} />
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
});
