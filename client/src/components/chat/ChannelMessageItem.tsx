// client/src/components/chat/ChannelMessageItem.tsx
//
// Uma mensagem de canal de texto: avatar, nome, horário relativo e o texto em
// Markdown. `ChannelMessageItem` é a mensagem já salva; `PendingMessageItem` é a
// que esta aba está enviando (ou que falhou, com "Tentar de novo").
import { memo, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { LoaderCircle, RotateCw, Trash2 } from 'lucide-react';
import { useVeltRelativeNow } from '../../hooks/useVeltRelativeNow';
import { formatFullTime, formatRelativeTime } from '../../services/channelChat';
import type { PendingMessage } from '../../services/channelChat';
import type { ChannelMessage, ChannelMessageAuthor } from '../../types/channelChat';
import { cn } from '../../lib/utils';
import { Button } from '../ui/Button';
import { ChatMarkdown } from './ChatMarkdown';

/**
 * Cada mensagem fora da janela não é pintada nem medida pelo navegador
 * (content-visibility), e o tamanho é "lembrado" depois da primeira pintura.
 * É o que mantém uma conversa de milhares de mensagens fluida sem uma lista
 * virtualizada, que não combina com alturas variáveis e scroll para cima.
 */
const ROW_STYLE: CSSProperties = { contentVisibility: 'auto', containIntrinsicSize: 'auto 56px' };

function initialsOf(name: string): string {
  return name.slice(0, 2).toUpperCase();
}

/** Foto da conta ou, sem foto (ou se ela não carregar), as iniciais. */
export function ChatAvatar({ author }: { author: Pick<ChannelMessageAuthor, 'username' | 'avatarUrl'> }) {
  const [broken, setBroken] = useState(false);
  const url = author.avatarUrl;
  if (url && !broken && /^https?:\/\//i.test(url)) {
    return (
      <img
        src={url}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="h-9 w-9 shrink-0 rounded-full border border-velt-border object-cover"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-velt-border bg-velt-bg-secondary text-xs font-semibold text-velt-text-secondary"
    >
      {initialsOf(author.username)}
    </span>
  );
}

/** Horário que se atualiza sozinho ("há 2 minutos"); o título mostra a data completa. */
function RelativeTime({ at }: { at: string | number }) {
  const now = useVeltRelativeNow();
  const iso = typeof at === 'number' ? new Date(at).toISOString() : at;
  return (
    <time dateTime={iso} title={formatFullTime(iso)} className="font-mono text-xs text-velt-text-muted">
      {formatRelativeTime(at, now)}
    </time>
  );
}

interface RowProps {
  author: Pick<ChannelMessageAuthor, 'username' | 'avatarUrl'>;
  at: string | number;
  content: string;
  className?: string;
  children?: ReactNode;
}

function Row({ author, at, content, className, children }: RowProps) {
  return (
    <li
      style={ROW_STYLE}
      className={cn('flex gap-3 px-4 py-2 transition-colors duration-150 hover:bg-velt-bg-secondary/40', className)}
    >
      <ChatAvatar author={author} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-sm font-semibold text-velt-text-primary">{author.username}</span>
          <RelativeTime at={at} />
        </div>
        <ChatMarkdown content={content} />
        {children}
      </div>
    </li>
  );
}

export const ChannelMessageItem = memo(function ChannelMessageItem({ message }: { message: ChannelMessage }) {
  return <Row author={message.author} at={message.createdAt} content={message.content} />;
});

export interface PendingMessageItemProps {
  pending: PendingMessage;
  /** A conta logada: é quem está enviando. */
  author: Pick<ChannelMessageAuthor, 'username' | 'avatarUrl'>;
  onRetry: (localId: string) => void;
  onDiscard: (localId: string) => void;
}

export function PendingMessageItem({ pending, author, onRetry, onDiscard }: PendingMessageItemProps) {
  const failed = pending.status === 'failed';
  return (
    <Row
      author={author}
      at={pending.createdAt}
      content={pending.content}
      className={failed ? 'bg-velt-error/5' : 'opacity-60'}
    >
      {failed ? (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="velt-badge-error font-mono text-[10px]">NÃO ENVIADA</span>
          <Button size="sm" variant="secondary" onClick={() => onRetry(pending.localId)}>
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Tentar de novo
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onDiscard(pending.localId)}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Descartar
          </Button>
        </div>
      ) : (
        <span className="mt-1 flex items-center gap-1.5 text-xs text-velt-text-muted" role="status">
          <LoaderCircle className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          Enviando...
        </span>
      )}
    </Row>
  );
}
