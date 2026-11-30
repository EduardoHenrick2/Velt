// client/src/components/QualityIndicator.tsx
import { memo, useEffect, useRef, useState } from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cn, formatBitrate, formatLatency } from '../lib/utils';
import type { ConnectionQuality, WebRTCStats } from '../hooks/useWebRTCStats';

export interface QualityIndicatorProps {
  stats: WebRTCStats;
  /** Mostra bitrate e latência em um tooltip. */
  showDetails?: boolean;
  className?: string;
}

const QUALITY: Record<ConnectionQuality, { label: string; dot: string }> = {
  excellent: { label: 'Excelente', dot: 'bg-velt-success' },
  good: { label: 'Boa', dot: 'bg-velt-accent' },
  medium: { label: 'Média', dot: 'bg-velt-warning' },
  poor: { label: 'Ruim', dot: 'bg-velt-error' },
};

/**
 * Indicador de qualidade de conexão (ponto colorido + rótulo).
 *
 * @example
 * <QualityIndicator stats={stats} showDetails />
 */
export const QualityIndicator = memo(function QualityIndicator({
  stats,
  showDetails = false,
  className,
}: QualityIndicatorProps) {
  const { label, dot } = QUALITY[stats.quality];
  const [pulse, setPulse] = useState(false);
  const last = useRef(stats.quality);

  useEffect(() => {
    if (last.current === stats.quality) return;
    last.current = stats.quality;
    setPulse(true);
    const id = window.setTimeout(() => setPulse(false), 1000);
    return () => window.clearTimeout(id);
  }, [stats.quality]);

  const indicator = (
    <div
      role="status"
      aria-label={`Qualidade de conexão: ${label}`}
      className={cn('flex items-center gap-2', className)}
    >
      <span className={cn('h-2 w-2 rounded-full', dot, pulse && 'animate-pulse')} />
      <span className="velt-tech-text">{label}</span>
    </div>
  );

  if (!showDetails) return indicator;

  return (
    <TooltipPrimitive.Provider delayDuration={200}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{indicator}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content side="top" sideOffset={6} className="velt-tooltip !relative">
            <span className="velt-tech-text">
              {formatBitrate(stats.bitrate)} · {formatLatency(stats.latency)}
            </span>
            <TooltipPrimitive.Arrow className="fill-velt-bg-secondary" />
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
});
