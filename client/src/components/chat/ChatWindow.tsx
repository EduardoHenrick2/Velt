// client/src/components/chat/ChatWindow.tsx
//
// Chat de um canal de texto: histórico com scroll infinito para cima, mensagens
// em tempo real, envio com Enter, Markdown, "digitando..." e erro de envio com
// "Tentar de novo". Não confundir com ChatPanel, o chat de dentro da chamada.
//
// Scroll:
// - Ao abrir e ao enviar, vai para a última mensagem.
// - Mensagem nova de outra pessoa só rola a tela se o leitor já estava no fim.
//   Se estava lendo mais acima, aparece o botão "N novas mensagens".
// - Carregar histórico antigo não move o que o leitor está olhando.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, UIEvent } from 'react';
import { ArrowDown, LoaderCircle, MessageSquareDashed, RotateCw, SendHorizontal, TriangleAlert, WifiOff, X } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useVeltChannelMessages } from '../../hooks/useVeltChannelMessages';
import { useVeltChatSocket } from '../../hooks/useVeltChatSocket';
import { LOAD_OLDER_PX, isNearBottom } from '../../services/channelChat';
import type { ChatSocket, ChatSocketStatus } from '../../services/chatSocket';
import { CHAT_LIMITS } from '../../types/channelChat';
import type { Channel } from '../../types/api';
import { cn } from '../../lib/utils';
import { ERRORS } from '../../copy/errors';
import { textChannelEmpty } from '../../copy/emptyStates';
import { Button } from '../ui/Button';
import { ChannelMessageItem, PendingMessageItem } from './ChannelMessageItem';

export interface ChatWindowProps {
  /** Canal de texto aberto. */
  channel: Channel;
}

const TOAST_MS = 6_000;
const COMPOSER_MAX_HEIGHT_PX = 160;
/** A partir de quantos caracteres o contador aparece. */
const COUNTER_FROM = 1_800;

/**
 * Chat do canal. A conexão de tempo real vive aqui, acima do canal, então
 * trocar de canal não reconecta; o conteúdo é recriado a cada canal (`key`).
 */
export function ChatWindow({ channel }: ChatWindowProps) {
  const { token } = useAuth();
  const { socket, status } = useVeltChatSocket(token);
  return <ChannelChatView key={channel.id} channel={channel} socket={socket} connection={status} />;
}

interface ViewProps {
  channel: Channel;
  socket: ChatSocket | null;
  connection: ChatSocketStatus;
}

