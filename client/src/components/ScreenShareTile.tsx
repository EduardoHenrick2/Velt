// client/src/components/ScreenShareTile.tsx
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Maximize2, Minimize2, MonitorUp, Volume2, VolumeX } from 'lucide-react';

import { cn } from '../lib/utils';
import { playbackPlan } from '../services/peerVolume';
import { surfaceLabel, type DisplaySurface } from '../services/screenShare';
import { usePeerAudioPref } from '../store/useVolumeStore';
import { TileVideo } from './VideoTile';

export interface ScreenShareTileProps {
  /** Dono da transmissão. */
  ownerId: string;
  ownerName: string;
  stream: MediaStream;
  /** A própria tela: prévia muda, sem áudio local. */
  isLocal: boolean;
  /** Só local: o que está sendo capturado. */
  surface?: DisplaySurface | null;
  /** Só local: a captura trouxe áudio. */
  hasAudio?: boolean;
  /** Saída de áudio (setSinkId) para o áudio da tela remota. */
  audioOutputId?: string | null;
  /** Miniatura na faixa lateral: clicar destaca a tela. */
  onFeature?: (ownerId: string) => void;
  /** Informação de qualidade exibida no palco (ex.: '1080p60 • 8 Mbps • Direct P2P'). */
  qualityHint?: string;
  className?: string;
}

/**
 * Tela compartilhada por um participante. O vídeo aparece inteiro
 * (object-contain), sem espelhar. O áudio da tela remota segue o volume
 * individual do dono (mesma preferência do tile da câmera).
 */
export const ScreenShareTile = memo(function ScreenShareTile({
  ownerId,
  ownerName,
  stream,
  isLocal,
  surface = null,
  hasAudio = false,
  audioOutputId = null,
  onFeature,
  qualityHint,
  className,
}: ScreenShareTileProps) {
  const audioPref = usePeerAudioPref(ownerName);
  const plan = useMemo(() => playbackPlan(audioPref), [audioPref]);
  const title = isLocal ? 'Sua tela' : `Transmissão de Tela — ${ownerName}`;
  const isThumbnail = Boolean(onFeature);

  const tileRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFsChange = (): void => {
      setIsFullscreen(document.fullscreenElement === tileRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback((): void => {
    const el = tileRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      void document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
      void el.requestFullscreen().catch(() => {});
    }
  }, []);

  return (
    <motion.div
      ref={tileRef}
      layout
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.2, ease: 'easeInOut' }}
      onDoubleClick={!isThumbnail ? toggleFullscreen : undefined}
      data-screen-owner={ownerId}
      role="group"
      aria-label={isLocal ? 'Sua tela compartilhada' : `Tela compartilhada por ${ownerName}`}
      className={cn(
        'relative w-full overflow-hidden',
        isFullscreen
          ? 'rounded-none border-0 bg-[#050a10]'
          : 'rounded-2xl border border-[#192b3d] bg-[radial-gradient(circle_at_60%_40%,#09344c_0%,#071522_55%,#050a10_100%)]',
        isThumbnail ? 'aspect-video' : 'h-full min-h-[260px]',
        className,
      )}
    >
      <TileVideo stream={stream} isLocal={isLocal} audioOutputId={audioOutputId} plan={plan} fit="contain" mirror={false} />

      {/* Barra superior discreta com título e metadados */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-[#050a10]/85 via-[#050a10]/40 to-transparent px-3.5 pb-6 pt-3">
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#06d6f0]/35 bg-[#06d6f0]/15 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-[#06d6f0]">
          <MonitorUp className="h-3 w-3" aria-hidden="true" />
          AO VIVO
        </span>
        <span className="truncate text-xs font-semibold text-[#e6f1f8] sm:text-sm">{title}</span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {!isThumbnail && qualityHint && (
            <span className="hidden shrink-0 font-mono text-[11px] text-[#7dd3fc] sm:inline">
              {qualityHint}
            </span>
          )}
          {isLocal && (
            <span className="flex shrink-0 items-center gap-1.5 rounded-lg border border-[#1e354a] bg-[#070b10]/75 px-2 py-0.5 font-mono text-[11px] text-[#9db2c7]">
              {surfaceLabel(surface)}
              {hasAudio ? (
                <Volume2 className="h-3.5 w-3.5 text-[#06d6f0]" aria-label="com áudio" />
              ) : (
                <VolumeX className="h-3.5 w-3.5 text-[#8ba1b8]" aria-label="sem áudio" />
              )}
            </span>
          )}
          {!isThumbnail && (
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Sair da tela cheia da transmissão' : 'Tela cheia da transmissão'}
              title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              className="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-lg border border-[#1e354a] bg-[#070b10]/80 text-[#9db2c7] transition-colors hover:border-[#06d6f0]/60 hover:text-[#e6f1f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06d6f0]"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Pílula inferior esquerda "Compartilhando tela" (wireframe #screen-call) */}
      {!isThumbnail && (
        <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-2 rounded-xl border border-[#1e354a] bg-[#070b10]/80 px-3 py-1.5 text-xs text-[#e6f1f8] backdrop-blur-md">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[#06d6f0] shadow-[0_0_8px_#06d6f0]" aria-hidden="true" />
          <span>Compartilhando tela</span>
        </div>
      )}

      {onFeature && (
        <button
          type="button"
          onClick={() => onFeature(ownerId)}
          className="absolute inset-0 flex items-end justify-end bg-black/10 p-2 opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06d6f0]"
          aria-label={`Destacar ${isLocal ? 'sua tela' : `a tela de ${ownerName}`}`}
        >
          <span className="inline-flex items-center gap-1 rounded-lg border border-[#1e354a] bg-[#070b10]/90 px-2.5 py-1 text-xs font-medium text-[#e6f1f8]">
            <Maximize2 className="h-3 w-3 text-[#06d6f0]" aria-hidden="true" />
            Destacar
          </span>
        </button>
      )}
    </motion.div>
  );
});
