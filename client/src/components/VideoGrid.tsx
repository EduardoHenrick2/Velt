// client/src/components/VideoGrid.tsx
import { useState } from 'react';
import { AnimatePresence } from 'framer-motion';

import { cn } from '../lib/utils';
import type { MediaStatus } from '../services/mediaRecovery';
import type { DisplaySurface } from '../services/screenShare';
import { ScreenShareTile } from './ScreenShareTile';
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
  /** Tela compartilhada por este participante (null/ausente = não compartilha). */
  screenStream?: MediaStream | null;
  /** Só local: superfície capturada e se a captura tem áudio. */
  screenSurface?: DisplaySurface | null;
  screenHasAudio?: boolean;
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

/** Tiles da faixa: largura fixa no celular (rolagem horizontal), coluna no desktop. */
const STRIP_TILE = 'w-40 shrink-0 sm:w-48 lg:w-full';

interface ScreenEntry {
  owner: GridParticipant;
  stream: MediaStream;
  isLocal: boolean;
}

/**
 * Tela em destaque: a escolhida pelo usuário, se ainda existir; senão a
 * primeira tela remota (ver a dos outros é o caso comum); senão a própria.
 */
function pickFeatured(screens: ScreenEntry[], chosen: string | null): ScreenEntry | null {
  return screens.find((s) => s.owner.userId === chosen) ?? screens.find((s) => !s.isLocal) ?? screens[0] ?? null;
}

/**
 * Grade responsiva para 1 a 6 participantes. O tile local vem primeiro.
 *
 * Com alguém compartilhando a tela, vira palco: a tela em destaque ocupa o
 * espaço principal e as câmeras (e as outras telas, em miniatura) ficam numa
 * faixa ao lado no desktop ou abaixo, com rolagem horizontal, no celular.
 *
 * @example
 * <VideoGrid participants={participants} localUserId={me} />
 */
export function VideoGrid({ participants, localUserId, audioOutputId = null, className }: VideoGridProps) {
  const [chosenScreen, setChosenScreen] = useState<string | null>(null);

  const ordered = [...participants].sort((a, b) => {
    if (a.userId === localUserId) return -1;
    if (b.userId === localUserId) return 1;
    return 0;
  });

  const screens: ScreenEntry[] = [];
  for (const p of ordered) {
    if (p.screenStream) screens.push({ owner: p, stream: p.screenStream, isLocal: p.userId === localUserId });
  }
  const featured = pickFeatured(screens, chosenScreen);

  const cameraTile = (p: GridParticipant, tileClass?: string) => (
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
      isSharingScreen={Boolean(p.screenStream)}
      className={tileClass}
    />
  );

  const screenTile = (s: ScreenEntry, thumbnail: boolean) => (
    <ScreenShareTile
      key={`screen-${s.owner.userId}`}
      ownerId={s.owner.userId}
      ownerName={s.owner.nickname}
      stream={s.stream}
      isLocal={s.isLocal}
      surface={s.owner.screenSurface}
      hasAudio={s.owner.screenHasAudio}
      audioOutputId={audioOutputId}
      onFeature={thumbnail ? setChosenScreen : undefined}
      className={thumbnail ? STRIP_TILE : 'max-w-[calc((100dvh_-_12rem)*16/9)]'}
    />
  );

  if (!featured) {
    return (
      <div className={cn('flex h-full w-full items-center justify-center overflow-auto p-4', className)}>
        <div className={cn('grid w-full gap-4', layoutFor(ordered.length))}>
          <AnimatePresence>{ordered.map((p) => cameraTile(p))}</AnimatePresence>
        </div>
      </div>
    );
  }

  return (
    <div className={cn('flex h-full w-full flex-col gap-3 overflow-hidden p-3 lg:flex-row lg:gap-4 lg:p-4', className)}>
      <section aria-label="Compartilhamento em destaque" className="flex min-h-0 min-w-0 flex-1 items-center justify-center">
        {screenTile(featured, false)}
      </section>
      <aside
        aria-label="Participantes"
        className="flex shrink-0 gap-3 overflow-x-auto pb-1 lg:w-56 lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden lg:pb-0 xl:w-64"
      >
        <AnimatePresence>
          {screens.filter((s) => s !== featured).map((s) => screenTile(s, true))}
          {ordered.map((p) => cameraTile(p, STRIP_TILE))}
        </AnimatePresence>
      </aside>
    </div>
  );
}
