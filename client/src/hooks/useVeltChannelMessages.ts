// client/src/hooks/useVeltChannelMessages.ts
//
// Estado do chat de UM canal de texto: histórico paginado (REST), mensagens ao
// vivo (WebSocket), envio com retry e "digitando". As regras ficam em
// services/channelChat.ts; aqui só a cola com o React.
//
// Entrega: o histórico vem do REST e o tempo real do WebSocket. A cada
// assinatura confirmada (inclusive depois de uma reconexão) a página mais
// recente é buscada de novo e fundida, para cobrir o que passou entre a carga e a
// assinatura, ou durante uma queda.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../services/api';
import {
  EMPTY_HISTORY,
  applyLatestPage,
  applyOlderPage,
  clearTyping,
  dropMatchingPending,
  mergeMessages,
  noteTyping,
  pruneTyping,
  shouldSendTyping,
  typingLabel,
  typingNames,
} from '../services/channelChat';
import type { HistoryState, PendingMessage, TypingMap } from '../services/channelChat';
import type { ChatSocket } from '../services/chatSocket';
import { CHAT_LIMITS } from '../types/channelChat';
import type { ChannelMessage } from '../types/channelChat';
import { useAuth } from './useAuth';

export type ChannelChatStatus = 'loading' | 'ready' | 'error';

export interface ChannelChat {
  /** Do mais antigo para o mais recente. */
  messages: ChannelMessage[];
  /** Enviadas por esta aba e ainda sem resposta do servidor, ou que falharam. */
  pending: PendingMessage[];
  status: ChannelChatStatus;
  /** Mensagem pronta para a tela quando `status` é 'error'. */
  error: string | null;
  /** Há histórico mais antigo para carregar? */
  hasMore: boolean;
  loadingOlder: boolean;
  /** A última tentativa de carregar histórico antigo falhou. */
  olderError: string | null;
  /** "Ana está digitando...", ou null. */
  typingLabel: string | null;
  loadOlder: () => void;
  /** Tenta de novo a carga inicial. */
  reload: () => void;
  /** Envia (ou tenta enviar) o texto. A tela já mostra a mensagem como pendente. */
  send: (content: string) => void;
  retry: (localId: string) => void;
  discard: (localId: string) => void;
  /** Avisa os outros que a conta está digitando (com limite de frequência). */
  notifyTyping: () => void;
}