function ChannelChatView({ channel, socket, connection }: ViewProps) {
  const { user } = useAuth();
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const toastCounter = useRef(0);
  const notify = useCallback((text: string): void => {
    toastCounter.current += 1;
    setToast({ id: toastCounter.current, text });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const chat = useVeltChannelMessages(channel.id, socket, notify);
  const { messages, pending, status, hasMore, loadingOlder, olderError, loadOlder } = chat;

  // ---- Scroll ---------------------------------------------------------------
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const previous = useRef<{ first: string | null; last: string | null; height: number }>({
    first: null,
    last: null,
    height: 0,
  });
  const [atBottom, setAtBottom] = useState(true);
  const [unread, setUnread] = useState(0);

  const firstKey = messages[0]?.id ?? pending[0]?.localId ?? null;
  const lastPending = pending[pending.length - 1];
  const lastMessage = messages[messages.length - 1];
  const lastKey = lastPending?.localId ?? lastMessage?.id ?? null;
  const lastIsMine = lastPending !== undefined || (lastMessage !== undefined && lastMessage.userId === user?.id);

  // Depois de cada mudança nas pontas da lista, antes de pintar.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const before = previous.current;
    const prepended = before.first !== null && firstKey !== before.first && lastKey === before.last;
    if (prepended) {
      // Histórico antigo entrou no topo: o que o leitor via continua no mesmo lugar.
      el.scrollTop += el.scrollHeight - before.height;
    } else if (lastKey !== before.last) {
      if (before.last === null || stickToBottom.current || lastIsMine) {
        el.scrollTop = el.scrollHeight;
        setUnread(0);
      } else {
        setUnread((count) => count + 1);
      }
    }
    previous.current = { first: firstKey, last: lastKey, height: el.scrollHeight };
    // lastIsMine só importa quando lastKey muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstKey, lastKey]);

  const scrollToBottom = useCallback((): void => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, []);

  const handleScroll = (event: UIEvent<HTMLDivElement>): void => {
    const el = event.currentTarget;
    const near = isNearBottom(el);
    stickToBottom.current = near;
    setAtBottom((current) => (current === near ? current : near));
    if (near) setUnread(0);
    if (el.scrollTop < LOAD_OLDER_PX) loadOlder();
  };

  // Poucas mensagens não enchem a janela, então não há como rolar até o topo:
  // continua carregando páginas até encher ou acabar o histórico.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || status !== 'ready' || !hasMore || loadingOlder || olderError) return;
    if (el.scrollHeight <= el.clientHeight + LOAD_OLDER_PX) loadOlder();
  }, [status, hasMore, loadingOlder, olderError, messages.length, loadOlder]);

  // ---- Composer -------------------------------------------------------------
  const [text, setText] = useState('');
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const length = [...text].length;
  const tooLong = length > CHAT_LIMITS.messageMax;
  const canSend = text.trim() !== '' && !tooLong;

  useLayoutEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_HEIGHT_PX)}px`;
  }, [text]);

  useEffect(() => {
    if (status === 'ready') composerRef.current?.focus();
  }, [status]);

  const submit = (): void => {
    if (!canSend) return;
    chat.send(text);
    setText('');
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // Enter envia; Shift+Enter quebra a linha. Durante a composição de um IME
    // (acentos, japonês) o Enter confirma o texto e não deve enviar.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  const composerId = `chat-composer-${channel.id}`;
  const empty = messages.length === 0 && pending.length === 0;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <ConnectionBanner status={connection} />

      {toast && (
        // Fixo no topo da lista: embaixo cobriria os botões "Tentar de novo". Centralizado
        // com margens automáticas (um translate seria sobrescrito pela animação).
        <div
          role="alert"
          className="absolute inset-x-4 top-3 z-10 mx-auto flex w-max max-w-full animate-fade-in items-start gap-2 rounded-lg border border-velt-error/40 bg-velt-bg-secondary px-3 py-2 text-sm shadow-lg motion-reduce:animate-none"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-velt-error" aria-hidden="true" />
          <span className="min-w-0 break-words">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Fechar aviso"
            className="shrink-0 rounded-sm text-velt-text-muted transition-colors duration-150 hover:text-velt-text-primary"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        role="log"
        aria-label={`Mensagens de #${channel.name}`}
        aria-busy={loadingOlder}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]"
      >
        {status === 'loading' && empty && (
          <p className="flex h-full items-center justify-center gap-2 text-sm text-velt-text-muted" role="status">
            <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            Carregando mensagens...
          </p>
        )}

        {status === 'error' && empty && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <p role="alert" className="max-w-sm text-sm text-velt-error">
              {chat.error}
            </p>
            <Button variant="secondary" onClick={chat.reload}>
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Tentar de novo
            </Button>
          </div>
        )}

        {status === 'ready' && empty && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full border border-velt-border bg-velt-bg-secondary text-velt-text-muted">
              <MessageSquareDashed className="h-7 w-7" aria-hidden="true" />
            </div>
            <h3 className="text-xl font-semibold">{textChannelEmpty(channel.name).title}</h3>
            <p className="max-w-sm text-sm text-velt-text-secondary">{textChannelEmpty(channel.name).body}</p>
          </div>
        )}

        {!empty && (
          <div className="mx-auto w-full max-w-3xl">
            <HistoryEdge
              channelName={channel.name}
              hasMore={hasMore}
              loading={loadingOlder}
              error={olderError}
              onRetry={loadOlder}
            />
            <ul className="flex flex-col pb-2">
              {messages.map((message) => (
                <ChannelMessageItem key={message.id} message={message} />
              ))}
              {user &&
                pending.map((item) => (
                  <PendingMessageItem
                    key={item.localId}
                    pending={item}
                    author={user}
                    onRetry={chat.retry}
                    onDiscard={chat.discard}
                  />
                ))}
            </ul>
          </div>
        )}
      </div>

      <div aria-live="polite" className="mx-auto h-6 w-full max-w-3xl shrink-0 truncate px-4 text-xs text-velt-text-secondary">
        {chat.typingLabel}
      </div>

      <div className="relative shrink-0 border-t border-velt-border/70 px-3 py-3">
        {!atBottom && !empty && (
          <Button
            size="sm"
            variant="outline"
            shape="cut"
            onClick={scrollToBottom}
            className="absolute bottom-full right-4 mb-2 bg-velt-bg-secondary shadow-md"
          >
            <ArrowDown className="h-4 w-4" aria-hidden="true" />
            {unread > 0 ? `${unread} ${unread === 1 ? 'nova mensagem' : 'novas mensagens'}` : 'Ir para o fim'}
          </Button>
        )}

        <div className="mx-auto flex w-full max-w-3xl items-end gap-2 rounded-[26px] border border-velt-text-muted/80 bg-velt-bg-primary/90 p-1.5 pl-4 transition-colors focus-within:border-velt-accent">
          <label htmlFor={composerId} className="sr-only">
            Mensagem para #{channel.name}
          </label>
          <textarea
            id={composerId}
            ref={composerRef}
            value={text}
            rows={1}
            placeholder={`Enviar mensagem em #${channel.name}`}
            aria-invalid={tooLong}
            aria-describedby={length >= COUNTER_FROM ? `${composerId}-count` : undefined}
            onChange={(event) => {
              setText(event.target.value);
              if (event.target.value.trim() !== '') chat.notifyTyping();
            }}
            onKeyDown={handleKeyDown}
            className={cn(
              'min-h-9 w-full resize-none bg-transparent py-1.5 text-velt-body text-velt-text-primary',
              'placeholder:text-velt-text-secondary focus:outline-none',
              tooLong && 'text-velt-error',
            )}
          />
          <Button
            variant="primary"
            size="control-sm"
            shape="cut"
            onClick={submit}
            disabled={!canSend}
            aria-label="Enviar mensagem"
            className="shrink-0"
          >
            <SendHorizontal className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Enviar</span>
          </Button>
        </div>
        {length >= COUNTER_FROM && (
          <p
            id={`${composerId}-count`}
            className={cn('mx-auto mt-1 max-w-3xl text-right font-mono text-xs', tooLong ? 'text-velt-error' : 'text-velt-text-secondary')}
          >
            {length}/{CHAT_LIMITS.messageMax}
          </p>
        )}
      </div>
    </div>
  );
}

