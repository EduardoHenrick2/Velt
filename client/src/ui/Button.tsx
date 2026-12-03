import type { ComponentProps } from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';

import { cn } from '../lib/utils';

/**
 * Variantes do botão base do Design System (Fase 1).
 * Estados padronizados: hover, focus-visible, disabled, loading, active.
 * "Sair" (variant="danger") compartilha o mesmo token `--ds-danger` de "MUTADO" (Badge).
 */
export const uiButtonVariants = cva(
  'inline-flex max-w-full shrink-0 items-center justify-center gap-2 rounded-[var(--ds-radius-md)] font-semibold ' +
    'transition-all duration-150 select-none ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--ds-bg)] ' +
    'disabled:pointer-events-none disabled:opacity-50 ' +
    'active:scale-[0.98] motion-reduce:active:scale-100',
  {
    variants: {
      variant: {
        primary:
          'bg-[var(--ds-primary)] text-[var(--ds-bg)] ' +
          'hover:bg-[var(--ds-primary-hover)] active:bg-[var(--ds-primary-active)]',
        secondary:
          'border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] ' +
          'hover:border-[var(--ds-primary)] hover:bg-[var(--ds-surface-hover)] active:bg-[var(--ds-bg)]',
        ghost:
          'bg-transparent text-[var(--ds-text)] ' +
          'hover:bg-[var(--ds-primary-soft)] hover:text-[var(--ds-primary)] active:bg-[var(--ds-surface)]',
        danger:
          'bg-[var(--ds-danger)] text-[var(--ds-bg)] ' +
          'hover:bg-[var(--ds-danger-hover)] active:bg-[var(--ds-danger-active)]',
      },
      size: {
        sm: 'h-9 min-h-[36px] px-3 text-xs',
        md: 'h-11 min-h-[44px] px-4 text-sm',
        lg: 'h-12 min-h-[48px] px-6 text-base',
        icon: 'h-11 w-11 min-h-[44px] min-w-[44px] p-0 [&_svg]:h-5 [&_svg]:w-5',
      },
    },
    defaultVariants: {
      variant: 'secondary',
      size: 'md',
    },
  },
);

export interface ButtonProps extends ComponentProps<'button'>, VariantProps<typeof uiButtonVariants> {
  /** Exibe spinner e bloqueia interação durante operação assíncrona. */
  loading?: boolean;
  /** Renderiza o filho no lugar do <button> (Radix Slot). */
  asChild?: boolean;
}

/**
 * Botão base do Design System (client/src/ui).
 *
 * @example
 * <Button variant="primary">Entrar</Button>
 * <Button variant="danger" loading={isLeaving}>Sair</Button>
 */
export function Button({
  className,
  variant,
  size,
  loading = false,
  disabled,
  asChild = false,
  type,
  children,
  ...props
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);

  if (asChild && !loading) {
    return (
      <Slot
        className={cn(uiButtonVariants({ variant, size }), className)}
        aria-disabled={isDisabled || undefined}
        {...props}
      >
        {children}
      </Slot>
    );
  }

  return (
    <button
      type={type ?? 'button'}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      data-loading={loading ? 'true' : undefined}
      className={cn(uiButtonVariants({ variant, size }), loading && 'cursor-wait', className)}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}
