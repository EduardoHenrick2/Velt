// Tokens de design do Velt (identidade v4).
// Usado pelo cn() (tailwind-merge), pelos componentes e pelos testes.
// tailwind.config.ts repete os valores; tests/designTokens.test.ts falha se divergirem.
// Módulo folha: sem imports, para rodar direto no `node --test`.
// Referência: wireframes-velt-v4.html, seção "Guia de formato".

/** Paleta oficial. Nomes `velt-*` preservados; só acrescentados os que faltavam. */
export const veltColors = {
  'bg-primary': '#0B0E14',
  'bg-secondary': '#131822',
  accent: '#00E5FF',
  'accent-hover': '#33EBFF',
  'accent-active': '#00B8CC',
  'accent-glow': 'rgba(0, 229, 255, 0.15)',
  'text-primary': '#F3F4F6',
  'text-secondary': '#9CA3AF',
  'text-muted': '#6B7280',
  border: '#1F2937',
  error: '#FF3860',
  success: '#10B981',
  warning: '#F59E0B',
  // v4: laranja reservado ao estado "ao vivo" (sala com gente, AO VIVO).
  live: '#FF8A3D',
  'live-soft': 'rgba(255, 138, 61, 0.12)',
  // v4: fundo dos painéis de vidro (usar com backdrop-blur).
  glass: 'rgba(19, 24, 34, 0.80)',
} as const;

export type VeltColor = keyof typeof veltColors;

/** Pilhas de fonte. As três são hospedadas em /public/fonts (SIL OFL 1.1). */
export const veltFontFamily = {
  display: ['"Chakra Petch"', '"Arial Narrow"', 'system-ui', 'sans-serif'],
  sans: ['"Atkinson Hyperlegible Next"', '"Atkinson Hyperlegible"', 'system-ui', '"Segoe UI"', 'sans-serif'],
  mono: ['"JetBrains Mono"', 'ui-monospace', 'Consolas', 'monospace'],
};

type FontSizeToken = [string, { lineHeight: string; fontWeight?: string; letterSpacing?: string }];

/**
 * Escala tipográfica do guia (tamanho/entrelinha). A família vem da classe
 * (`font-display`, `font-sans`, `font-mono`), não do tamanho.
 *   título de tela   Chakra 700 · 32/36   → font-display text-velt-screen
 *   título de cartão Chakra 700 · 22/26   → font-display text-velt-card
 *   seção            Chakra 700 · 18/22   → font-display text-velt-section
 *   texto            Atkinson 400 · 14/20 → text-velt-body
 *   apoio            Atkinson 400 · 13/18 → text-velt-support text-velt-text-secondary
 *   rótulo           Mono 600 · 12, caixa alta → .velt-label
 *   dado             Mono 500 · 13        → font-mono text-velt-data
 */
export const veltFontSize: Record<string, FontSizeToken> = {
  'velt-screen': ['32px', { lineHeight: '36px', fontWeight: '700' }],
  'velt-card': ['22px', { lineHeight: '26px', fontWeight: '700' }],
  'velt-section': ['18px', { lineHeight: '22px', fontWeight: '700' }],
  'velt-body': ['14px', { lineHeight: '20px' }],
  'velt-support': ['13px', { lineHeight: '18px' }],
  'velt-label': ['12px', { lineHeight: '16px', fontWeight: '600', letterSpacing: '0.12em' }],
  'velt-data': ['13px', { lineHeight: '18px', fontWeight: '500' }],
};

/**
 * Alturas fixas do guia. O espaçamento comum (4, 8, 12, 16, 24, 32) já é a
 * escala padrão do Tailwind (1, 2, 3, 4, 6, 8), então não é redefinido.
 * Uso: h-control, min-h-control, w-dock, h-dock, w-dock-caret.
 */
export const veltSizes = {
  control: '44px', // botão e campo; também o alvo mínimo de clique (44×44)
  'control-sm': '36px', // botão pequeno e pílula
  dock: '62px', // botão do dock (62×62)
  'dock-caret': '26px', // setinha do dock (26×62)
} as const;

/** Tamanhos de avatar (px) e a fonte das iniciais em cada um. */
export const veltAvatarSizes = {
  24: { font: '9px' },
  28: { font: '10px' },
  32: { font: '11px' },
  64: { font: '20px' },
} as const;

export type VeltAvatarSize = keyof typeof veltAvatarSizes;

/** Fundos de avatar (a0..a4 do mockup); as iniciais são sempre text-primary. */
export const veltAvatarBackgrounds = ['#0f3b44', '#4a2a14', '#0c3a2c', '#42330c', '#1F2937'] as const;

/**
 * Extensão do tailwind-merge. Sem ela, `cn('text-velt-accent', 'text-velt-card')`
 * descarta a cor, porque o tailwind-merge acha que `text-velt-card` também é cor.
 */
export const veltTwMergeConfig = {
  extend: {
    classGroups: {
      'font-size': [{ text: Object.keys(veltFontSize) }],
    },
    theme: {
      spacing: Object.keys(veltSizes),
    },
  },
};
