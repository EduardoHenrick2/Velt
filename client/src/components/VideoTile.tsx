// client/src/components/VideoTile.tsx
import { memo, useEffect, useMemo, useRef } from 'react';
import { motion } from 'framer-motion';
import { AudioLines, MicOff, VideoOff } from 'lucide-react';

import { cn } from '../lib/utils';
import { useVoiceActivity } from '../hooks/useVoiceActivity';
import { useWebRTCStats } from '../hooks/useWebRTCStats';
import { createAudioBoost, type AudioBoost } from '../services/audioBoost';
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
  className?: string;
}

type TileStatus = 'live' | 'connecting' | 'disconnected';

function tileStatus(stream: MediaStream | null, state: RTCPeerConnectionState | undefined): TileStatus {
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
 */
function TileVideo({
  stream,
  isLocal,
  audioOutputId,
  plan,
}: {
  stream: MediaStream;
  isLocal: boolean;
  audioOutputId: string | null;
  plan: PlaybackPlan;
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
      className={cn('h-full w-full object-cover', isLocal && '-scale-x-100')}
    />
  );
}

/** Coleta stats do peer e mostra o QualityIndicator. Re-renderiza sozinho a cada segundo. */
function TileQuality({ peerConnection }: { peerConnection: RTCPeerConnection }) {
  const stats = useWebRTCStats({ peerConnection });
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
  className,
}: VideoTileProps) {
  const status = tileStatus(stream, connectionState);
  const showAvatar = !stream || isCameraOff || status !== 'live';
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
              status === 'connecting' && 'border-velt-accent animate-pulse-ciano',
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
          {status === 'disconnected' && (
            <span className="flex items-center gap-2 text-sm text-velt-error" role="status">
              <span className="velt-status-disconnected" aria-hidden="true" />
              Desconectado
            </span>
          )}
          {status === 'live' && isCameraOff && (
            <span className="flex items-center gap-2 text-sm text-velt-text-muted">
              <VideoOff className="h-4 w-4" aria-hidden="true" />
              Câmera desligada
            </span>
          )}
        </div>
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
        </span>
        {!isLocal && (
          <div className="flex shrink-0 items-center gap-1.5">
            <ParticipantVolume nickname={nickname} />
            {peerConnection && status === 'live' && <TileQuality peerConnection={peerConnection} />}
          </div>
        )}
      </div>
    </motion.div>
  );
});
