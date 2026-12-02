// client/src/components/ui/VeltLogo.tsx
//
// ⚠ LOGO PROVISÓRIA. Vetor redesenhado a partir de um PNG de 37×31 px, com
// proporções aproximadas (velt-estrategia-v4.md, seção 1). Não usar em favicon,
// ícone do app, PWA nem em material externo até chegar o arquivo original
// (SVG, ou PNG ≥ 512 px). Quando chegar, troque só os paths abaixo.
//
// Fonte dos desenhos: SVG inline de wireframes-velt-v4.html (o mesmo vetor
// entregue como velt-logo.svg e velt-logo-glifo.svg).
//
// Regras de uso (guia v4): área de proteção de metade da altura do V; só sobre
// fundos escuros; mínimo de 16 px; sem distorcer, girar ou aplicar sombra forte.

import type { SVGProps } from 'react';

/** Desenho do V, comum às duas variações. */
const V_PATH = 'M27 26L48 66L69 26';
const BRAND_BG = '#0B0E14';
const BRAND_ACCENT = '#00E5FF';

/** Menor tamanho permitido pelo guia. */
export const VELT_LOGO_MIN_SIZE = 16;

export interface VeltLogoProps extends Omit<SVGProps<SVGSVGElement>, 'width' | 'height' | 'viewBox' | 'children'> {
  /** `full`: quadrado escuro com o V. `glyph`: só o V, para fundos já escuros. */
  variant?: 'full' | 'glyph';
  /** Lado em px (o logo é quadrado). Abaixo de 16 px é arredondado para 16. */
  size?: number;
  /** Nome acessível. Ignorado quando `decorative`. */
  title?: string;
  /** Use quando o nome "Velt" já está escrito ao lado: o SVG some do leitor de tela. */
  decorative?: boolean;
}

/**
 * Logo do Velt (provisória). Ver o aviso no topo do arquivo.
 *
 * @example
 * <VeltLogo size={32} />
 * <VeltLogo variant="glyph" size={24} decorative />
 */
export function VeltLogo({
  variant = 'full',
  size = 32,
  title = 'Velt',
  decorative = false,
  ...props
}: VeltLogoProps) {
  const side = Math.max(VELT_LOGO_MIN_SIZE, size);
  const a11y = decorative
    ? ({ 'aria-hidden': true, focusable: 'false' } as const)
    : ({ role: 'img', 'aria-label': title } as const);

  return (
    <svg
      width={side}
      height={side}
      viewBox={variant === 'full' ? '0 0 96 96' : '12 14 72 72'}
      data-provisional-logo=""
      {...a11y}
      {...props}
    >
      {variant === 'full' && (
        <rect x="3" y="3" width="90" height="90" rx="24" fill={BRAND_BG} stroke="rgba(255,255,255,.10)" strokeWidth="2" />
      )}
      <path
        d={V_PATH}
        fill="none"
        stroke={BRAND_ACCENT}
        strokeWidth="13"
        strokeLinejoin="miter"
        strokeMiterlimit="6"
      />
    </svg>
  );
}
