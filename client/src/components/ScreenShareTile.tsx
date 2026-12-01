// client/src/components/ScreenShareTile.tsx
import { memo, useMemo } from 'react';
import { motion } from 'framer-motion';
import { Maximize2, MonitorUp, Volume2, VolumeX } from 'lucide-react';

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
  className,
}: ScreenShareTileProps) {
  const audioPref = usePeerAudioPref(ownerName);
  const plan = useMemo(() => playbackPlan(audioPref), [audioPref]);
  const title = isLocal ? 'Sua tela' : `Tela de ${ownerName}`;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.2, ease: 'easeInOut' }}
      data-screen-owner={ownerId}
      role="group"
      aria-label={isLocal ? 'Sua tela compartilhada' : `Tela compartilhada por ${ownerName}`}
      className={cn('velt-video-tile aspect-video w-full border-velt-accent/40 bg-black', className)}
    >
      <TileVideo stream={stream} isLocal={isLocal} audioOutputId={audioOutputId} plan={plan} fit="contain" mirror={false} />

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/80 to-transparent px-3 pb-6 pt-2">
        <span className="velt-badge-accent shrink-0 gap-1 font-mono text-[10px]">
          <MonitorUp className="h-3 w-3" aria-hidden="true" />
          AO VIVO
        </span>
        <span className="truncate text-sm font-medium text-velt-text-primary">{title}</span>
        {isLocal && (
          <span className="ml-auto flex shrink-0 items-center gap-1 font-mono text-[11px] text-velt-text-secondary">
            {surfaceLabel(surface)}
            {hasAudio ? (
              <Volume2 className="h-3.5 w-3.5 text-velt-accent" aria-label="com áudio" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" aria-label="sem áudio" />
            )}
          </span>
        )}
      </div>

      {onFeature && (
        <button
          type="button"
          onClick={() => onFeature(ownerId)}
          className="absolute inset-0 flex items-end justify-end p-2 opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velt-accent"
          aria-label={`Destacar ${isLocal ? 'sua tela' : `a tela de ${ownerName}`}`}
        >
          <span className="velt-badge gap-1 border border-velt-border bg-velt-bg-primary/90 text-xs">
            <Maximize2 className="h-3 w-3" aria-hidden="true" />
            Destacar
          </span>
        </button>
      )}
    </motion.div>
  );
});
