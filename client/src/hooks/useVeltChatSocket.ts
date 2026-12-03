// client/src/hooks/useVeltChatSocket.ts
//
// Conexão /ws/chat do app, uma por login. Fica aberta enquanto o chat está na
// tela e é compartilhada por todos os canais de texto: trocar de canal só muda a
// assinatura, não reconecta.
import { useEffect, useRef, useState } from 'react';
import { tokenUserId } from '../services/authSession';
import { buildChatSocketUrl, parseChatEvent, reconnectDelay } from '../services/channelChat';
import { ChatSocket } from '../services/chatSocket';
import type { ChatSocketStatus, WebSocketLike } from '../services/chatSocket';
import { SIGNALING_BASE_URL } from '../services/webrtcConfig';

export interface ChatConnection {
  /** null enquanto não há login. */
  socket: ChatSocket | null;
  status: ChatSocketStatus;
}

function createBrowserSocket(url: string): WebSocketLike {
  // O WebSocket do navegador tem os mesmos campos que o ChatSocket usa; só os
  // tipos dos eventos (MessageEvent, CloseEvent) são mais específicos.
  return new WebSocket(url) as unknown as WebSocketLike;
}

/** Abre e mantém a conexão de chat da conta. `token` null = sem conexão. */
export function useVeltChatSocket(token: string | null): ChatConnection {
  const [connection, setConnection] = useState<ChatConnection>({ socket: null, status: 'closed' });
  // O token é lido por ref a cada (re)conexão: a renovação da sessão troca o
  // token a cada ~12 min e não pode derrubar a conexão. Só trocar de conta reconecta.
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const account = token ? (tokenUserId(token) ?? token) : null;

  useEffect(() => {
    if (!account) {
      setConnection({ socket: null, status: 'closed' });
      return;
    }
    const socket: ChatSocket = new ChatSocket({
      url: () => buildChatSocketUrl(SIGNALING_BASE_URL, tokenRef.current ?? ''),
      createSocket: createBrowserSocket,
      parseEvent: parseChatEvent,
      backoff: reconnectDelay,
      // Só a conexão atual mexe no estado: o 'closed' da anterior, ao trocar de token, não vale.
      onStatus: (status) => setConnection((current) => (current.socket === socket ? { socket, status } : current)),
    });
    setConnection({ socket, status: socket.status });
    socket.connect();

    // A rede voltou: não espera o fim do backoff.
    const onOnline = (): void => socket.reconnectNow();
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      socket.close();
    };
  }, [account]);

  return connection;
}
