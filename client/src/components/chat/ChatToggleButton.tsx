// client/src/components/chat/ChatToggleButton.tsx
import type { Ref } from 'react';
import { MessageSquare } from 'lucide-react';

import { cn } from '../../lib/utils';
import { Button } from '../../ui';

export interface ChatToggleButtonProps {
  open: boolean;
  unread: number;
  onToggle: () => void;
  /** id do painel controlado (aria-controls). */
  panelId: string;
  ref?: Ref<HTMLButtonElement>;
}

/** Abre/fecha o chat. Mostra quantas mensagens chegaram sem serem vistas. */
export function ChatToggleButton({ open, unread, onToggle, panelId, ref }: ChatToggleButtonProps) {
  const label = open
    ? 'Fechar chat'
    : unread > 0
      ? `Abrir chat, ${unread} ${unread === 1 ? 'mensagem não lida' : 'mensagens não lidas'}`
      : 'Abrir chat';
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="sm"
      onClick={onToggle}
      aria-label={label}
      aria-expanded={open}
      aria-controls={panelId}
      className={cn('relative', open && 'bg-[var(--ds-primary-soft)] text-[var(--ds-primary)]')}
    >
      <MessageSquare className="h-4 w-4" aria-hidden="true" />
      <span className="hidden sm:inline">Chat</span>
      {unread > 0 && !open && (
        <span
          aria-hidden="true"
          data-testid="chat-unread"
          className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--ds-primary)] px-1 font-mono text-[10px] font-semibold tabular-nums text-[var(--ds-bg)]"
        >
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </Button>
  );
}
