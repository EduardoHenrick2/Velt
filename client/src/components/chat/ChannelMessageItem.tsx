// client/src/components/chat/ChannelMessageItem.tsx
//
// Uma mensagem de canal de texto: avatar, nome, horário relativo e o texto em
// Markdown. `ChannelMessageItem` é a mensagem já salva; `PendingMessageItem` é a
// que esta aba está enviando (ou que falhou, com "Tentar de novo").
import { memo } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { LoaderCircle, RotateCw, Trash2 } from 'lucide-react';
import { useVeltRelativeNow } from '../../hooks/useVeltRelativeNow';
import { formatFullTime, formatRelativeTime } from '../../services/channelChat';
import type { PendingMessage } from '../../services/channelChat';
import type { ChannelMessage, ChannelMessageAuthor } from '../../types/channelChat';
import { cn } from '../../lib/utils';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { ChatMarkdown } from './ChatMarkdown';

const ROW_STYLE: CSSProperties = { contentVisibility: 'auto', containIntrinsicSize: 'auto 56px' };

/** Avatar da conta: foto ou iniciais com cor estável. */
export function ChatAvatar({ author }: { author: Pick<ChannelMessageAuthor, 'username' | 'avatarUrl'> }) {
  return <Avatar name={author.username} size={32} src={author.avatarUrl} decorative className="mt-0.5 shrink-0" />;
}

/** Horário que se atualiza sozinho ("há 2 minutos"); o título mostra a data completa. */
function RelativeTime({ at }: { at: string | number }) {
  const now = useVeltRelativeNow();
  const iso = typeof at === 'number' ? new Date(at).toISOString() : at;
  return (
    <time dateTime={iso} title={formatFullTime(iso)} className="font-mono text-[11px] text-[#5c7288]">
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
      className={cn(
        'flex items-start gap-3 rounded-xl px-3 py-2 transition-colors duration-150 hover:bg-[#0c131d]/80',
        className,
      )}
    >
      <ChatAvatar author={author} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-sm font-semibold text-[#e6f1f8]">{author.username}</span>
          <RelativeTime at={at} />
        </div>
        <div className="mt-0.5 text-[#d6e4f0] [&_p]:text-sm [&_p]:leading-relaxed [&_p]:text-[#d6e4f0]">
          <ChatMarkdown content={content} />
        </div>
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
      className={failed ? 'border border-velt-error/25 bg-velt-error/5' : 'opacity-65'}
    >
      {failed ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <span className="rounded bg-velt-error/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-velt-error">
            NÃO ENVIADA
          </span>
          <Button size="sm" variant="secondary" onClick={() => onRetry(pending.localId)}>
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            Tentar de novo
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onDiscard(pending.localId)}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Descartar
          </Button>
        </div>
      ) : (
        <span className="mt-1 flex items-center gap-1.5 text-xs text-[#6d849b]" role="status">
          <LoaderCircle className="h-3 w-3 animate-spin text-[#06d6f0] motion-reduce:animate-none" aria-hidden="true" />
          Enviando...
        </span>
      )}
    </Row>
  );
}
