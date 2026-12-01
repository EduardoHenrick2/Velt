// client/src/components/VideoGrid.tsx
import { AnimatePresence } from 'framer-motion';

import { cn } from '../lib/utils';
import type { MediaStatus } from '../services/mediaRecovery';
import { VideoTile } from './VideoTile';

export interface GridParticipant {
  userId: string;
  nickname: string;
  stream: MediaStream | null;
  isSpeaking?: boolean;
  isMuted?: boolean;
  isCameraOff?: boolean;
  connectionState?: RTCPeerConnectionState;
  peerConnection?: RTCPeerConnection | null;
  /** Estado da mídia com recuperação (só remotos). */
  mediaStatus?: MediaStatus;
  recoveryAttempt?: number;
  recoveryMaxAttempts?: number;
  /** Nova tentativa manual depois da falha definitiva. */
  onRetryMedia?: (userId: string) => void;
}

export interface VideoGridProps {
  /** Todos os participantes, inclusive o local. */
  participants: GridParticipant[];
  localUserId: string;
  /** Saída de áudio dos vídeos remotos (null = padrão do sistema). */
  audioOutputId?: string | null;
  className?: string;
}

/**
 * Colunas por quantidade de participantes. A largura máxima mantém os tiles
 * 16:9 dentro da altura útil (100dvh menos header e barra de controles):
 * largura = (altura / linhas) * 16/9 * colunas.
 *
 * As classes são literais para o Tailwind encontrá-las no build.
 */
const LAYOUTS: Record<number, string> = {
  1: 'grid-cols-1 max-w-[calc((100dvh_-_10rem)*16/9)]',
  2: 'grid-cols-1 md:grid-cols-2 md:max-w-[calc((100dvh_-_10rem)*32/9)]',
  3: 'grid-cols-1 md:grid-cols-2 md:max-w-[calc((100dvh_-_10rem)*16/9)]',
  4: 'grid-cols-1 md:grid-cols-2 md:max-w-[calc((100dvh_-_10rem)*16/9)]',
  5: 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 lg:max-w-[calc((100dvh_-_10rem)*24/9)]',
  6: 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 lg:max-w-[calc((100dvh_-_10rem)*24/9)]',
};

function layoutFor(count: number): string {
  return LAYOUTS[Math.min(Math.max(count, 1), 6)];
}

/**
 * Grade responsiva para 1 a 6 participantes. O tile local vem primeiro.
 *
 * @example
 * <VideoGrid participants={participants} localUserId={me} />
 */
export function VideoGrid({ participants, localUserId, audioOutputId = null, className }: VideoGridProps) {
  const ordered = [...participants].sort((a, b) => {
    if (a.userId === localUserId) return -1;
    if (b.userId === localUserId) return 1;
    return 0;
  });

  return (
    <div className={cn('flex h-full w-full items-center justify-center overflow-auto p-4', className)}>
      <div className={cn('grid w-full gap-4', layoutFor(ordered.length))}>
        <AnimatePresence>
          {ordered.map((p) => (
            <VideoTile
              key={p.userId}
              userId={p.userId}
              nickname={p.nickname}
              stream={p.stream}
              isLocal={p.userId === localUserId}
              isSpeaking={p.isSpeaking}
              isMuted={p.isMuted}
              isCameraOff={p.isCameraOff}
              connectionState={p.connectionState}
              peerConnection={p.peerConnection}
              mediaStatus={p.mediaStatus}
              recoveryAttempt={p.recoveryAttempt}
              recoveryMaxAttempts={p.recoveryMaxAttempts}
              onRetryMedia={p.onRetryMedia}
              audioOutputId={audioOutputId}
            />
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
