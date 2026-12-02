// client/src/components/layout/RoomCard.tsx
//
// Ficha de sala v4 (Guia de formato · Tela 2 / Tela 6):
// 1. Espinha lateral (medidor de atividade, laranja quando ao vivo)
// 2. Rótulo mono ("SALA 01") + Chip de status (AO VIVO / Disponível)
// 3. Título em Chakra Petch 22/26
// 4. Apoio (servidor + capacidade)
// 5. Ação principal (Button shape="cut") + controles rápidos de mic e câmera
import { Mic, MicOff, Video, VideoOff } from 'lucide-react';
import { cn } from '../../lib/utils';
import { MAX_ROOM_USERS } from '../../services/roomLimits';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';

export interface RoomCardProps {
  /** Índice visual da sala (1 -> "SALA 01"). */
  index: number;
  channelName: string;
  serverName: string;
  /** Esta sala está em chamada ativa agora pelo usuário? */
  isLive: boolean;
  micOn: boolean;
  camOn: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onEnter: () => void;
}

const SPINE_BARS = 8;

export function RoomCard({
  index,
  channelName,
  serverName,
  isLive,
  micOn,
  camOn,
  onToggleMic,
  onToggleCam,
  onEnter,
}: RoomCardProps) {
  const code = `Sala ${String(index).padStart(2, '0')}`;
  const activeBars = isLive ? 5 : 0;

  return (
    <article
      className={cn(
        'velt-cut velt-cut-lg velt-cut-outline flex overflow-hidden transition-colors',
        isLive
          ? 'bg-gradient-to-br from-velt-live/15 via-velt-bg-secondary/95 to-velt-bg-secondary [--velt-cut-edge:var(--velt-live)]'
          : 'bg-velt-bg-secondary [--velt-cut-edge:var(--velt-border)] hover:[--velt-cut-edge:var(--velt-text-muted)]',
      )}
    >
      {/* Espinha de atividade (medidor lateral) */}
      <div
        aria-hidden="true"
        className="flex w-[22px] shrink-0 justify-center border-r border-velt-border bg-white/[0.025] py-3"
      >
        <span className="flex h-full w-1.5 flex-col-reverse gap-[3px]">
          {Array.from({ length: SPINE_BARS }, (_, i) => (
            <span
              key={i}
              className={cn(
                'block w-1.5 flex-1 rounded-[1px]',
                i < activeBars ? 'bg-velt-live' : 'bg-velt-border',
              )}
            />
          ))}
        </span>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="velt-label">{code}</span>
          <Chip variant={isLive ? 'live' : 'neutral'} size="sm">
            {isLive ? 'AO VIVO' : 'Voz'}
          </Chip>
        </div>

        <h3 className="truncate font-display text-velt-card text-velt-text-primary" title={channelName}>
          {channelName}
        </h3>

        <div className="flex items-center justify-between gap-2 text-velt-support text-velt-text-secondary">
          <span className="truncate">{serverName}</span>
          <span className="velt-data shrink-0 text-velt-text-secondary">
            {isLive ? `Em chamada · até ${MAX_ROOM_USERS}` : `até ${MAX_ROOM_USERS}`}
          </span>
        </div>

        <div className="mt-1 flex items-center gap-1.5">
          <Button
            variant={isLive ? 'primary' : 'outline'}
            size="control"
            shape="cut"
            onClick={onEnter}
            className="min-w-0 flex-1"
          >
            {isLive ? 'Voltar à sala' : 'Entrar'}
          </Button>
          <button
            type="button"
            onClick={onToggleMic}
            aria-pressed={micOn}
            aria-label={micOn ? 'Microfone ligado ao entrar' : 'Microfone desligado ao entrar'}
            title={micOn ? 'Entrar com microfone ligado' : 'Entrar com microfone desligado'}
            className={cn(
              'flex h-control w-11 shrink-0 items-center justify-center rounded-xl border transition-colors',
              micOn
                ? 'border-velt-accent bg-velt-accent/10 text-velt-accent'
                : 'border-velt-text-muted text-velt-text-secondary hover:border-velt-accent hover:text-velt-accent',
            )}
          >
            {micOn ? <Mic className="h-4 w-4" aria-hidden="true" /> : <MicOff className="h-4 w-4" aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={onToggleCam}
            aria-pressed={camOn}
            aria-label={camOn ? 'Câmera ligada ao entrar' : 'Câmera desligada ao entrar'}
            title={camOn ? 'Entrar com câmera ligada' : 'Entrar com câmera desligada'}
            className={cn(
              'flex h-control w-11 shrink-0 items-center justify-center rounded-xl border transition-colors',
              camOn
                ? 'border-velt-accent bg-velt-accent/10 text-velt-accent'
                : 'border-velt-text-muted text-velt-text-secondary hover:border-velt-accent hover:text-velt-accent',
            )}
          >
            {camOn ? <Video className="h-4 w-4" aria-hidden="true" /> : <VideoOff className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>
      </div>
    </article>
  );
}
