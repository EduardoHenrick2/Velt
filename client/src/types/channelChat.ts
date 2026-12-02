// client/src/types/channelChat.ts
//
// Contrato do chat dos canais de texto. Espelha .kiro/specs/protocol.md
// ("HTTP: mensagens dos canais de texto" e "WebSocket: /ws/chat") e
// server/internal/chat. Mudar algo aqui exige mudar o protocol.md primeiro.
//
// Não confundir com services/chat.ts, o chat efêmero de dentro de uma chamada.

export interface ChannelMessageAuthor {
  id: string;
  username: string;
  avatarUrl: string | null;
}

export interface ChannelMessage {
  id: string;
  channelId: string;
  userId: string;
  /** Markdown, como o autor digitou (sem espaços nas pontas). */
  content: string;
  /** UTC com 6 casas decimais: comparar as strings dá a ordem do servidor. */
  createdAt: string;
  author: ChannelMessageAuthor;
}

/** Uma página do histórico, da mensagem mais antiga para a mais recente. */
export interface MessagesPage {
  messages: ChannelMessage[];
  /** Cursor para a página anterior (mais antiga). null = não há mais histórico. */
  nextCursor: string | null;
}

/** Eventos que o servidor envia em /ws/chat. */
export type ChatServerEvent =
  | { type: 'subscribed'; channelId: string }
  | { type: 'new_message'; channelId: string; message: ChannelMessage }
  | { type: 'typing'; channelId: string; userId: string; username: string }
  | { type: 'error'; channelId: string; code: ChatErrorCode; message: string };

export type ChatErrorCode = 'invalid' | 'not_found' | 'limit' | 'unavailable';

/** Limites de entrada, iguais aos do servidor. */
export const CHAT_LIMITS = {
  messageMax: 2000,
  pageSize: 50,
} as const;
