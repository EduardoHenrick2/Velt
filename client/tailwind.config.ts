import type { Config } from 'tailwindcss';

// Tokens v4. Valores espelhados de src/styles/tokens.ts; tests/designTokens.test.ts
// falha se os dois divergirem. (Não dá para importar tokens.ts daqui: o arquivo
// ficaria em dois projetos TS e quebraria `tsc -b` ou `tsc --noEmit`.)
const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        velt: {
          'bg-primary': '#070B10',
          'bg-sidebar': '#090E15',
          'bg-topbar': '#0A1017',
          'bg-secondary': '#0C131D',
          accent: '#06D6F0',
          'accent-hover': '#33E4FA',
          'accent-active': '#05B5CC',
          'accent-glow': 'rgba(6, 214, 240, 0.15)',
          'text-primary': '#E6F1F8',
          'text-secondary': '#9DB2C7',
          'text-muted': '#6B7280',
          border: '#15212E',
          error: '#FF3860',
          success: '#22C55E',
          warning: '#F59E0B',
          live: '#F97316',
          'live-soft': 'rgba(249, 115, 22, 0.14)',
          glass: 'rgba(10, 16, 23, 0.84)',
        },
      },
      fontFamily: {
        sans: ['"Atkinson Hyperlegible Next"', '"Atkinson Hyperlegible"', 'system-ui', '"Segoe UI"', 'sans-serif'],
        display: ['"Chakra Petch"', '"Arial Narrow"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'Consolas', 'monospace'],
      },
      // Escala do guia: font-display text-velt-screen, text-velt-body, etc.
      fontSize: {
        'velt-screen': ['32px', { lineHeight: '36px', fontWeight: '700' }],
        'velt-card': ['22px', { lineHeight: '26px', fontWeight: '700' }],
        'velt-section': ['18px', { lineHeight: '22px', fontWeight: '700' }],
        'velt-body': ['14px', { lineHeight: '20px' }],
        'velt-support': ['13px', { lineHeight: '18px' }],
        'velt-label': ['12px', { lineHeight: '16px', fontWeight: '600', letterSpacing: '0.12em' }],
        'velt-data': ['13px', { lineHeight: '18px', fontWeight: '500' }],
      },
      // Alturas do guia: h-control, min-h-control-sm, w-dock, w-dock-caret…
      spacing: { control: '44px', 'control-sm': '36px', dock: '62px', 'dock-caret': '26px' },
      borderRadius: { sm: '4px', md: '6px', lg: '8px', xl: '12px' },
      boxShadow: {
        sm: '0 1px 2px rgba(0,0,0,0.3)',
        md: '0 4px 6px rgba(0,0,0,0.4)',
        lg: '0 10px 15px rgba(0,0,0,0.5)',
        glow: '0 0 15px rgba(0,229,255,0.3)',
        'glow-strong': '0 0 25px rgba(0,229,255,0.5)',
      },
      transitionDuration: { fast: '150ms', base: '200ms', slow: '300ms', slower: '500ms' },
      animation: {
        'pulse-ciano': 'pulse-ciano 2s cubic-bezier(0.4,0,0.6,1) infinite',
        'fade-in': 'fade-in 0.3s ease-out',
        'scale-in': 'scale-in 0.2s ease-out',
        'slide-in-right': 'slide-in-right 0.3s ease-out',
      },
      keyframes: {
        'pulse-ciano': {
          '0%, 100%': { boxShadow: '0 0 15px rgba(0,229,255,0.3)' },
          '50%': { boxShadow: '0 0 25px rgba(0,229,255,0.6)' },
        },
        'fade-in': {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'scale-in': {
          '0%': { opacity: '0', transform: 'scale(0.95)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
        'slide-in-right': {
          '0%': { opacity: '0', transform: 'translateX(20px)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
      },
    },
  },
  plugins: [],
};

export default config;