/** Topo da lista: carregando, erro ao carregar ou "início do canal". */
function HistoryEdge({
  channelName,
  hasMore,
  loading,
  error,
  onRetry,
}: {
  channelName: string;
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  if (loading) {
    return (
      <p className="flex items-center justify-center gap-2 py-3 text-xs text-velt-text-muted" role="status">
        <LoaderCircle className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Carregando mensagens antigas...
      </p>
    );
  }
  if (error) {
    return (
      <div className="flex flex-col items-center gap-2 py-3 text-center">
        <p role="alert" className="text-xs text-velt-error">
          {error}
        </p>
        <Button size="sm" variant="secondary" onClick={onRetry}>
          <RotateCw className="h-4 w-4" aria-hidden="true" />
          Tentar de novo
        </Button>
      </div>
    );
  }
  if (!hasMore) {
    return <p className="px-4 py-4 text-center font-mono text-xs text-velt-text-muted">Início de #{channelName}</p>;
  }
  return <div className="h-4" aria-hidden="true" />;
}

/** Aviso quando o tempo real caiu. O chat continua funcionando por envio e recarga. */
function ConnectionBanner({ status }: { status: ChatSocketStatus }) {
  if (status === 'reconnecting') {
    return (
      <p
        role="status"
        className="flex shrink-0 items-center gap-2 border-b border-velt-warning/30 bg-velt-warning/10 px-4 py-1.5 text-xs text-velt-warning"
      >
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
        {ERRORS.textChatReconnecting}
      </p>
    );
  }
  if (status === 'failed') {
    return (
      <p
        role="alert"
        className="flex shrink-0 items-center gap-2 border-b border-velt-error/30 bg-velt-error/10 px-4 py-1.5 text-xs text-velt-error"
      >
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
        O tempo real foi recusado pelo servidor. Saia e entre de novo para receber mensagens na hora.
      </p>
    );
  }
  return null;
}
