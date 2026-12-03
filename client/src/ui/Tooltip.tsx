import type { ComponentProps, ReactNode } from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';

import { cn } from '../lib/utils';

export const TooltipProvider = TooltipPrimitive.Provider;

export interface TooltipProps {
  /** Conteúdo exibido no balão. */
  content: ReactNode;
  /** Elemento gatilho (precisa aceitar ref e eventos de foco/hover). */
  children: ReactNode;
  side?: ComponentProps<typeof TooltipPrimitive.Content>['side'];
  delayDuration?: number;
}

export const UI_TOOLTIP_DELAY_MS = 250;

/**
 * Tooltip acessível do Design System (abre em hover e foco de teclado; fecha com Esc).
 */
export function Tooltip({ content, children, side = 'top', delayDuration = UI_TOOLTIP_DELAY_MS }: TooltipProps) {
  return (
    <TooltipPrimitive.Provider delayDuration={delayDuration}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={side}
            sideOffset={8}
            collisionPadding={8}
            className={cn(
              'z-[70] max-w-[min(20rem,calc(100vw-16px))] rounded-[var(--ds-radius-md)] border border-[var(--ds-border)]',
              'bg-[var(--ds-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ds-text)] shadow-lg',
              'animate-scale-in motion-reduce:animate-none',
            )}
          >
            {content}
            <TooltipPrimitive.Arrow className="fill-[var(--ds-surface)]" />
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
