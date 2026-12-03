// client/src/components/layout/TextChannelView.tsx
//
// Tela 4 ("Canal de Texto do Servidor") — Cyber Ciano wireframe:
// - Topbar limpa (#0a1017) com voltar ao Hub, ícone do servidor + "# canal", online count e busca.
// - Mini-sidebar contextual (#090e15) com CANAIS DE TEXTO (pílula ciano + ponto) e CANAIS DE VOZ (AO VIVO laranja + 1-click join).
// - Feed de mensagens em tempo real (WebSocket + paginação + Markdown) com banner flutuante de voz AO VIVO
//   logo acima do compositor arredondado (#0c141f + botão enviar ciano).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, UIEvent } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  Hash,
  LoaderCircle,
  MessageSquareDashed,
  Play,
  RotateCw,
  Search,
  SendHorizontal,
  TriangleAlert,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useVeltChannelMessages } from '../../hooks/useVeltChannelMessages';
import { useVeltChatSocket } from '../../hooks/useVeltChatSocket';
import { cn } from '../../lib/utils';
import { LOAD_OLDER_PX, isNearBottom } from '../../services/channelChat';
import type { ChatSocket, ChatSocketStatus } from '../../services/chatSocket';
import type { Channel, ServerSummary } from '../../types/api';
import { CHAT_LIMITS } from '../../types/channelChat';
import { ChannelMessageItem, PendingMessageItem } from '../chat/ChannelMessageItem';
import { Button } from '../ui/Button';

export interface TextChannelViewProps {
  channel: Channel;
  textChannels: Channel[];
  primaryVoiceChannel: Channel | null;
  voiceLive: boolean;
  onBackToServer: () => void;
  onSelectTextChannel: (channel: Channel) => void;
  onEnterVoice: (channel: Channel) => void;
  /** Dados opcionais do servidor para exibir ícone/inicial no cabeçalho. */
  server?: ServerSummary | null;
  /** Lista completa de canais de voz do servidor (fallback para primaryVoiceChannel). */
  voiceChannels?: Channel[];
  /** ID do canal de voz em chamada ativa (fallback para voiceLive + primaryVoiceChannel). */
  callChannelId?: string | null;
  /** Quantidade de membros online no servidor. */
  onlineCount?: number;
  /** Quantidade de participantes na sala de voz ao vivo (para o banner flutuante). */
  voiceParticipantCount?: number;
  /** Atalho opcional para abrir a busca rápida (Ctrl+K). */
  onOpenSearch?: () => void;
}

const TOAST_MS = 6_000;
const COMPOSER_MAX_HEIGHT_PX = 160;
const COUNTER_FROM = 1_800;

