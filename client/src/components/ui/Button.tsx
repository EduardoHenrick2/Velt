// client/src/components/ui/Button.tsx
import type { ComponentProps } from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';

import { cn } from '../../lib/utils';

// Cada variante define --velt-cut-edge com a cor da própria borda (ou do fundo,
// se não tem borda): é a cor da diagonal quando shape="cut" (ver .velt-cut em
// globals.css). Sem o corte, a variável não tem efeito.
export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 font-medium transition-all duration-150 ' +
    'disabled:pointer-events-none disabled:opacity-50 active:scale-95 motion-reduce:active:scale-100',
  {
    variants: {
      variant: {
        primary:
          'bg-velt-accent text-velt-bg-primary shadow-glow hover:bg-velt-accent-hover hover:shadow-glow-strong active:bg-velt-accent-active ' +
          '[--velt-cut-edge:var(--velt-accent)]',
        secondary:
          'border border-velt-border bg-velt-bg-secondary text-velt-text-primary hover:border-velt-accent hover:text-velt-accent ' +
          '[--velt-cut-edge:var(--velt-border)] hover:[--velt-cut-edge:var(--velt-accent)]',
        /** v4: botão padrão do guia. Borda #6B7280 (4,0:1), que passa os 3:1 de controle. */
        outline:
          'border border-velt-text-muted bg-transparent text-velt-text-primary hover:border-velt-accent hover:text-velt-accent ' +
          '[--velt-cut-edge:var(--velt-text-muted)] hover:[--velt-cut-edge:var(--velt-accent)]',
        ghost: 'text-velt-text-secondary hover:bg-velt-accent-glow hover:text-velt-accent [--velt-cut-edge:transparent]',
        danger: 'bg-velt-error text-white hover:brightness-110 [--velt-cut-edge:var(--velt-error)]',
        /** Estado "desligado" de um toggle (mic/câmera). */
        off:
          'border border-velt-error/40 bg-velt-error/15 text-velt-error hover:bg-velt-error/25 ' +
          '[--velt-cut-edge:rgb(255_56_96/0.4)]',
      },
      size: {
        sm: 'h-8 px-3 text-sm',
        md: 'h-10 px-4 text-sm',
        icon: 'h-10 w-10 sm:h-12 sm:w-12 [&_svg]:h-5 [&_svg]:w-5',
        /** v4: altura de botão do guia (44 px = alvo mínimo de clique). */
        control: 'h-control px-[18px] text-velt-body font-semibold',
        /** v4: botão pequeno e pílula (36 px). */
        'control-sm': 'h-control-sm px-3 text-velt-support font-semibold',
      },
      /**
       * v4: `cut` = canto cortado, a forma das AÇÕES. O foco vira anel interno e
       * o glow sai, porque o clip-path esconderia os dois. Campos de texto
       * continuam retos; informação usa pílula (Chip).
       */
      shape: {
        default: 'rounded-md',
        cut: 'velt-cut',
      },
    },
    compoundVariants: [
      { shape: 'cut', size: ['sm', 'control-sm'], className: 'velt-cut-sm' },
      { shape: 'cut', variant: 'primary', className: 'shadow-none hover:shadow-none font-bold' },
    ],
    defaultVariants: { variant: 'secondary', size: 'md', shape: 'default' },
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
 * // v4: ação com a forma de marca
 * <Button variant="primary" size="control" shape="cut">Entrar</Button>
 */
export function Button({ className, variant, size, shape, asChild = false, type, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      type={asChild ? undefined : (type ?? 'button')}
      className={cn(buttonVariants({ variant, size, shape }), className)}
      {...props}
    />
  );
}
