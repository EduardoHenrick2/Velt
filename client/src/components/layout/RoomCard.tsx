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
import { Avatar } from '../ui/Avatar';
import { Tooltip } from '../ui/Tooltip';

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
    <article
      aria-label={`Sala de voz ${channelName}`}
      className={cn(
        'flex flex-col justify-between gap-4 rounded-2xl border p-4 transition-all duration-200',
        active
          ? 'border-velt-accent shadow-[0_0_24px_rgba(6,214,240,0.12)] hover:brightness-110'
          : 'border-[#1a2838] bg-velt-bg-secondary hover:border-velt-accent/40',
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
              className="flex h-10 w-10 shrink-0 items-center justify-center gap-0.5 rounded-xl bg-velt-accent/12"
              aria-hidden="true"
            >
              <span className="wave-bar h-4 w-1 rounded-full bg-velt-accent" />
              <span className="wave-bar h-6 w-1 rounded-full bg-velt-accent" />
              <span className="wave-bar h-5 w-1 rounded-full bg-velt-accent" />
              <span className="wave-bar h-3 w-1 rounded-full bg-velt-accent" />
            </div>
          ) : (
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#131f2e] text-[#7e97b0]"
              aria-hidden="true"
            >
              <Volume2 className="h-4 w-4" />
            </div>
          )}

          <div className="min-w-0">
            {active && (
              <span className="mb-1 inline-block rounded-full bg-velt-live px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#090e15]">
                AO VIVO
              </span>
            )}
            <h3
              className="truncate text-sm font-semibold text-velt-text-primary"
              title={channelName}
            >
              {channelName}
            </h3>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Tooltip content={`${LABELS.roomCardBadge} • Áudio e vídeo adaptativos (até 1080p60)`}>
            <button
              type="button"
              aria-label={`Detalhes técnicos de ${channelName}`}
              className="flex h-6 w-6 items-center justify-center rounded-md text-[#6d849b] transition-colors hover:bg-white/5 hover:text-velt-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velt-accent"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </Tooltip>
          <span
            className={cn(
              'shrink-0 rounded-md px-2 py-0.5 font-mono text-xs',
              active ? 'bg-[#0f2233] text-velt-accent' : 'bg-[#131f2e] text-velt-text-secondary',
            )}
            aria-label={inCallCountAria(count, MAX_ROOM_USERS)}
          >
            {inRoomCount(count)}
          </span>
        </div>
      </div>

      {/* Rodapé: pilha de avatares + toggles rápidos + CTA Entrar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {visibleAvatars.length > 0 ? (
            <div className="flex -space-x-2">
              {visibleAvatars.map((p) => (
                <Avatar
                  key={p.name}
                  name={p.name}
                  size={28}
                  src={p.avatarUrl}
                  className={active ? 'border-[#0b1926]' : 'border-velt-bg-secondary'}
                  decorative
                />
              ))}
              {extraCount > 0 && (
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border-2 border-[#0b1926] bg-[#162436] text-[11px] font-semibold text-velt-text-secondary">
                  +{extraCount}
                </span>
              )}
            </div>
          ) : (
            <span className="font-mono text-[11px] text-[#6d849b]">
              Sala {String(index).padStart(2, '0')}
            </span>
          )}

          <div className="flex items-center gap-1">
            <Tooltip content={micOn ? TOOLTIPS.joinWithMicOn : TOOLTIPS.joinWithMicOff}>
              <button
                type="button"
                onClick={onToggleMic}
                aria-pressed={micOn}
                aria-label={micOn ? TOOLTIPS.joinWithMicOn : TOOLTIPS.joinWithMicOff}
                className={cn(
                  'flex h-7 w-7 items-center justify-center rounded-lg border transition-colors',
                  micOn
                    ? 'border-velt-accent/40 bg-velt-accent/10 text-velt-accent'
                    : 'border-[#1f3042] bg-[#0f1824] text-[#7e97b0] hover:border-velt-accent/40 hover:text-velt-text-primary',
                )}
              >
                {micOn ? <Mic className="h-3.5 w-3.5" aria-hidden="true" /> : <MicOff className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
            </Tooltip>
            <Tooltip content={camOn ? TOOLTIPS.joinWithCameraOn : TOOLTIPS.joinWithCameraOff}>
              <button
                type="button"
                onClick={onToggleCam}
                aria-pressed={camOn}
                aria-label={camOn ? TOOLTIPS.joinWithCameraOn : TOOLTIPS.joinWithCameraOff}
                className={cn(
                  'flex h-7 w-7 items-center justify-center rounded-lg border transition-colors',
                  camOn
                    ? 'border-velt-accent/40 bg-velt-accent/10 text-velt-accent'
                    : 'border-[#1f3042] bg-[#0f1824] text-[#7e97b0] hover:border-velt-accent/40 hover:text-velt-text-primary',
                )}
              >
                {camOn ? <Video className="h-3.5 w-3.5" aria-hidden="true" /> : <VideoOff className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
            </Tooltip>
          </div>
        </div>

        {/* Único CTA de entrada numa sala de voz (T14): tamanho médio, sempre em destaque. */}
        <button
          type="button"
          onClick={onEnter}
          aria-label={isLive ? `Voltar para ${channelName}` : `Entrar em ${channelName}`}
          className={cn(
            'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-bold transition duration-200 ease-out motion-reduce:transition-none',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velt-accent focus-visible:ring-offset-2 focus-visible:ring-offset-velt-bg-secondary',
            active
              ? 'bg-velt-accent text-[#041016] hover:brightness-110'
              : 'border border-velt-accent/60 bg-velt-accent/10 text-velt-accent hover:bg-velt-accent/20',
          )}
        >
          <Headphones className="h-4 w-4" aria-hidden="true" />
          <span>{isLive ? 'Voltar' : 'Entrar'}</span>
        </button>
      </div>
    </article>
  );
}
