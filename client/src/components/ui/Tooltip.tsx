// client/src/components/ui/Tooltip.tsx
import type { ComponentProps, ReactNode } from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';

import { cn } from '../../lib/utils';

export const TooltipProvider = TooltipPrimitive.Provider;

export interface TooltipProps {
  /** Texto (ou nó) exibido no balão. */
  content: ReactNode;
  /** Elemento que dispara o tooltip. Precisa aceitar ref e eventos (ex.: Button). */
  children: ReactNode;
  side?: ComponentProps<typeof TooltipPrimitive.Content>['side'];
}

/** Atraso padrão antes de abrir (ms). */
export const TOOLTIP_DELAY_MS = 300;

/**
 * Tooltip acessível (abre em hover e em foco de teclado; Esc fecha).
 * Traz o próprio Provider, então funciona em qualquer lugar da árvore; um
 * TooltipProvider acima continua valendo para agrupar (ex.: ControlsBar).
 * Para botões só com ícone, passe o MESMO texto em `aria-label` no botão.
 *
 * @example
 * <Tooltip content="Sair da sala"><Button aria-label="Sair da sala">...</Button></Tooltip>
 */
export function Tooltip({ content, children, side = 'top' }: TooltipProps) {
  return (
    <TooltipPrimitive.Provider delayDuration={TOOLTIP_DELAY_MS}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={side}
            sideOffset={8}
            collisionPadding={8}
            className={cn(
              'z-[70] max-w-xs rounded-md border border-velt-border bg-velt-bg-secondary px-2 py-1 text-xs text-velt-text-primary shadow-lg',
              'animate-scale-in motion-reduce:animate-none',
            )}
          >
            {content}
            <TooltipPrimitive.Arrow className="fill-velt-bg-secondary" />
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
