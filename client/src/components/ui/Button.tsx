// client/src/components/ui/Button.tsx
import type { ComponentProps } from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';

import { cn } from '../../lib/utils';

export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-medium transition-all duration-150 ' +
    'disabled:pointer-events-none disabled:opacity-50 active:scale-95 motion-reduce:active:scale-100',
  {
    variants: {
      variant: {
        primary:
          'bg-velt-accent text-velt-bg-primary shadow-glow hover:bg-velt-accent-hover hover:shadow-glow-strong active:bg-velt-accent-active',
        secondary:
          'border border-velt-border bg-velt-bg-secondary text-velt-text-primary hover:border-velt-accent hover:text-velt-accent',
        ghost: 'text-velt-text-secondary hover:bg-velt-accent-glow hover:text-velt-accent',
        danger: 'bg-velt-error text-white hover:brightness-110',
        /** Estado "desligado" de um toggle (mic/câmera). */
        off: 'border border-velt-error/40 bg-velt-error/15 text-velt-error hover:bg-velt-error/25',
      },
      size: {
        sm: 'h-8 px-3 text-sm',
        md: 'h-10 px-4 text-sm',
        icon: 'h-10 w-10 sm:h-12 sm:w-12 [&_svg]:h-5 [&_svg]:w-5',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

export interface ButtonProps extends ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  /** Renderiza o filho no lugar do <button> (Radix Slot). */
  asChild?: boolean;
}

/**
 * Botão base do Velt.
 *
 * @example
 * <Button variant="danger" size="icon" aria-label="Sair"><PhoneOff /></Button>
 */
export function Button({ className, variant, size, asChild = false, type, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      type={asChild ? undefined : (type ?? 'button')}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