function describe(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

/**
 * @param channelId canal de texto aberto
 * @param socket conexão compartilhada (null = sem tempo real; o REST continua funcionando)
 * @param onNotice mensagem de erro para mostrar ao usuário (toast), sem travar o chat
 */
export function useVeltChannelMessages(
  channelId: string,
  socket: ChatSocket | null,
  onNotice: (text: string) => void,
): ChannelChat {
  const { token, user } = useAuth();
  const userId = user?.id ?? null;

  const [history, setHistory] = useState<HistoryState>(EMPTY_HISTORY);
  const [status, setStatus] = useState<ChannelChatStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [typing, setTyping] = useState<TypingMap>({});
  const [reloadCount, setReloadCount] = useState(0);

  // Valores que os callbacks leem sem precisar ser recriados (e reassinar o socket).
  const historyRef = useRef(history);
  historyRef.current = history;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const onNoticeRef = useRef(onNotice);
  onNoticeRef.current = onNotice;
  const loadingOlderRef = useRef(false);
  const lastTypingSentRef = useRef<number | null>(null);
  const localIdCounter = useRef(0);
  const sendQueue = useRef<Promise<void>>(Promise.resolve());

  // ---- Página mais recente: carga inicial e ressincronização ----------------
  const loadLatest = useCallback(
    async (signal: AbortSignal, initial: boolean): Promise<void> => {
      if (!token) return;
      try {
        const page = await api.listMessages(token, channelId, { limit: CHAT_LIMITS.pageSize, signal });
        setHistory((current) => applyLatestPage(current, page));
        setStatus('ready');
        setError(null);
      } catch (cause) {
        if (signal.aborted) return;
        // Uma ressincronização que falha fica em silêncio: a lista já está na tela
        // e a próxima reconexão tenta de novo. Só a carga inicial mostra erro.
        if (initial) {
          setStatus('error');
          setError(describe(cause, 'Não foi possível carregar as mensagens.'));
        }
      }
    },
    [token, channelId],
  );

  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    setError(null);
    void loadLatest(controller.signal, true);
    return () => controller.abort();
  }, [loadLatest, reloadCount]);

  // ---- Tempo real -----------------------------------------------------------
  useEffect(() => {
    if (!socket || !token) return;
    const controller = new AbortController();
    const stopListening = socket.addListener((event) => {
      if (event.channelId !== channelId) return;
      switch (event.type) {
        case 'subscribed':
          void loadLatest(controller.signal, false);
          break;
        case 'new_message': {
          const message = event.message;
          setHistory((current) => ({ ...current, messages: mergeMessages(current.messages, [message]) }));
          setTyping((current) => clearTyping(current, message.userId));
          if (message.userId === userId) setPending((current) => dropMatchingPending(current, message));
          break;
        }
        case 'typing':
          if (event.userId !== userId) {
            setTyping((current) => noteTyping(current, event.userId, event.username, Date.now()));
          }
          break;
        case 'error':
          onNoticeRef.current('Não foi possível receber mensagens em tempo real neste canal.');
          break;
      }
    });
    socket.subscribe(channelId);
    return () => {
      controller.abort();
      stopListening();
      socket.unsubscribe(channelId);
    };
  }, [socket, token, channelId, userId, loadLatest]);

  // Avisos de "digitando" vencem sozinhos.
  const hasTypers = Object.keys(typing).length > 0;
  useEffect(() => {
    if (!hasTypers) return;
    const timer = window.setInterval(() => setTyping((current) => pruneTyping(current, Date.now())), 1_000);
    return () => window.clearInterval(timer);
  }, [hasTypers]);

  // ---- Histórico antigo (scroll para cima) ----------------------------------
  const loadOlder = useCallback((): void => {
    const { nextCursor, loaded } = historyRef.current;
    if (!token || !loaded || nextCursor === null || loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    setOlderError(null);
    api
      .listMessages(token, channelId, { before: nextCursor, limit: CHAT_LIMITS.pageSize })
      .then((page) => {
        // Se a lista foi trocada no meio (ressincronização com buraco), o cursor
        // mudou e esta página já não encaixa: descarta, o scroll pede de novo.
        setHistory((current) => (current.nextCursor === nextCursor ? applyOlderPage(current, page) : current));
      })
      .catch((cause: unknown) => {
        setOlderError(describe(cause, 'Não foi possível carregar mensagens antigas.'));
      })
      .finally(() => {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      });
  }, [token, channelId]);

  // ---- Envio ----------------------------------------------------------------
  // Uma de cada vez: duas mensagens enviadas em seguida chegam na ordem em que
  // foram digitadas, mesmo que a rede reordene as respostas.
  const deliver = useCallback(
    (localId: string, content: string): void => {
      sendQueue.current = sendQueue.current.then(async () => {
        if (!token) return;
        try {
          const message = await api.sendMessage(token, channelId, content);
          setPending((current) => current.filter((p) => p.localId !== localId));
          setHistory((current) => ({ ...current, messages: mergeMessages(current.messages, [message]) }));
        } catch (cause) {
          setPending((current) =>
            current.map((p) => (p.localId === localId ? { ...p, status: 'failed' as const } : p)),
          );
          onNoticeRef.current(describe(cause, 'Não foi possível enviar a mensagem.'));
        }
      });
    },
    [token, channelId],
  );

  const send = useCallback(
    (raw: string): void => {
      const content = raw.trim();
      if (content === '' || [...content].length > CHAT_LIMITS.messageMax) return;
      localIdCounter.current += 1;
      const localId = `local-${Date.now()}-${localIdCounter.current}`;
      setPending((current) => [...current, { localId, content, status: 'sending', createdAt: Date.now() }]);
      lastTypingSentRef.current = null; // acabou de enviar: o próximo texto avisa de novo
      deliver(localId, content);
    },
    [deliver],
  );

  const retry = useCallback(
    (localId: string): void => {
      const target = pendingRef.current.find((p) => p.localId === localId && p.status === 'failed');
      if (!target) return;
      setPending((current) => current.map((p) => (p.localId === localId ? { ...p, status: 'sending' as const } : p)));
      deliver(localId, target.content);
    },
    [deliver],
  );

  const discard = useCallback((localId: string): void => {
    setPending((current) => current.filter((p) => p.localId !== localId));
  }, []);

  const notifyTyping = useCallback((): void => {
    const now = Date.now();
    if (!socket || !shouldSendTyping(lastTypingSentRef.current, now)) return;
    lastTypingSentRef.current = now;
    socket.typing(channelId);
  }, [socket, channelId]);

  const reload = useCallback((): void => setReloadCount((n) => n + 1), []);

  return {
    messages: history.messages,
    pending,
    status,
    error,
    hasMore: history.loaded && history.nextCursor !== null,
    loadingOlder,
    olderError,
    typingLabel: typingLabel(typingNames(typing, Date.now())),
    loadOlder,
    reload,
    send,
    retry,
    discard,
    notifyTyping,
  };
}