export function TextChannelView({
  channel,
  textChannels,
  primaryVoiceChannel,
  voiceLive,
  onBackToServer,
  onSelectTextChannel,
  onEnterVoice,
  server = null,
  voiceChannels,
  callChannelId = null,
  onlineCount,
  voiceParticipantCount,
  onOpenSearch,
}: TextChannelViewProps) {
  const { token } = useAuth();
  const { socket, status: socketStatus } = useVeltChatSocket(token);

  const effectiveVoiceChannels: Channel[] =
    voiceChannels && voiceChannels.length > 0
      ? voiceChannels
      : primaryVoiceChannel
        ? [primaryVoiceChannel]
        : [];

  const activeVoiceId = callChannelId ?? (voiceLive && primaryVoiceChannel ? primaryVoiceChannel.id : null);

  const liveVoiceChannel: Channel | null =
    (activeVoiceId ? effectiveVoiceChannels.find((vc) => vc.id === activeVoiceId) ?? primaryVoiceChannel : null) ??
    (voiceParticipantCount && voiceParticipantCount > 0 ? primaryVoiceChannel ?? effectiveVoiceChannels[0] ?? null : null);

  const liveCount = voiceParticipantCount && voiceParticipantCount > 0 ? voiceParticipantCount : 1;
  const serverInitial = (server?.name?.trim()[0] ?? 'V').toUpperCase();

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#070b10] text-[#e6f1f8]">
      {/* Topbar do Canal */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[#15212e] bg-[#0a1017] px-4">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBackToServer}
            aria-label="Voltar ao hub do servidor"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[#8ba1b8] transition-colors hover:bg-white/5 hover:text-[#e6f1f8]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Hub</span>
          </button>

          <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[#e6f1f8]">
            {server?.iconUrl ? (
              <img
                src={server.iconUrl}
                alt=""
                aria-hidden="true"
                className="h-6 w-6 shrink-0 rounded-md object-cover"
              />
            ) : (
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#06d6f0]/15 text-xs font-bold text-[#06d6f0]"
                aria-hidden="true"
              >
                {serverInitial}
              </span>
            )}
            <span className="flex min-w-0 items-center gap-1 truncate">
              <Hash className="h-4 w-4 shrink-0 text-[#06d6f0]" aria-hidden="true" />
              <span className="truncate">{channel.name}</span>
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-3 text-xs text-[#8ba1b8]">
          {typeof onlineCount === 'number' && (
            <span className="inline-flex items-center gap-1.5 text-[#4ade80]">
              <span className="h-2 w-2 rounded-full bg-[#22c55e]" aria-hidden="true" />
              <span>{onlineCount} online</span>
            </span>
          )}
          {onOpenSearch && (
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Buscar mensagens e canais"
              title="Buscar (Ctrl+K)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8ba1b8] transition-colors hover:bg-white/5 hover:text-[#e6f1f8]"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      {/* Corpo: Mini-Sidebar Contextual + Área do Chat */}
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        {/* Mini-Sidebar Contextual de Canais do Servidor */}
        <aside
          aria-label="Canais do servidor"
          className="w-full shrink-0 space-y-4 overflow-y-auto border-b border-[#15212e] bg-[#090e15] p-3 sm:w-56 sm:border-b-0 sm:border-r"
        >
          <nav aria-label="Canais de texto">
            <h2 className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-[#5c7288]">
              Canais de Texto
            </h2>
            <ul className="space-y-1">
              {textChannels.map((ch) => {
                const active = ch.id === channel.id;
                return (
                  <li key={ch.id}>
                    <button
                      type="button"
                      onClick={() => onSelectTextChannel(ch)}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors',
                        active
                          ? 'bg-[#06d6f0]/[0.12] text-[#06d6f0]'
                          : 'text-[#9db2c7] hover:bg-white/5 hover:text-[#e6f1f8]',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Hash
                          className={cn('h-3.5 w-3.5 shrink-0', active ? 'text-[#06d6f0]' : 'text-[#5c7288]')}
                          aria-hidden="true"
                        />
                        <span className="truncate">{ch.name}</span>
                      </span>
                      {active && (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#06d6f0]" aria-hidden="true" />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>

          {effectiveVoiceChannels.length > 0 && (
            <div className="border-t border-[#15212e] pt-3">
              <h2 className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-[#5c7288]">
                Canais de Voz
              </h2>
              <ul className="space-y-1">
                {effectiveVoiceChannels.map((vc) => {
                  const isLive = liveVoiceChannel?.id === vc.id || activeVoiceId === vc.id;
                  return (
                    <li key={vc.id}>
                      <button
                        type="button"
                        onClick={() => onEnterVoice(vc)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors',
                          isLive
                            ? 'bg-[#0c1926] text-[#e6f1f8] ring-1 ring-[#06d6f0]/20 hover:bg-[#102233]'
                            : 'text-[#8ba1b8] hover:bg-white/5 hover:text-[#e6f1f8]',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <Volume2
                            className={cn('h-3.5 w-3.5 shrink-0', isLive ? 'text-[#06d6f0]' : 'text-[#5c7288]')}
                            aria-hidden="true"
                          />
                          <span className="truncate">{vc.name}</span>
                        </span>
                        {isLive && (
                          <span className="shrink-0 rounded bg-[#f97316] px-1.5 py-0.5 text-[10px] font-bold leading-none text-[#090e15]">
                            AO VIVO
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </aside>

        {/* Área do Chat + Banner Flutuante de Voz + Compositor */}
        <ChannelChatArea
          key={channel.id}
          channel={channel}
          socket={socket}
          connection={socketStatus}
          liveVoiceChannel={liveVoiceChannel}
          liveVoiceCount={liveCount}
          onEnterVoice={onEnterVoice}
        />
      </div>
    </div>
  );
}

interface ChannelChatAreaProps {
  channel: Channel;
  socket: ChatSocket | null;
  connection: ChatSocketStatus;
  liveVoiceChannel: Channel | null;
  liveVoiceCount: number;
  onEnterVoice: (channel: Channel) => void;
}

function ChannelChatArea({
  channel,
  socket,
  connection,
  liveVoiceChannel,
  liveVoiceCount,
  onEnterVoice,
}: ChannelChatAreaProps) {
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

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const before = previous.current;
    const prepended = before.first !== null && firstKey !== before.first && lastKey === before.last;
    if (prepended) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstKey, lastKey]);

  const scrollToBottom = useCallback((): void => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }, []);

  const handleScroll = (event: UIEvent<HTMLDivElement>): void => {
    const el = event.currentTarget;
    const near = isNearBottom(el);
    stickToBottom.current = near;
    setAtBottom((current) => (current === near ? current : near));
    if (near) setUnread(0);
    if (el.scrollTop < LOAD_OLDER_PX) loadOlder();
  };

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
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  const composerId = `chat-composer-${channel.id}`;
  const empty = messages.length === 0 && pending.length === 0;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-[#070b10]">
      <ConnectionBanner status={connection} />

      {toast && (
        <div
          role="alert"
          className="absolute inset-x-4 top-3 z-10 mx-auto flex w-max max-w-full animate-fade-in items-start gap-2 rounded-xl border border-velt-error/40 bg-[#0c131d] px-3 py-2 text-xs text-[#e6f1f8] shadow-lg motion-reduce:animate-none"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-velt-error" aria-hidden="true" />
          <span className="min-w-0 break-words">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Fechar aviso"
            className="shrink-0 rounded-sm text-[#6d849b] transition-colors hover:text-[#e6f1f8]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Feed de Mensagens */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        role="log"
        aria-label={`Mensagens de #${channel.name}`}
        aria-busy={loadingOlder}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 [overflow-anchor:none]"
      >
        {status === 'loading' && empty && (
          <p className="flex h-full items-center justify-center gap-2 text-xs text-[#8ba1b8]" role="status">
            <LoaderCircle className="h-4 w-4 animate-spin text-[#06d6f0] motion-reduce:animate-none" aria-hidden="true" />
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
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#15212e] bg-[#0c131d] text-[#06d6f0]">
              <MessageSquareDashed className="h-6 w-6" aria-hidden="true" />
            </div>
            <h3 className="text-base font-semibold text-[#e6f1f8]">Bem-vindo a #{channel.name}</h3>
            <p className="max-w-sm text-xs text-[#8ba1b8]">Ainda não há mensagens. Escreva a primeira abaixo.</p>
          </div>
        )}

        {!empty && (
          <div className="mx-auto w-full max-w-4xl">
            <HistoryEdge
              channelName={channel.name}
              hasMore={hasMore}
              loading={loadingOlder}
              error={olderError}
              onRetry={loadOlder}
            />
            <ul className="flex flex-col gap-1 pb-2">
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

      {/* Rodapé: Typing + Jump-to-bottom + Banner Flutuante de Voz + Compositor */}
      <div className="relative shrink-0 space-y-2.5 px-4 pb-4 pt-1">
        {!atBottom && !empty && (
          <button
            type="button"
            onClick={scrollToBottom}
            className="absolute bottom-full right-6 mb-2 inline-flex items-center gap-1.5 rounded-full border border-[#06d6f0]/40 bg-[#0c1824] px-3 py-1.5 text-xs font-medium text-[#06d6f0] shadow-lg transition-colors hover:bg-[#102233]"
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{unread > 0 ? `${unread} ${unread === 1 ? 'nova mensagem' : 'novas mensagens'}` : 'Ir para o fim'}</span>
          </button>
        )}

        {chat.typingLabel && (
          <div aria-live="polite" className="mx-auto max-w-4xl truncate px-1 text-[11px] text-[#8ba1b8]">
            {chat.typingLabel}
          </div>
        )}

        {/* Banner Flutuante de Voz AO VIVO */}
        {liveVoiceChannel && (
          <div
            role="region"
            aria-label={`Sala de voz ${liveVoiceChannel.name} ao vivo`}
            className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#06d6f0]/40 bg-gradient-to-r from-[#0b1b29] to-[#0e2233] p-3 shadow-[0_0_24px_rgba(6,214,240,0.08)]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center gap-0.5 rounded-xl bg-[#06d6f0]/[0.14]"
                aria-hidden="true"
              >
                <span className="wave-bar h-3 w-1 rounded-full bg-[#06d6f0]" />
                <span className="wave-bar h-5 w-1 rounded-full bg-[#06d6f0]" />
                <span className="wave-bar h-4 w-1 rounded-full bg-[#06d6f0]" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-[#e6f1f8]">
                  {liveVoiceChannel.name} está <span className="text-[#fb923c]">AO VIVO</span>
                  <span className="mx-1.5 text-[#5c7288]">•</span>
                  <span className="font-mono text-[#9db2c7]">
                    {liveVoiceCount} {liveVoiceCount === 1 ? 'pessoa' : 'pessoas'}
                  </span>
                </div>
                <div className="truncate text-[11px] text-[#8ba1b8]">Chamada P2P ativa neste servidor</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onEnterVoice(liveVoiceChannel)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#06d6f0] px-4 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110"
            >
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
              <span>Entrar</span>
            </button>
          </div>
        )}

        {/* Compositor Arredondado (#0c141f + botão enviar ciano) */}
        <div className="mx-auto w-full max-w-4xl">
          <div
            className={cn(
              'flex items-end gap-2 rounded-xl border border-[#1a2a3b] bg-[#0c141f] p-2 pl-3 transition-colors focus-within:border-[#06d6f0]/60',
              tooLong && 'border-velt-error focus-within:border-velt-error',
            )}
          >
            <label htmlFor={composerId} className="sr-only">
              Mensagem para #{channel.name}
            </label>
            <textarea
              id={composerId}
              ref={composerRef}
              value={text}
              rows={1}
              placeholder={`Envie uma mensagem em #${channel.name}...`}
              aria-invalid={tooLong}
              aria-describedby={length >= COUNTER_FROM ? `${composerId}-count` : undefined}
              onChange={(event) => {
                setText(event.target.value);
                if (event.target.value.trim() !== '') chat.notifyTyping();
              }}
              onKeyDown={handleKeyDown}
              className={cn(
                'min-h-[32px] w-full resize-none bg-transparent py-1 text-sm text-[#e6f1f8]',
                'placeholder:text-[#5c7288] focus:outline-none',
                tooLong && 'text-velt-error',
              )}
            />
            <button
              type="button"
              onClick={submit}
              disabled={!canSend}
              aria-label="Enviar mensagem"
              className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#06d6f0] px-3 text-xs font-bold text-[#041016] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <SendHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Enviar</span>
            </button>
          </div>

          {length >= COUNTER_FROM && (
            <p
              id={`${composerId}-count`}
              className={cn(
                'mt-1 text-right font-mono text-[11px]',
                tooLong ? 'text-velt-error' : 'text-[#6d849b]',
              )}
            >
              {length}/{CHAT_LIMITS.messageMax}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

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
      <p className="flex items-center justify-center gap-2 py-3 text-xs text-[#6d849b]" role="status">
        <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[#06d6f0] motion-reduce:animate-none" aria-hidden="true" />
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
          <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          Tentar de novo
        </Button>
      </div>
    );
  }
  if (!hasMore) {
    return (
      <p className="px-4 py-4 text-center font-mono text-[11px] text-[#5c7288]">
        Início de #{channelName}
      </p>
    );
  }
  return <div className="h-4" aria-hidden="true" />;
}

function ConnectionBanner({ status }: { status: ChatSocketStatus }) {
  if (status === 'reconnecting') {
    return (
      <p
        role="status"
        className="flex shrink-0 items-center gap-2 border-b border-velt-warning/30 bg-velt-warning/10 px-4 py-1.5 text-xs text-velt-warning"
      >
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
        Reconectando... as mensagens novas podem demorar a aparecer.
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
