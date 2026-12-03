// client/src/components/chat/ChatMessageList.tsx
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowDown, Check, Clock } from 'lucide-react';

import { cn } from '../../lib/utils';
import { EMPTY_STATES } from '../../copy/emptyStates';
import { formatChatTime, type ChatEntry, type ChatMessageEntry } from '../../services/chat';

/** Distância do fim (px) que ainda conta como "no fim". */
const BOTTOM_THRESHOLD_PX = 48;
/** Mensagens do mesmo autor com intervalo menor que isso ficam agrupadas. */
const GROUP_GAP_MS = 2 * 60_000;

export interface ChatMessageListProps {
  entries: readonly ChatEntry[];
  unread: number;
  /** Painel visível. Fechado, a lista não rola sozinha. */
  active: boolean;
  onAtBottomChange: (atBottom: boolean) => void;
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
}

const fullDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });

function startsGroup(entry: ChatMessageEntry, previous: ChatEntry | undefined): boolean {
  if (!previous || previous.kind !== 'message') return true;
  if (previous.own !== entry.own || previous.authorId !== entry.authorId) return true;
  return entry.at - previous.at > GROUP_GAP_MS;
}

/**
 * Conversa da sala.
 *
 * - No fim: novas mensagens rolam a lista até o fim.
 * - Lendo mensagens anteriores: a posição fica onde está, e aparece um botão
 *   com as não lidas para descer.
 * - Mensagem própria enviada: sempre desce até ela.
 * - Fechar e reabrir o painel devolve a mesma posição.
 *
 * Todo texto vindo da rede é renderizado como texto pelo React (nunca HTML) e
 * links não viram clicáveis.
 */
