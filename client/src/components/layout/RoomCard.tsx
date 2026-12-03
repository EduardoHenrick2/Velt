// client/src/components/layout/RoomCard.tsx
//
// Card ao vivo de Sala de Voz (wireframe Cyber Ciano):
// - Ocupada/AO VIVO: borda ciano com glow, waveform animada (.wave-bar), badge laranja AO VIVO,
//   pilha de avatares, contador X / 6 e botão ciano "Entrar" / "Voltar à sala".
// - Disponível: fundo #0c131d, controles rápidos de mic/câmera, ícone discreto ⓘ para detalhes técnicos e botão único "Entrar".
import { Headphones, Info, Mic, MicOff, Video, VideoOff, Volume2 } from 'lucide-react';
import { cn } from '../../lib/utils';
import { inCallCountAria, inRoomCount, LABELS } from '../../copy/labels';
import { TOOLTIPS } from '../../copy/tooltips';
import { MAX_ROOM_USERS } from '../../services/roomLimits';
import { Badge, Button, Card, Tooltip } from '../../ui';
import { Avatar } from '../ui/Avatar';

export interface RoomParticipantPreview {
  name: string;
  avatarUrl?: string | null;
}

export interface RoomCardProps {
  /** Índice visual da sala (1 -> "Sala 01"). */
  index: number;
  channelName: string;
  serverName: string;
  /** Esta sala está em chamada ativa agora pelo usuário? */
  isLive: boolean;
  /** Participantes conhecidos na sala (opcional, para pilha de avatares e contagem). */
  participants?: RoomParticipantPreview[];
  micOn: boolean;
  camOn: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onEnter: () => void;
}

