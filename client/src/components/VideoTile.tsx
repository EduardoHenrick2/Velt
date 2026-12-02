// client/src/components/VideoTile.tsx
import { memo, useEffect, useMemo, useRef } from 'react';
import { motion } from 'framer-motion';
import { MicOff, MonitorUp, VideoOff } from 'lucide-react';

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
import { Avatar } from './ui/Avatar';
import { Button } from './ui/Button';
import { Chip } from './ui/Chip';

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

  const bracketColor = speaking ? 'border-velt-accent' : 'border-white/25';

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.2, ease: 'easeInOut' }}
      data-user-id={userId}
      data-speaking={speaking || undefined}
      role="group"
      aria-label={`Vídeo de ${label}`}
      className={cn(
        'velt-cut velt-cut-lg velt-cut-outline relative aspect-video w-full overflow-hidden bg-velt-bg-secondary transition-[box-shadow,border-color]',
        speaking
          ? '[--velt-cut-edge:var(--velt-accent)] [box-shadow:inset_0_0_0_3px_var(--velt-accent),inset_0_0_40px_rgba(0,229,255,0.22)]'
          : '[--velt-cut-edge:rgba(255,255,255,0.12)]',
        className,
      )}
    >
      {/* Colchetes de visor v4: acendem em ciano quando a pessoa fala */}
      <span aria-hidden="true" className={cn('pointer-events-none absolute left-3 top-3 z-20 h-4 w-4 border-l-2 border-t-2 transition-colors', bracketColor)} />
      <span aria-hidden="true" className={cn('pointer-events-none absolute bottom-3 left-3 z-20 h-4 w-4 border-b-2 border-l-2 transition-colors', bracketColor)} />
      <span aria-hidden="true" className={cn('pointer-events-none absolute bottom-3 right-3 z-20 h-4 w-4 border-b-2 border-r-2 transition-colors', bracketColor)} />

      {stream && <TileVideo stream={stream} isLocal={isLocal} audioOutputId={audioOutputId} plan={plan} />}

      {showAvatar && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[radial-gradient(120%_120%_at_18%_8%,#17414a,#131822_72%)] pb-6">
          <Avatar
            name={nickname}
            size={64}
            decorative
            className={cn(
              'transition-[box-shadow] duration-200',
              (status === 'connecting' || status === 'recovering') && 'ring-2 ring-velt-accent animate-pulse-ciano',
              speaking && 'ring-2 ring-velt-accent',
              status === 'disconnected' && 'ring-2 ring-velt-error',
            )}
          />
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
                <span className="font-mono text-xs text-velt-text-secondary">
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
                <Button size="sm" variant="outline" shape="cut" onClick={() => onRetryMedia(userId)}>
                  Tentar de novo
                </Button>
              )}
            </span>
          )}
          {status === 'live' && cameraOff && (
            <span className="flex items-center gap-1.5 text-xs text-velt-text-secondary">
              <VideoOff className="h-3.5 w-3.5" aria-hidden="true" />
              Câmera desligada
            </span>
          )}
        </div>
      )}

      {speaking && (
        <span
          className="absolute left-6 top-5 z-20 rounded-full bg-velt-accent px-2.5 py-0.5 font-mono text-[11px] font-bold tracking-[0.06em] text-velt-bg-primary"
          aria-hidden="true"
        >
          FALANDO
        </span>
      )}

      {status === 'unstable' && (
        <Chip
          variant="warning"
          size="sm"
          role="status"
          className="absolute left-6 top-5 z-20 bg-velt-bg-primary/90"
        >
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-velt-warning motion-reduce:animate-none" aria-hidden="true" />
          Conexão instável
        </Chip>
      )}

      {isMuted && (
        <div className="pointer-events-none absolute inset-0 bg-velt-bg-primary/35" aria-hidden="true" />
      )}

      {isMuted && (
        <Chip variant="error" size="sm" className="absolute right-6 top-5 z-20 bg-velt-bg-primary/90">
          <MicOff className="h-3 w-3" aria-hidden="true" />
          MUTED
        </Chip>
      )}

      {/* Pílula flutuante de nome + equalizador de fala (v4) */}
      <div className="absolute inset-x-4 bottom-4 z-20 flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 rounded-full border border-white/10 bg-velt-bg-primary/80 px-3 py-1 text-xs font-semibold text-velt-text-primary backdrop-blur-md">
          {isMuted && <MicOff className="h-3.5 w-3.5 shrink-0 text-velt-error" aria-label="Microfone mutado" />}
          {speaking && (
            <span className="inline-flex h-3.5 items-end gap-[2px]" aria-label="Falando">
              <span className="velt-eq-bar block w-[3px] rounded-sm bg-velt-accent" style={{ height: '6px' }} />
              <span className="velt-eq-bar block w-[3px] rounded-sm bg-velt-accent" style={{ height: '12px' }} />
              <span className="velt-eq-bar block w-[3px] rounded-sm bg-velt-accent" style={{ height: '9px' }} />
              <span className="velt-eq-bar block w-[3px] rounded-sm bg-velt-accent" style={{ height: '14px' }} />
            </span>
          )}
          <span className="truncate">{label}</span>
          {isMuted && <span className="font-normal text-velt-text-secondary">mudo</span>}
          {isSharingScreen && (
            <MonitorUp className="h-3.5 w-3.5 shrink-0 text-velt-accent" aria-label="Compartilhando a tela" />
          )}
        </span>
        {!isLocal && (
          <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-velt-bg-primary/80 px-2 py-0.5 backdrop-blur-md">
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
