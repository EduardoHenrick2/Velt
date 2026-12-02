// client/src/components/chat/ChatPanel.tsx
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { MessageSquare, X } from 'lucide-react';

import type { RoomChatApi } from '../../hooks/useRoomChat';
import { cn } from '../../lib/utils';
import { Button } from '../ui/Button';
import { ChatComposer } from './ChatComposer';
import { ChatMessageList } from './ChatMessageList';

export interface ChatPanelProps {
  id: string;
  chat: RoomChatApi;
  open: boolean;
  onClose: () => void;
}

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState === 'visible');
  useEffect(() => {
    const update = (): void => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return visible;
}

/**
 * Painel de chat da sala.
 *
 * Desktop (lg+): coluna à direita da grade de vídeo. Celular: ocupa a tela
 * (por cima da barra de controles), com botão de fechar. Fica montado mesmo
 * fechado, para guardar o rascunho e a posição de leitura.
 */
export function ChatPanel({ id, chat, open, onClose }: ChatPanelProps) {
  const [atBottom, setAtBottom] = useState(true);
  const pageVisible = usePageVisible();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const { setViewing } = chat;

  // "Lida" = painel aberto, rolado até o fim e janela visível.
  const viewing = open && atBottom && pageVisible;
  useEffect(() => {
    setViewing(viewing);
  }, [viewing, setViewing]);
  useEffect(() => () => setViewing(false), [setViewing]);

  // Ao abrir: foco no campo, só com mouse/teclado (no celular abriria o teclado virtual sem pedir).
  useEffect(() => {
    if (!open) return;
    if (window.matchMedia?.('(pointer: fine)').matches) inputRef.current?.focus();
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <aside
      id={id}
      aria-label="Chat da sala"
      hidden={!open}
      onKeyDown={onKeyDown}
      className={cn(
        'flex flex-col bg-velt-bg-primary',
        // Celular: tela cheia acima do dock (z-40).
        'fixed inset-0 z-50 h-dvh',
        // Desktop: gaveta de vidro com canto cortado (Tela 5 · v4).
        'lg:velt-glass lg:velt-cut lg:velt-cut-lg lg:velt-cut-outline lg:static lg:z-auto lg:my-3 lg:mr-3 lg:h-auto lg:w-80 lg:shrink-0 lg:[--velt-cut-edge:rgba(255,255,255,0.12)] xl:w-96',
        !open && 'hidden',
      )}
    >
      <header className="flex h-13 shrink-0 items-center justify-between border-b border-velt-border px-4 py-3">
        <h2 className="flex items-center gap-2 font-display text-base font-bold text-velt-text-primary">
          <MessageSquare className="h-4 w-4 text-velt-accent" aria-hidden="true" />
          Chat da sala
          {!chat.connected && !chat.closed && (
            <span className="velt-badge bg-velt-warning/10 font-sans text-xs font-normal text-velt-warning">Conectando…</span>
          )}
        </h2>
        <Button variant="outline" size="sm" shape="cut" onClick={onClose} aria-label="Fechar chat" className="h-8 w-8 px-0">
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </header>

      <ChatMessageList
        entries={chat.entries}
        unread={chat.unread}
        active={open}
        onAtBottomChange={setAtBottom}
        onRetry={chat.retry}
        onDiscard={chat.discard}
      />

      <ChatComposer ref={inputRef} onSend={chat.send} connected={chat.connected} closed={chat.closed} />
    </aside>
  );
}
