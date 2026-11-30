import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        velt: {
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
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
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
