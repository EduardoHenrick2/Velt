// Design System Tokens (Fase 1) — Velt
// Re-exporta os tokens v4 de ./styles/tokens para manter 100% de compatibilidade.
export * from './styles/tokens';

/**
 * Paleta oficial do Design System (WCAG AA >= 4.5:1 sobre slate-900 e slate-800).
 * - 1 cor primária: cyan-500 (#06B6D4)
 * - Neutros: slate-900 (#0F172A) bg, slate-100 (#F1F5F9) text
 * - 4 semânticas: success, warning, danger, info
 */
export const dsColors = {
  primary: '#06B6D4', // cyan-500
  primaryHover: '#22D3EE', // cyan-400
  primaryActive: '#0891B2', // cyan-600
  primarySoft: 'rgba(6, 182, 212, 0.14)',

  bg: '#0F172A', // slate-900
  surface: '#1E293B', // slate-800
  surfaceHover: '#273549',
  border: '#334155', // slate-700

  text: '#F1F5F9', // slate-100
  textMuted: '#94A3B8', // slate-400

  success: '#22C55E', // green-500
  successSoft: 'rgba(34, 197, 94, 0.14)',

  warning: '#F59E0B', // amber-500
  warningSoft: 'rgba(245, 158, 11, 0.14)',

  /** Token único para estados destrutivos e de alerta crítico ("Sair", "MUTADO"). */
  danger: '#F87171', // red-400 (contraste >= 4.5:1 tanto como texto em slate-900/800 quanto fundo com texto slate-900)
  dangerHover: '#FCA5A5', // red-300
  dangerActive: '#EF4444', // red-500
  dangerSoft: 'rgba(248, 113, 113, 0.14)',

  info: '#38BDF8', // sky-400
  infoSoft: 'rgba(56, 189, 248, 0.14)',
} as const;

export type DsColor = keyof typeof dsColors;

/** Escala tipográfica do Design System (xs a 2xl). */
export const dsTypography = {
  xs: { fontSize: '0.75rem', lineHeight: '1rem' }, // 12px / 16px
  sm: { fontSize: '0.875rem', lineHeight: '1.25rem' }, // 14px / 20px
  base: { fontSize: '1rem', lineHeight: '1.5rem' }, // 16px / 24px
  lg: { fontSize: '1.125rem', lineHeight: '1.75rem' }, // 18px / 28px
  xl: { fontSize: '1.25rem', lineHeight: '1.75rem' }, // 20px / 28px
  '2xl': { fontSize: '1.5rem', lineHeight: '2rem' }, // 24px / 32px
} as const;

export type DsTypographyScale = keyof typeof dsTypography;

/** Escala de espaçamento (2 a 24). */
export const dsSpacing = {
  2: '2px',
  4: '4px',
  6: '6px',
  8: '8px',
  12: '12px',
  16: '16px',
  20: '20px',
  24: '24px',
} as const;

export type DsSpacingKey = keyof typeof dsSpacing;

/** Raios de borda padronizados. */
export const dsRadii = {
  sm: '4px',
  md: '8px',
  lg: '12px',
} as const;

export type DsRadiusKey = keyof typeof dsRadii;

/** Breakpoints mínimos suportados (mobile-first a partir de 320px). */
export const dsBreakpoints = {
  minWidth: '320px',
  sm: '640px',
  md: '768px',
  lg: '1024px',
} as const;

/** Objeto agregado de tokens para consumo programático. */
export const tokens = {
  colors: dsColors,
  typography: dsTypography,
  spacing: dsSpacing,
  radii: dsRadii,
  breakpoints: dsBreakpoints,
} as const;