export function ChatMessageList({ entries, unread, active, onAtBottomChange, onRetry, onDiscard }: ChatMessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const savedTopRef = useRef(0);
  const lastIdRef = useRef<string | undefined>(undefined);
  const [atBottom, setAtBottom] = useState(true);

  const onAtBottomChangeRef = useRef(onAtBottomChange);
  onAtBottomChangeRef.current = onAtBottomChange;

  const updateAtBottom = useCallback((value: boolean) => {
    if (atBottomRef.current === value) return;
    atBottomRef.current = value;
    setAtBottom(value);
    onAtBottomChangeRef.current(value);
  }, []);

  const scrollToBottom = useCallback(
    (smooth: boolean) => {
      const el = scrollRef.current;
      if (!el) return;
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      el.scrollTo({ top: el.scrollHeight, behavior: smooth && !reduce ? 'smooth' : 'auto' });
      updateAtBottom(true);
    },
    [updateAtBottom],
  );

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || el.clientHeight === 0) return; // escondido: não conta
    savedTopRef.current = el.scrollTop;
    updateAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_THRESHOLD_PX);
  }, [updateAtBottom]);

  // Reabrir o painel: volta para onde estava.
  useLayoutEffect(() => {
    if (!active) return;
    const el = scrollRef.current;
    if (!el) return;
    if (atBottomRef.current) el.scrollTop = el.scrollHeight;
    else el.scrollTop = savedTopRef.current;
  }, [active]);

  // Mensagens novas.
  useLayoutEffect(() => {
    const last = entries.at(-1);
    const isNew = last !== undefined && last.id !== lastIdRef.current;
    lastIdRef.current = last?.id;
    if (!active || !isNew) return;
    const el = scrollRef.current;
    if (!el) return;
    if (last.kind === 'message' && last.own) scrollToBottom(false);
    else if (atBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [entries, active, scrollToBottom]);

  // A janela mudou de tamanho (teclado do celular, rotação): mantém o fim à vista.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current && el.clientHeight > 0) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="relative min-h-0 flex-1 bg-[#0a111a]">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        role="log"
        aria-label="Mensagens do chat"
        aria-live="polite"
        aria-relevant="additions"
        tabIndex={0}
        data-testid="chat-log"
        className="h-full overflow-y-auto overscroll-contain px-3 py-3 [overflow-anchor:auto] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#06d6f0]/50"
      >
        {entries.length === 0 ? (
          <div className="mx-auto mt-6 max-w-[16rem] text-center text-xs">
            <p className="font-semibold text-[#c7d6e4]">{EMPTY_STATES.callChatEmpty.title}</p>
            <p className="mt-1 text-[#8ba1b8]">{EMPTY_STATES.callChatEmpty.body}</p>
          </div>
        ) : (
          <ol className="flex flex-col">
            {entries.map((entry, i) =>
              entry.kind === 'system' ? (
                <li key={entry.id} className="my-2 flex justify-center">
                  <span
                    className={cn(
                      'max-w-full rounded-full px-3 py-1 text-center text-[11px] [overflow-wrap:anywhere]',
                      entry.tone === 'warning'
                        ? 'bg-velt-warning/10 text-velt-warning'
                        : 'bg-[#111c29] text-[#8ba1b8]',
                    )}
                  >
                    {entry.text}{' '}
                    <time dateTime={new Date(entry.at).toISOString()} className="font-mono tabular-nums opacity-70">
                      {formatChatTime(entry.at)}
                    </time>
                  </span>
                </li>
              ) : (
                <MessageItem
                  key={entry.id}
                  entry={entry}
                  groupStart={startsGroup(entry, entries[i - 1])}
                  onRetry={onRetry}
                  onDiscard={onDiscard}
                />
              ),
            )}
          </ol>
        )}
      </div>

      {!atBottom && (
        <button
          type="button"
          onClick={() => scrollToBottom(true)}
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-[#06d6f0]/40 bg-[#0c1824] px-3 py-1.5 text-xs font-medium text-[#06d6f0] shadow-md transition-colors hover:bg-[#102233] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06d6f0]"
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          {unread > 0 ? `${unread} ${unread === 1 ? 'nova mensagem' : 'novas mensagens'}` : 'Ir para o fim'}
        </button>
      )}
    </div>
  );
}

interface MessageItemProps {
  entry: ChatMessageEntry;
  groupStart: boolean;
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
}

const MessageItem = memo(function MessageItem({ entry, groupStart, onRetry, onDiscard }: MessageItemProps) {
  const time = (
    <time
      dateTime={new Date(entry.at).toISOString()}
      title={fullDate.format(entry.at)}
      className="font-mono text-[10px] tabular-nums text-[#5c7288]"
    >
      {formatChatTime(entry.at)}
    </time>
  );

  return (
    <li
      className={cn('flex flex-col', entry.own ? 'items-end' : 'items-start', groupStart ? 'mt-3 first:mt-0' : 'mt-1')}
      data-status={entry.status}
    >
      {groupStart && (
        <div className={cn('mb-1 flex max-w-full items-baseline gap-2 px-1', entry.own && 'flex-row-reverse')}>
          <span
            data-testid="chat-author"
            className={cn(
              'truncate text-xs font-semibold',
              entry.own ? 'text-[#06d6f0]' : 'text-[#e6f1f8]',
            )}
          >
            {entry.author}
          </span>
          {time}
        </div>
      )}
      <div
        data-testid="chat-bubble"
        className={cn(
          'max-w-[85%] overflow-hidden whitespace-pre-wrap rounded-xl px-3 py-2 text-xs leading-relaxed [overflow-wrap:anywhere]',
          entry.own
            ? 'rounded-tr-sm border border-[#06d6f0]/25 bg-[#06d6f0]/[0.12] text-[#e6f1f8]'
            : 'rounded-tl-sm border border-[#172433] bg-[#0c131d] text-[#d6e4f0]',
          entry.status === 'pending' && 'opacity-70',
          entry.status === 'failed' && 'border-velt-error/40 bg-velt-error/10',
        )}
      >
        {entry.text}
        {entry.truncated && <span className="ml-1 text-[11px] italic text-[#6d849b]">(mensagem cortada)</span>}
      </div>

      {entry.own && entry.status === 'pending' && (
        <span className="mt-0.5 flex items-center gap-1 px-1 text-[11px] text-[#6d849b]">
          <Clock className="h-3 w-3" aria-hidden="true" />
          Enviando…
        </span>
      )}
      {entry.own && entry.status === 'sent' && (
        <span className="mt-0.5 flex items-center gap-1 px-1 text-[11px] text-[#6d849b]" title="Entregue ao servidor da sala">
          <Check className="h-3 w-3" aria-hidden="true" />
          <span className="sr-only">Enviada</span>
        </span>
      )}
      {entry.own && entry.status === 'failed' && (
        <span role="alert" className="mt-1 flex flex-wrap items-center justify-end gap-x-2 gap-y-1 px-1 text-[11px] text-velt-error">
          <AlertCircle className="h-3 w-3" aria-hidden="true" />
          Não enviada.
          <button
            type="button"
            onClick={() => onRetry(entry.id)}
            className="rounded-sm font-medium underline underline-offset-2 hover:text-[#e6f1f8] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#06d6f0]"
          >
            Tentar de novo
          </button>
          <button
            type="button"
            onClick={() => onDiscard(entry.id)}
            className="rounded-sm text-[#6d849b] underline underline-offset-2 hover:text-[#e6f1f8] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#06d6f0]"
          >
            Descartar
          </button>
        </span>
      )}
    </li>
  );
});
