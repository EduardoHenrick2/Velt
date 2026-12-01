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

/**
 * Tooltip acessível (abre em hover e em foco de teclado).
 * Requer um TooltipProvider acima na árvore.
 *
 * @example
 * <Tooltip content="Sair da sala"><Button aria-label="Sair">...</Button></Tooltip>
 */
export function Tooltip({ content, children, side = 'top' }: TooltipProps) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={8}
          className={cn(
            'z-50 rounded-md border border-velt-border bg-velt-bg-secondary px-2 py-1 text-xs text-velt-text-primary shadow-lg',
            'animate-scale-in',
          )}
        >
          {content}
          <TooltipPrimitive.Arrow className="fill-velt-bg-secondary" />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
