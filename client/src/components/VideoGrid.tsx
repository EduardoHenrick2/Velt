// client/src/components/VideoGrid.tsx
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'framer-motion';

import { cn } from '../lib/utils';
import { INITIAL_SPEAKER_STATE, nextActiveSpeaker } from '../services/activeSpeaker';
import type { MediaStatus } from '../services/mediaRecovery';
import { playbackPlan } from '../services/peerVolume';
import type { DisplaySurface } from '../services/screenShare';
import { usePeerAudioPref } from '../store/useVolumeStore';
import { ScreenShareTile } from './ScreenShareTile';
import { TileVideo, VideoTile } from './VideoTile';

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
  /** Texto de qualidade exibido no palco de tela compartilhada. */
  qualityHint?: string;
  className?: string;
}

const LAYOUTS: Record<number, string> = {
  1: 'grid-cols-1 max-w-2xl',
  2: 'grid-cols-1 md:grid-cols-2 max-w-5xl',
  3: 'grid-cols-1 md:grid-cols-2 max-w-5xl',
  4: 'grid-cols-1 md:grid-cols-2 max-w-5xl',
  5: 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 max-w-6xl',
  6: 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 max-w-6xl',
};

/** A partir de quantas pessoas o palco destaca quem fala (com 2, a grade já mostra os dois grandes). */
const SPOTLIGHT_MIN_PARTICIPANTS = 3;
/** Reavalia o destaque enquanto alguém fala (para os prazos da histerese vencerem). */
const SPEAKER_TICK_MS = 500;
// TODO(copy): aria-label da área do falante em destaque.
const spotlightAria = (name: string): string => `Em destaque: ${name}`;

function layoutFor(count: number): string {
  return LAYOUTS[Math.min(Math.max(count, 1), 6)];
}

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
 * Mantém a reprodução de áudio (com volume individual e audioOutputId) de peers
 * remotos quando o palco está dedicado à tela compartilhada e os VideoTiles não
 * estão montados.
 */
const HiddenRemoteAudio = memo(function HiddenRemoteAudio({
  nickname,
  stream,
  audioOutputId,
}: {
  nickname: string;
  stream: MediaStream;
  audioOutputId: string | null;
}) {
  const audioPref = usePeerAudioPref(nickname);
  const plan = useMemo(() => playbackPlan(audioPref), [audioPref]);
  return (
    <div className="sr-only" aria-hidden="true">
      <TileVideo stream={stream} isLocal={false} audioOutputId={audioOutputId} plan={plan} />
    </div>
  );
});

/**
 * Palco principal da sala de chamada (1 a 6 participantes).
 *
 * - Quando há compartilhamento de tela ativo: destaca o ScreenShareTile em tela
 *   cheia no palco (com alternador de miniaturas se houver mais de uma tela) e
 *   mantém o áudio dos peers remotos ativo em segundo plano.
 * - Quando é chamada de voz/câmera: exibe a grade Cyber Ciano de VideoTiles.
 */
