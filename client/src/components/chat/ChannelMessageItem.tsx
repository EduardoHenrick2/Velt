// client/src/components/chat/ChannelMessageItem.tsx
//
// Uma mensagem de canal de texto: avatar, nome, horário relativo e o texto em
// Markdown. `ChannelMessageItem` é a mensagem já salva; `PendingMessageItem` é a
// que esta aba está enviando (ou que falhou, com "Tentar de novo").
import { memo, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Eye, EyeOff, LoaderCircle, RotateCw, ShieldAlert, Trash2 } from 'lucide-react';
import { useVeltRelativeNow } from '../../hooks/useVeltRelativeNow';
import { formatFullTime, formatRelativeTime } from '../../services/channelChat';
import type { PendingMessage } from '../../services/channelChat';
import { evaluateContentShield } from '../../swarm/profileEngine';
import type { ContentShieldPrefs } from '../../swarm/profileEngine';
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
  contentShield?: ContentShieldPrefs;
  className?: string;
  children?: ReactNode;
}

function Row({ author, at, content, contentShield, className, children }: RowProps) {
  const [revealed, setRevealed] = useState(false);
  const shieldEvaluation =
    contentShield?.enabled ? evaluateContentShield(content, contentShield) : null;
  const isShielded = Boolean(shieldEvaluation?.shielded);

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
        {isShielded && !revealed ? (
          <div className="relative mt-1 min-h-[44px] overflow-hidden rounded-xl border border-[#06d6f0]/30 bg-[#091521]/90 p-2.5">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 select-none overflow-hidden p-2.5 opacity-30 blur-[6px] [&_p]:text-sm [&_p]:leading-relaxed"
            >
              <ChatMarkdown content={content} />
            </div>
            <div className="relative z-10 flex items-center">
              <button
                type="button"
                onClick={() => setRevealed(true)}
                aria-expanded={false}
                className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-full border border-[#06d6f0]/45 bg-[#0a1d2b]/95 px-3 py-1 text-left text-xs font-medium text-[#7fe7f6] shadow-[0_0_16px_rgba(6,214,240,0.12)] transition hover:border-[#06d6f0] hover:bg-[#0e2638] hover:text-[#e6f1f8]"
              >
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#06d6f0]" aria-hidden="true" />
                <span className="break-words">
                  Protegido pelo Escudo de Conteúdo ({shieldEvaluation?.reason ?? 'Filtro ativo'}) — Clique para revelar
                </span>
                <Eye className="h-3.5 w-3.5 shrink-0 text-[#06d6f0]" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-0.5 text-[#d6e4f0] [&_p]:text-sm [&_p]:leading-relaxed [&_p]:text-[#d6e4f0]">
            <ChatMarkdown content={content} />
            {isShielded && (
              <button
                type="button"
                onClick={() => setRevealed(false)}
                aria-expanded={true}
                className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-[#06d6f0]/30 bg-[#091724] px-2.5 py-0.5 text-[11px] font-medium text-[#7fe7f6] transition hover:border-[#06d6f0]/60 hover:text-[#e6f1f8]"
              >
                <EyeOff className="h-3 w-3 shrink-0 text-[#06d6f0]" aria-hidden="true" />
                <span>Ocultar conteúdo protegido</span>
              </button>
            )}
          </div>
        )}
        {children}
      </div>
    </li>
  );
}

export interface ChannelMessageItemProps {
  message: ChannelMessage;
  /** Preferências opcionais do Escudo de Conteúdo; omitido = desabilitado sem alterar chamadas existentes. */
  contentShield?: ContentShieldPrefs;
}

export const ChannelMessageItem = memo(function ChannelMessageItem({
  message,
  contentShield,
}: ChannelMessageItemProps) {
  return (
    <Row
      author={message.author}
      at={message.createdAt}
      content={message.content}
      contentShield={contentShield}
    />
  );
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
