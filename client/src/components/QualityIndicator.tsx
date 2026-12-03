// client/src/components/QualityIndicator.tsx
import { memo, useEffect, useRef, useState } from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cn, formatBitrate, formatLatency } from '../lib/utils';
import { LABELS } from '../copy/labels';
import type { ConnectionQuality, WebRTCStats } from '../hooks/useWebRTCStats';

export interface QualityIndicatorProps {
  stats: WebRTCStats;
  /** Mostra bitrate e latência em um tooltip. */
  showDetails?: boolean;
  /**
   * 'default': ponto colorido + rótulo (usado em tiles compactos).
   * 'telemetry': pílula P2P do cabeçalho da sala com barras de sinal + ms • P2P.
   */
  variant?: 'default' | 'telemetry';
  /** Rótulo customizado ao lado da latência no modo telemetry (padrão: 'P2P'). */
  networkLabel?: string;
  className?: string;
}

// TODO(copy): rótulo "Medindo…" (qualidade ainda sem dados) e "variação" (jitter) no tooltip.
const QUALITY: Record<ConnectionQuality, { label: string; dot: string; text: string; bars: number }> = {
  unknown: { label: 'Medindo…', dot: 'bg-[#5c7288]', text: 'text-[#8ba1b8]', bars: 0 },
  excellent: { label: 'Excelente', dot: 'bg-velt-success', text: 'text-[#4ade80]', bars: 4 },
  good: { label: 'Boa', dot: 'bg-[#06d6f0]', text: 'text-[#06d6f0]', bars: 3 },
  medium: { label: 'Média', dot: 'bg-velt-warning', text: 'text-[#facc15]', bars: 2 },
  poor: { label: 'Ruim', dot: 'bg-velt-error', text: 'text-[#f87171]', bars: 1 },
};

function SignalBars({ activeBars, colorClass }: { activeBars: number; colorClass: string }) {
  const heights = ['h-1.5', 'h-2', 'h-2.5', 'h-3'];
  return (
    <span className="inline-flex items-end gap-[2px]" aria-hidden="true">
      {heights.map((h, i) => (
        <span
          key={h}
          className={cn(
            'w-[3px] rounded-sm transition-colors',
            h,
            i < activeBars ? cn('bg-current', colorClass) : 'bg-white/20',
          )}
        />
      ))}
    </span>
  );
}

/**
 * Indicador de qualidade de conexão (ponto colorido + rótulo ou telemetria P2P).
 *
 * @example
 * <QualityIndicator stats={stats} showDetails />
 * <QualityIndicator stats={stats} variant="telemetry" showDetails />
 */
export const QualityIndicator = memo(function QualityIndicator({
  stats,
  showDetails = false,
  variant = 'default',
  networkLabel = LABELS.directShort,
  className,
}: QualityIndicatorProps) {
  const hasLatency = stats.latency > 0;
  // Classificação feita com dados reais (perda, RTT, jitter) em services/rtcQuality.ts.
  const effectiveQuality: ConnectionQuality = stats.quality;

  const { label, dot, text, bars } = QUALITY[effectiveQuality];
  const [pulse, setPulse] = useState(false);
  const last = useRef(effectiveQuality);

  useEffect(() => {
    if (last.current === effectiveQuality) return;
    last.current = effectiveQuality;
    setPulse(true);
    const id = window.setTimeout(() => setPulse(false), 1000);
    return () => window.clearTimeout(id);
  }, [effectiveQuality]);

  const indicator =
    variant === 'telemetry' ? (
      <div
        role="status"
        aria-label={`Qualidade de conexão ${networkLabel}: ${label}${hasLatency ? `, ${formatLatency(stats.latency)}` : ''}`}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-lg border border-[#19303b] bg-[#0e1c24] px-2.5 py-1 font-mono text-xs tabular-nums',
          text,
          pulse && 'animate-pulse',
          className,
        )}
      >
        <SignalBars activeBars={bars} colorClass={text} />
        <span>
          {hasLatency ? `${Math.round(stats.latency)}ms • ${networkLabel}` : networkLabel}
        </span>
      </div>
    ) : (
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
          <TooltipPrimitive.Content
            side="bottom"
            sideOffset={6}
            className="z-50 rounded-lg border border-[#1a2b3c] bg-[#0a111a] px-2.5 py-1.5 font-mono text-xs text-[#e6f1f8] shadow-xl"
          >
            <span className="tabular-nums text-[#06d6f0]">
              {stats.bitrate > 0 ? `${formatBitrate(stats.bitrate)} · ` : ''}
              {hasLatency ? formatLatency(stats.latency) : QUALITY.unknown.label}
              {stats.fps > 0 ? ` · ${Math.round(stats.fps)} fps` : ''}
              {stats.packetLoss > 0 ? ` · ${stats.packetLoss.toFixed(1)}% perda` : ''}
              {stats.jitter > 0 ? ` · variação ${Math.round(stats.jitter)} ms` : ''}
            </span>
            <TooltipPrimitive.Arrow className="fill-[#0a111a]" />
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
});
