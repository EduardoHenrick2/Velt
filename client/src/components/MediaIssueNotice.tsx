// client/src/components/MediaIssueNotice.tsx
import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Info, TriangleAlert, X } from 'lucide-react';

import { cn } from '../lib/utils';
import type { MediaIssue } from '../services/mediaAccess';

export interface MediaIssueNoticeProps {
  /** Último aviso de dispositivo (null = nada a mostrar). */
  issue: MediaIssue | null;
  onDismiss: () => void;
  /** Some sozinho depois deste tempo. */
  autoHideMs?: number;
}

/**
 * Aviso flutuante na sala quando ligar a câmera/microfone falha (permissão
 * negada, dispositivo em uso) ou um dispositivo é desconectado no meio da chamada.
 * Fica no topo, sem cobrir a barra de controles.
 */
export function MediaIssueNotice({ issue, onDismiss, autoHideMs = 8000 }: MediaIssueNoticeProps) {
  useEffect(() => {
    if (!issue) return;
    const timer = window.setTimeout(onDismiss, autoHideMs);
    return () => window.clearTimeout(timer);
  }, [issue, onDismiss, autoHideMs]);

  const info = issue?.reason === 'fallback';

  return (
    <div className="pointer-events-none fixed inset-x-0 top-16 z-50 flex justify-center px-4">
      <AnimatePresence>
        {issue && (
          <motion.div
            key={issue.at}
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            role={info ? 'status' : 'alert'}
            className={cn(
              'pointer-events-auto flex w-full max-w-md items-start gap-2 rounded-md border bg-velt-bg-secondary/95 px-3 py-2 text-sm shadow-lg backdrop-blur',
              info ? 'border-velt-accent/30 text-velt-text-primary' : 'border-velt-error/30 text-velt-error',
            )}
          >
            {info ? (
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-velt-accent" aria-hidden="true" />
            ) : (
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span className="flex-1">{issue.message}</span>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Fechar aviso"
              className="-m-1 rounded p-1 text-velt-text-muted transition-colors hover:text-velt-text-primary"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
