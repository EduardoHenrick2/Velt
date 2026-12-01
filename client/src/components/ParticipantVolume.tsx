// client/src/components/ParticipantVolume.tsx
import { memo, useId } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { RotateCcw, Volume1, Volume2, VolumeX } from 'lucide-react';

import { cn } from '../lib/utils';
import { MAX_VOLUME, VOLUME_STEP, formatPercent, isDefaultPref } from '../services/peerVolume';
import { usePeerAudioPref, useVolumeStore } from '../store/useVolumeStore';
import { Button } from './ui/Button';

export interface ParticipantVolumeProps {
  nickname: string;
  className?: string;
}

/**
 * Volume que você ouve de um participante remoto (0–200%), com silenciar e
 * restaurar 100%. Fica na barra de identificação do tile; o painel abre num
 * popover (teclado: setas/PageUp/PageDown/Home/End no slider, Esc fecha).
 *
 * @example
 * <ParticipantVolume nickname="Ana" />
 */
export const ParticipantVolume = memo(function ParticipantVolume({ nickname, className }: ParticipantVolumeProps) {
  const pref = usePeerAudioPref(nickname);
  const setVolume = useVolumeStore((state) => state.setVolume);
  const toggleMuted = useVolumeStore((state) => state.toggleMuted);
  const reset = useVolumeStore((state) => state.reset);
  const titleId = useId();

  const silenced = pref.muted || pref.volume === 0;
  const changed = !isDefaultPref(pref);
  const percent = formatPercent(pref.volume);
  const Icon = silenced ? VolumeX : pref.volume < 0.5 ? Volume1 : Volume2;
  const status = silenced ? 'silenciado' : percent;

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`Volume de ${nickname}: ${status}. Ajustar`}
          className={cn(
            'inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-md px-1 text-velt-text-secondary sm:h-7 sm:min-w-7',
            'transition-colors duration-150 hover:bg-velt-accent-glow hover:text-velt-accent',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velt-accent',
            changed && 'text-velt-accent',
            silenced && 'text-velt-error hover:text-velt-error',
            className,
          )}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
          {changed && !silenced && <span className="font-mono text-[11px] tabular-nums">{percent}</span>}
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-labelledby={titleId}
          className="z-50 w-60 rounded-lg border border-velt-border bg-velt-bg-secondary p-3 text-velt-text-primary shadow-lg animate-scale-in"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span id={titleId} className="truncate text-sm font-medium">
              Volume de {nickname}
            </span>
            <span className={cn('velt-tech-text text-xs', silenced && 'text-velt-error')}>
              {silenced ? 'Mudo' : percent}
            </span>
          </div>

          <input
            type="range"
            min={0}
            max={MAX_VOLUME * 100}
            step={VOLUME_STEP * 100}
            value={Math.round(pref.volume * 100)}
            onChange={(event) => setVolume(nickname, Number(event.target.value) / 100)}
            aria-label={`Volume de ${nickname}`}
            aria-valuetext={pref.muted ? `${percent}, silenciado` : percent}
            className="h-6 w-full cursor-pointer accent-velt-accent"
          />
          <div className="flex justify-between font-mono text-[10px] text-velt-text-muted" aria-hidden="true">
            <span>0%</span>
            <span>100%</span>
            <span>200%</span>
          </div>

          <div className="mt-3 flex gap-2">
            <Button
              size="sm"
              variant={pref.muted ? 'off' : 'secondary'}
              aria-pressed={pref.muted}
              onClick={() => toggleMuted(nickname)}
              className="flex-1"
            >
              <VolumeX className="h-4 w-4" aria-hidden="true" />
              {pref.muted ? 'Silenciado' : 'Silenciar'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!changed}
              onClick={() => reset(nickname)}
              aria-label="Restaurar volume padrão (100%)"
              title="Restaurar 100%"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              100%
            </Button>
          </div>

          <p className="mt-2 text-[11px] leading-snug text-velt-text-muted">
            Só para você: não muda o que os outros ouvem.
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
});
