import type { ComponentProps } from 'react';
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';

import { cn } from '../lib/utils';

export const uiCardVariants = cva(
  'min-w-0 rounded-[var(--ds-radius-lg)] border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] transition-colors duration-150',
  {
    variants: {
      padding: {
        none: 'p-0',
        sm: 'p-3',
        md: 'p-4',
        lg: 'p-6',
      },
      interactive: {
        true:
          'cursor-pointer hover:border-[var(--ds-primary)] hover:bg-[var(--ds-surface-hover)] ' +
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-primary)] ' +
          'active:scale-[0.99] motion-reduce:active:scale-100',
        false: '',
      },
    },
    defaultVariants: {
      padding: 'md',
      interactive: false,
    },
  },
);

export interface CardProps extends ComponentProps<'div'>, VariantProps<typeof uiCardVariants> {}

/**
 * Superfície de cartão do Design System (320px-safe com `min-w-0`).
 */
export function Card({ className, padding, interactive, ...props }: CardProps) {
  return <div className={cn(uiCardVariants({ padding, interactive }), className)} {...props} />;
}

export function CardHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('mb-3 flex flex-col gap-1', className)} {...props} />;
}

export function CardTitle({ className, ...props }: ComponentProps<'h3'>) {
  return <h3 className={cn('text-lg font-semibold leading-tight text-[var(--ds-text)]', className)} {...props} />;
}

export function CardDescription({ className, ...props }: ComponentProps<'p'>) {
  return <p className={cn('text-sm text-[var(--ds-text-muted)]', className)} {...props} />;
}

export function CardContent({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('min-w-0', className)} {...props} />;
}

export function CardFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('mt-4 flex flex-wrap items-center gap-2', className)} {...props} />;
}
