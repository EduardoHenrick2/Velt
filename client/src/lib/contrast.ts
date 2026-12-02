// Contraste de cor segundo a WCAG 2.x (luminância relativa).
// Módulo folha, sem DOM: usado pelos testes para travar a paleta em níveis AA.

/** Converte `#RGB` ou `#RRGGBB` em [r, g, b] (0..255). */
export function parseHex(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Cor inválida: ${hex}`);
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Luminância relativa (0 = preto, 1 = branco). */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Razão de contraste entre duas cores opacas (1..21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** Mínimos da WCAG 2.x, nível AA. */
export const WCAG_AA = {
  text: 4.5, // texto normal
  largeText: 3, // ≥ 24 px, ou ≥ 18,66 px em negrito
  nonText: 3, // bordas de controles, ícones, anel de foco
} as const;