export function RoomCard({
  index,
  channelName,
  isLive,
  participants = [],
  micOn,
  camOn,
  onToggleMic,
  onToggleCam,
  onEnter,
}: RoomCardProps) {
  // Fonte única: quem está na sala segundo o voice_state (lib/voiceOccupancy). Sem número fixo.
  const count = participants.length;
  const active = isLive || count > 0;
  const visibleAvatars = participants.slice(0, 3);
  const extraCount = Math.max(0, participants.length - visibleAvatars.length);

  return (
    <Card
      role="article"
      aria-label={`Sala de voz ${channelName}`}
      className={cn(
        'flex flex-col justify-between gap-4 transition-all duration-200',
        active
          ? 'border-[var(--ds-primary)] shadow-[0_0_24px_rgba(6,182,212,0.14)] hover:brightness-110'
          : 'border-[var(--ds-border)] bg-[var(--ds-surface)] hover:border-[var(--ds-primary)]/40',
      )}
      style={
        active
          ? { background: 'linear-gradient(160deg, #0b1926 0%, #09121c 100%)' }
          : undefined
      }
    >
      {/* Topo: ícone/waveform + badge + nome + contador */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          {active ? (
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center gap-0.5 rounded-[var(--ds-radius-lg)] bg-[var(--ds-primary-soft)]"
              aria-hidden="true"
            >
              <span className="wave-bar h-4 w-1 rounded-full bg-[var(--ds-primary)]" />
              <span className="wave-bar h-6 w-1 rounded-full bg-[var(--ds-primary)]" />
              <span className="wave-bar h-5 w-1 rounded-full bg-[var(--ds-primary)]" />
              <span className="wave-bar h-3 w-1 rounded-full bg-[var(--ds-primary)]" />
            </div>
          ) : (
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--ds-radius-lg)] bg-[var(--ds-bg)] text-[var(--ds-text-muted)]"
              aria-hidden="true"
            >
              <Volume2 className="h-4 w-4" />
            </div>
          )}

          <div className="min-w-0">
            {active && (
              <Badge variant="warning" className="mb-1 text-[10px] uppercase">
                AO VIVO
              </Badge>
            )}
            <h3
              className="truncate text-sm font-semibold text-[var(--ds-text)]"
              title={channelName}
            >
              {channelName}
            </h3>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Tooltip content={`${LABELS.roomCardBadge} • Áudio e vídeo adaptativos (até 1080p60)`}>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Detalhes técnicos de ${channelName}`}
              className="h-9 w-9 min-h-[36px] min-w-[36px] p-0 text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </Tooltip>
          <Badge
            variant={active ? 'primary' : 'neutral'}
            className="font-mono"
            aria-label={inCallCountAria(count, MAX_ROOM_USERS)}
          >
            {inRoomCount(count)}
          </Badge>
        </div>
      </div>

      {/* Rodapé: pilha de avatares + toggles rápidos + CTA Entrar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {visibleAvatars.length > 0 ? (
            <div className="flex -space-x-2">
              {visibleAvatars.map((p) => (
                <Avatar
                  key={p.name}
                  name={p.name}
                  size={28}
                  src={p.avatarUrl}
                  className={active ? 'border-[#0b1926]' : 'border-[var(--ds-surface)]'}
                  decorative
                />
              ))}
              {extraCount > 0 && (
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border-2 border-[#0b1926] bg-[var(--ds-bg)] text-[11px] font-semibold text-[var(--ds-text-muted)]">
                  +{extraCount}
                </span>
              )}
            </div>
          ) : (
            <span className="font-mono text-[11px] text-[var(--ds-text-muted)]">
              Sala {String(index).padStart(2, '0')}
            </span>
          )}

          <div className="flex items-center gap-1.5">
            <Tooltip content={micOn ? TOOLTIPS.joinWithMicOn : TOOLTIPS.joinWithMicOff}>
              <Button
                variant={micOn ? 'secondary' : 'ghost'}
                size="sm"
                onClick={onToggleMic}
                aria-pressed={micOn}
                aria-label={micOn ? TOOLTIPS.joinWithMicOn : TOOLTIPS.joinWithMicOff}
                className={cn(
                  'h-9 w-9 min-h-[36px] min-w-[36px] border p-0',
                  micOn
                    ? 'border-[var(--ds-primary)]/40 bg-[var(--ds-primary-soft)] text-[var(--ds-primary)]'
                    : 'border-[var(--ds-border)] bg-[var(--ds-bg)] text-[var(--ds-text-muted)] hover:border-[var(--ds-primary)]/40 hover:text-[var(--ds-text)]',
                )}
              >
                {micOn ? <Mic className="h-3.5 w-3.5" aria-hidden="true" /> : <MicOff className="h-3.5 w-3.5" aria-hidden="true" />}
              </Button>
            </Tooltip>
            <Tooltip content={camOn ? TOOLTIPS.joinWithCameraOn : TOOLTIPS.joinWithCameraOff}>
              <Button
                variant={camOn ? 'secondary' : 'ghost'}
                size="sm"
                onClick={onToggleCam}
                aria-pressed={camOn}
                aria-label={camOn ? TOOLTIPS.joinWithCameraOn : TOOLTIPS.joinWithCameraOff}
                className={cn(
                  'h-9 w-9 min-h-[36px] min-w-[36px] border p-0',
                  camOn
                    ? 'border-[var(--ds-primary)]/40 bg-[var(--ds-primary-soft)] text-[var(--ds-primary)]'
                    : 'border-[var(--ds-border)] bg-[var(--ds-bg)] text-[var(--ds-text-muted)] hover:border-[var(--ds-primary)]/40 hover:text-[var(--ds-text)]',
                )}
              >
                {camOn ? <Video className="h-3.5 w-3.5" aria-hidden="true" /> : <VideoOff className="h-3.5 w-3.5" aria-hidden="true" />}
              </Button>
            </Tooltip>
          </div>
        </div>

        {/* Único CTA de entrada numa sala de voz (T14): tamanho médio, sempre em destaque. */}
        <Button
          variant={active ? 'primary' : 'secondary'}
          size="sm"
          onClick={onEnter}
          aria-label={isLive ? `Voltar para ${channelName}` : `Entrar em ${channelName}`}
          className={cn(
            'shrink-0',
            !active && 'border-[var(--ds-primary)]/60 bg-[var(--ds-primary-soft)] text-[var(--ds-primary)] hover:bg-[var(--ds-primary)]/20',
          )}
        >
          <Headphones className="h-4 w-4" aria-hidden="true" />
          <span>{isLive ? 'Voltar' : 'Entrar'}</span>
        </Button>
      </div>
    </Card>
  );
}
