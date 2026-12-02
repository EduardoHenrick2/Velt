// client/src/components/ui/Dialog.tsx
import type { ComponentProps } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { cn } from '../../lib/utils';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

/**
 * Conteúdo do modal v4: painel de vidro com canto cortado, overlay escuro, foco preso, Esc fecha.
 */
export function DialogContent({ className, children, ...props }: ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-velt-bg-primary/80 p-4 backdrop-blur-sm animate-fade-in">
        <DialogPrimitive.Content
          className={cn(
            'velt-glass velt-cut velt-cut-lg velt-cut-outline relative w-full max-w-lg p-6 shadow-lg animate-scale-in focus:outline-none [--velt-cut-edge:var(--velt-text-muted)]',
            className,
          )}
          {...props}
        >
          {children}
          <DialogPrimitive.Close
            className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-md text-velt-text-secondary transition-colors duration-150 hover:bg-white/5 hover:text-velt-accent"
            aria-label="Fechar"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Overlay>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('mb-4 flex flex-col gap-1 pr-8', className)} {...props} />;
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn('font-display text-velt-card text-velt-text-primary', className)}
      {...props}
    />
  );
}

export function DialogDescription({ className, ...props }: ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={cn('text-velt-support text-velt-text-secondary', className)} {...props} />;
}
