import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

import { veltTwMergeConfig } from '../styles/tokens';

// Conhece a escala tipográfica e as alturas velt. Sem isso, `text-velt-card`
// seria lido como cor e apagaria `text-velt-accent` (ver tests/designTokens.test.ts).
const twMerge = extendTailwindMerge(veltTwMergeConfig);

/**
 * Merge de classes Tailwind com resolução de conflitos.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Formata bitrate em kbps/Mbps para exibição técnica.
 */
export function formatBitrate(bps: number): string {
  if (bps >= 1_000_000) {
    return `${(bps / 1_000_000).toFixed(1)} Mbps`;
  }
  return `${Math.round(bps / 1000)} kbps`;
}

/**
 * Formata latência em ms para exibição técnica.
 */
export function formatLatency(ms: number): string {
  return `${Math.round(ms)} ms`;
}

/**
 * Retorna a cor do indicador de qualidade baseado no bitrate.
 */
export function getQualityColor(bps: number): string {
  if (bps >= 6_000_000) return '#10B981';
  if (bps >= 3_000_000) return '#00E5FF';
  if (bps >= 1_000_000) return '#F59E0B';
  return '#FF3860';
}

/**
 * Gera um ID único para participantes.
 */
export function generateParticipantId(): string {
  return `user_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
}

/**
 * Detecta se está rodando no Tauri v2.
 * `__TAURI_INTERNALS__` sempre existe no WebView do Tauri; `__TAURI__` só com
 * `app.withGlobalTauri`, que o Velt não usa.
 */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);
}
