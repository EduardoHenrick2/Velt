// client/src/hooks/useVeltChatSocket.ts
//
// Conexão /ws/chat do app, uma por login. Fica aberta enquanto o chat está na
// tela e é compartilhada por todos os canais de texto: trocar de canal só muda a
// assinatura, não reconecta.
import { useEffect, useState } from 'react';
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

  useEffect(() => {
    if (!token) {
      setConnection({ socket: null, status: 'closed' });
      return;
    }
    const socket: ChatSocket = new ChatSocket({
      url: () => buildChatSocketUrl(SIGNALING_BASE_URL, token),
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
  }, [token]);

  return connection;
}