export function VideoGrid({
  participants,
  localUserId,
  audioOutputId = null,
  qualityHint,
  className,
}: VideoGridProps) {
  const [chosenScreen, setChosenScreen] = useState<string | null>(null);

  const ordered = [...participants].sort((a, b) => {
    if (a.userId === localUserId) return -1;
    if (b.userId === localUserId) return 1;
    return 0;
  });

  // Quem está falando agora (cada VideoTile avisa) → quem fica no tile principal (T29).
  const [speakingIds, setSpeakingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [speaker, setSpeaker] = useState(INITIAL_SPEAKER_STATE);
  const handleSpeakingChange = useCallback((id: string, speaking: boolean) => {
    setSpeakingIds((current) => {
      if (current.has(id) === speaking) return current;
      const next = new Set(current);
      if (speaking) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const participantKey = ordered.map((p) => p.userId).join('|');
  useEffect(() => {
    const ids = participantKey === '' ? [] : participantKey.split('|');
    const step = (): void =>
      setSpeaker((state) => {
        const next = nextActiveSpeaker(state, {
          speaking: speakingIds,
          participants: ids,
          selfId: localUserId,
          now: performance.now(),
        });
        return next.featured === state.featured &&
          Object.keys(next.speakingSince).join() === Object.keys(state.speakingSince).join()
          ? state
          : next;
      });
    step();
    if (speakingIds.size === 0) return;
    const timer = window.setInterval(step, SPEAKER_TICK_MS);
    return () => window.clearInterval(timer);
  }, [speakingIds, participantKey, localUserId]);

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
      onSpeakingChange={handleSpeakingChange}
      featured={p.userId === speaker.featured}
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
      qualityHint={thumbnail ? undefined : qualityHint}
      onFeature={thumbnail ? setChosenScreen : undefined}
      className={thumbnail ? 'w-44 shrink-0 sm:w-52' : 'h-full w-full'}
    />
  );

  // Modo voz / câmera com 3+ pessoas e alguém falando: quem fala fica grande, o resto numa faixa.
  const spotlight =
    !featured && ordered.length >= SPOTLIGHT_MIN_PARTICIPANTS
      ? ordered.find((p) => p.userId === speaker.featured) ?? null
      : null;
  if (spotlight) {
    return (
      <div
        className={cn(
          'flex h-full w-full flex-col gap-2.5 overflow-hidden rounded-2xl border border-[#192b3d] bg-[radial-gradient(circle_at_60%_40%,#092638_0%,#071019_58%,#050a10_100%)] p-3 sm:p-4',
          className,
        )}
      >
        <section aria-label={spotlightAria(spotlight.nickname)} className="flex min-h-0 flex-1 items-center justify-center">
          <div className="w-full max-w-4xl">{cameraTile(spotlight)}</div>
        </section>
        <div className="flex shrink-0 justify-center gap-2.5 overflow-x-auto pb-0.5">
          <AnimatePresence>
            {ordered.filter((p) => p !== spotlight).map((p) => cameraTile(p, 'w-36 shrink-0 sm:w-44'))}
          </AnimatePresence>
        </div>
      </div>
    );
  }

  // Modo voz / câmera (sem tela compartilhada): palco limpo com grade Cyber Ciano.
  if (!featured) {
    return (
      <div
        className={cn(
          'flex h-full w-full items-center justify-center overflow-auto rounded-2xl border border-[#192b3d] bg-[radial-gradient(circle_at_60%_40%,#092638_0%,#071019_58%,#050a10_100%)] p-3 sm:p-4',
          className,
        )}
      >
        <div className={cn('grid w-full gap-3 sm:gap-4', layoutFor(ordered.length))}>
          <AnimatePresence>{ordered.map((p) => cameraTile(p))}</AnimatePresence>
        </div>
      </div>
    );
  }

  // Modo compartilhamento de tela: palco principal dedicado ao ScreenShareTile.
  const secondaryScreens = screens.filter((s) => s !== featured);

  return (
    <div className={cn('flex h-full w-full flex-col gap-2.5 overflow-hidden', className)}>
      <section
        aria-label="Compartilhamento em destaque"
        className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center"
      >
        {screenTile(featured, false)}
      </section>

      {secondaryScreens.length > 0 && (
        <aside
          aria-label="Outras telas compartilhadas"
          className="flex shrink-0 items-center gap-2.5 overflow-x-auto pb-0.5"
        >
          <AnimatePresence>{secondaryScreens.map((s) => screenTile(s, true))}</AnimatePresence>
        </aside>
      )}

      {/* Mantém o áudio de todos os peers remotos tocando com volume/sinkId preservados. */}
      {ordered
        .filter((p) => p.userId !== localUserId && p.stream !== null)
        .map((p) => (
          <HiddenRemoteAudio
            key={`audio-${p.userId}`}
            nickname={p.nickname}
            stream={p.stream!}
            audioOutputId={audioOutputId}
          />
        ))}
    </div>
  );
}
