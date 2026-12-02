// client/src/components/ui/Chip.tsx
import type { ComponentProps } from 'react';
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';

import { cn } from '../../lib/utils';

/**
 * v4: pílula = INFORMAÇÃO e estado (nunca ação; ação é Button shape="cut").
 * O estado sempre vem escrito no texto ("AO VIVO", "voz ok", "Vazia"): a cor
 * só reforça, nunca é o único sinal.
 */
export const chipVariants = cva(
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border bg-velt-bg-secondary',
  {
    variants: {
      variant: {
        neutral: 'border-velt-border text-velt-text-primary',
        accent: 'border-velt-border text-velt-accent',
        ok: 'border-velt-border text-velt-success',
        warning: 'border-velt-border text-velt-warning',
        error: 'border-velt-border text-velt-error',
        /** Laranja reservado ao "ao vivo"; ganha o ponto à esquerda. */
        live: 'border-velt-live bg-velt-live-soft text-velt-live',
      },
      size: {
        /** Etiqueta dentro de cartões e listas (Mono 600 · 12). */
        sm: 'px-2.5 py-0.5 font-mono text-xs font-semibold',
        /** Pílula de HUD (36 px, Atkinson 600 · 13). */
        md: 'min-h-control-sm px-3.5 text-velt-support font-semibold',
      },
    },
    defaultVariants: { variant: 'neutral', size: 'sm' },
  },
);

export interface ChipProps extends ComponentProps<'span'>, VariantProps<typeof chipVariants> {}

/**
 * @example
 * <Chip variant="live">AO VIVO</Chip>
 * <Chip variant="ok">voz ok</Chip>
 * <Chip variant="warning" size="md">48 ms · Instável</Chip>
 */
export function Chip({ className, variant, size, children, ...props }: ChipProps) {
  return (
    <span className={cn(chipVariants({ variant, size }), className)} {...props}>
      {variant === 'live' && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-velt-live" />}
      {children}
    </span>
  );
}
