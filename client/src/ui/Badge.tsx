import type { ComponentProps } from 'react';
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';

import { cn } from '../lib/utils';

/**
 * Variantes de Badge semântico do Design System (WCAG AA >= 4.5:1).
 * "MUTADO" (variant="danger") usa o mesmo token `--ds-danger` do botão "Sair".
 */
export const uiBadgeVariants = cva(
  'inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-[var(--ds-radius-sm)] border px-2 py-0.5 text-xs font-semibold tracking-wide',
  {
    variants: {
      variant: {
        neutral: 'border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)]',
        primary: 'border-[var(--ds-primary)]/40 bg-[var(--ds-primary-soft)] text-[var(--ds-primary)]',
        success: 'border-[var(--ds-success)]/40 bg-[var(--ds-success-soft)] text-[var(--ds-success)]',
        warning: 'border-[var(--ds-warning)]/40 bg-[var(--ds-warning-soft)] text-[var(--ds-warning)]',
        danger: 'border-[var(--ds-danger)]/40 bg-[var(--ds-danger-soft)] text-[var(--ds-danger-hover)]',
        info: 'border-[var(--ds-info)]/40 bg-[var(--ds-info-soft)] text-[var(--ds-info)]',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  },
);

export interface BadgeProps extends ComponentProps<'span'>, VariantProps<typeof uiBadgeVariants> {}

/**
 * Rótulo de estado ou categoria do Design System.
 *
 * @example
 * <Badge variant="danger">MUTADO</Badge>
 * <Badge variant="success">Conectado</Badge>
 */
export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(uiBadgeVariants({ variant }), className)} {...props} />;
}
