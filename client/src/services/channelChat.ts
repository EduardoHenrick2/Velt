// client/src/services/channelChat.ts
//
// Regras do chat dos canais de texto, sem React nem DOM (testável com node --test):
// ordenação e fusão de mensagens, ressincronização depois de uma queda, envio
// pendente, "digitando", tempo relativo e validação do que chega do servidor.
//
// Contrato: .kiro/specs/protocol.md ("HTTP: mensagens dos canais de texto").
// Não confundir com services/chat.ts, o chat efêmero de dentro de uma chamada.
import type {
  ChannelMessage,
  ChatErrorCode,
  ChatServerEvent,
  MessagesPage,
} from '../types/channelChat';

// ---------------------------------------------------------------------------
// Mensagens: ordem e fusão
// ---------------------------------------------------------------------------

/**
 * Ordem do servidor: (createdAt, id). `createdAt` tem sempre 6 casas decimais em
 * UTC, então comparar as strings é comparar os instantes.
 */
export function compareMessages(a: ChannelMessage, b: ChannelMessage): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

/**
 * Junta mensagens novas a uma lista ordenada, sem repetir ids (a mesma mensagem
 * chega pelo POST, pelo WebSocket e pela ressincronização). Devolve a mesma
 * lista, sem copiar, quando não há nada novo: o React não redesenha.
 */
export function mergeMessages(
  current: readonly ChannelMessage[],
  incoming: readonly ChannelMessage[],
): ChannelMessage[] {
  const known = new Set<string>();
  for (const message of current) known.add(message.id);
  const fresh: ChannelMessage[] = [];
  for (const message of incoming) {
    if (known.has(message.id)) continue;
    known.add(message.id);
    fresh.push(message);
  }
  if (fresh.length === 0) return current as ChannelMessage[];

  const last = current[current.length - 1];
  const merged = [...current, ...fresh];
  // Caso comum: uma mensagem ao vivo, mais nova que tudo. Não precisa ordenar.
  const inOrder =
    (last === undefined || compareMessages(last, fresh[0]!) < 0) &&
    fresh.every((m, i) => i === 0 || compareMessages(fresh[i - 1]!, m) < 0);
  return inOrder ? merged : merged.sort(compareMessages);
}

export interface HistoryState {
  messages: ChannelMessage[];
  /** Cursor da página mais antiga ainda não carregada. null = já carregou tudo. */
  nextCursor: string | null;
  /**
   * A primeira página já chegou? Mensagens ao vivo podem chegar antes dela, e
   * nesse caso `nextCursor: null` ainda não quer dizer "não há mais histórico".
   */
  loaded: boolean;
}

export const EMPTY_HISTORY: HistoryState = { messages: [], nextCursor: null, loaded: false };

/**
 * Aplica a página MAIS RECENTE do histórico ao que já está na tela. Serve para a
 * carga inicial e para ressincronizar depois de uma queda do WebSocket.
 *
 * Se a página encosta no que a tela já tem (ou o canal inteiro cabe nela), as
 * mensagens são fundidas e o cursor atual vale. Se não encosta, houve um buraco
 * (mais de uma página de mensagens chegou enquanto estava desconectado): o cursor
 * antigo apontaria para trás do buraco e as mensagens do meio nunca carregariam.
 * Nesse caso a página recente substitui a lista, e o histórico antigo volta a ser
 * carregado pelo scroll.
 */
export function applyLatestPage(state: HistoryState, page: MessagesPage): HistoryState {
  // Primeira página: o cursor dela vale. O que já está na lista são mensagens ao
  // vivo que chegaram antes e se fundem com a página.
  if (!state.loaded) {
    return {
      messages: mergeMessages(state.messages, page.messages),
      nextCursor: page.nextCursor,
      loaded: true,
    };
  }
  const newest = state.messages[state.messages.length - 1];
  const oldestInPage = page.messages[0];
  const touches =
    newest === undefined ||
    page.nextCursor === null ||
    oldestInPage === undefined ||
    compareMessages(oldestInPage, newest) <= 0;
  if (!touches) return { messages: page.messages.slice(), nextCursor: page.nextCursor, loaded: true };
  return {
    messages: mergeMessages(state.messages, page.messages),
    // Já havia histórico na tela: o cursor do ponto mais antigo continua valendo.
    nextCursor: newest === undefined ? page.nextCursor : state.nextCursor,
    loaded: true,
  };
}

/** Aplica uma página mais antiga (scroll para cima). */
export function applyOlderPage(state: HistoryState, page: MessagesPage): HistoryState {
  return {
    messages: mergeMessages(state.messages, page.messages),
    nextCursor: page.nextCursor,
    loaded: true,
  };
}

// ---------------------------------------------------------------------------
// Envio pendente
// ---------------------------------------------------------------------------

export interface PendingMessage {
  /** Id só local: a mensagem ainda não tem id no servidor. */
  localId: string;
  content: string;
  status: 'sending' | 'failed';
  /** Hora local do clique em enviar (ms). Só para exibir "agora mesmo". */
  createdAt: number;
}

/**
 * Quando o evento `new_message` de uma mensagem própria chega antes da resposta
 * do POST, a mensagem pendente correspondente sairia da tela só depois, e por
 * alguns milissegundos a mensagem apareceria duas vezes. Tira da lista a primeira
 * pendente em envio com o mesmo texto.
 */
export function dropMatchingPending(
  pending: readonly PendingMessage[],
  message: Pick<ChannelMessage, 'content'>,
): PendingMessage[] {
  const index = pending.findIndex((p) => p.status === 'sending' && p.content === message.content);
  if (index === -1) return pending as PendingMessage[];
  return [...pending.slice(0, index), ...pending.slice(index + 1)];
}

// ---------------------------------------------------------------------------
// "Digitando..."
// ---------------------------------------------------------------------------

/** Quanto tempo um aviso de "digitando" vale sem ser renovado. */
export const TYPING_TTL_MS = 5_000;
/** Intervalo mínimo entre dois avisos de "digitando" enviados. */
export const TYPING_SEND_INTERVAL_MS = 3_000;

/** userId -> nome e quando o aviso expira (ms desde a época). */
export type TypingMap = Readonly<Record<string, { username: string; until: number }>>;

export function noteTyping(map: TypingMap, userId: string, username: string, nowMs: number): TypingMap {
  return { ...map, [userId]: { username, until: nowMs + TYPING_TTL_MS } };
}

export function clearTyping(map: TypingMap, userId: string): TypingMap {
  if (!(userId in map)) return map;
  const rest = { ...map };
  delete rest[userId];
  return rest;
}

/** Remove os avisos vencidos. Devolve o mesmo objeto se nada venceu. */
export function pruneTyping(map: TypingMap, nowMs: number): TypingMap {
  const entries = Object.entries(map);
  const alive = entries.filter(([, v]) => v.until > nowMs);
  return alive.length === entries.length ? map : Object.fromEntries(alive);
}

/** Nomes de quem está digitando agora, em ordem alfabética. */
export function typingNames(map: TypingMap, nowMs: number): string[] {
  return Object.values(map)
    .filter((v) => v.until > nowMs)
    .map((v) => v.username)
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Texto do indicador, ou null quando ninguém está digitando. */
export function typingLabel(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} está digitando...`;
  if (names.length === 2) return `${names[0]} e ${names[1]} estão digitando...`;
  return 'Várias pessoas estão digitando...';
}

/** Já passou tempo suficiente desde o último aviso enviado? */
export function shouldSendTyping(lastSentMs: number | null, nowMs: number): boolean {
  return lastSentMs === null || nowMs - lastSentMs >= TYPING_SEND_INTERVAL_MS;
}

// ---------------------------------------------------------------------------
// Tempo
// ---------------------------------------------------------------------------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const RELATIVE_LIMIT_DAYS = 7;

const relativeFormat = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'always' });

/**
 * "agora mesmo", "há 2 minutos", "há 3 horas", "há 2 dias"; a partir de 7 dias,
 * a data ("31/01/2025"). Horário no futuro (relógio do aparelho atrasado) vale
 * como "agora mesmo".
 */
export function formatRelativeTime(isoOrMs: string | number, nowMs: number): string {
  const at = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (Number.isNaN(at)) return '';
  const elapsed = nowMs - at;
  if (elapsed < MINUTE) return 'agora mesmo';
  if (elapsed < HOUR) return relativeFormat.format(-Math.floor(elapsed / MINUTE), 'minute');
  if (elapsed < DAY) return relativeFormat.format(-Math.floor(elapsed / HOUR), 'hour');
  const days = Math.floor(elapsed / DAY);
  if (days < RELATIVE_LIMIT_DAYS) return relativeFormat.format(-days, 'day');
  return new Date(at).toLocaleDateString('pt-BR');
}

/** Data e hora completas, para o `title` do horário ("31 de jan. de 2025 14:03"). */
export function formatFullTime(iso: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  return new Date(at).toLocaleString('pt-BR', { dateStyle: 'medium', timeStyle: 'short' });
}

// ---------------------------------------------------------------------------
// Scroll
// ---------------------------------------------------------------------------

/** O leitor está "colado" no fim se estiver a menos disso do fundo (px). */
export const NEAR_BOTTOM_PX = 80;
/** Perto do topo a esse ponto (px), carrega a página anterior. */
export const LOAD_OLDER_PX = 200;

export interface ScrollMetrics {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}

export function isNearBottom(m: ScrollMetrics, threshold: number = NEAR_BOTTOM_PX): boolean {
  return m.scrollHeight - m.scrollTop - m.clientHeight <= threshold;
}

// ---------------------------------------------------------------------------
// WebSocket: URL e eventos
// ---------------------------------------------------------------------------

/** `ws(s)://host/ws/chat?token=...`. O token vai na URL, então a URL nunca é registrada em log. */
export function buildChatSocketUrl(baseUrl: string, token: string): string {
  const url = new URL('/ws/chat', baseUrl);
  url.searchParams.set('token', token);
  return url.toString();
}

const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

/**
 * Espera antes da tentativa `attempt` (0 = primeira): 1 s, 2 s, 4 s... até 30 s,
 * com sorteio de 50% a 100% para que todos os clientes de um servidor que caiu
 * não voltem no mesmo instante.
 */
export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(RECONNECT_BASE_MS * 2 ** attempt, RECONNECT_MAX_MS);
  return Math.round(ceiling * (0.5 + random() / 2));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isChannelMessage(value: unknown): value is ChannelMessage {
  if (!isRecord(value)) return false;
  const author = value['author'];
  return (
    typeof value['id'] === 'string' &&
    typeof value['channelId'] === 'string' &&
    typeof value['userId'] === 'string' &&
    typeof value['content'] === 'string' &&
    typeof value['createdAt'] === 'string' &&
    isRecord(author) &&
    typeof author['id'] === 'string' &&
    typeof author['username'] === 'string' &&
    (author['avatarUrl'] === null || typeof author['avatarUrl'] === 'string')
  );
}

/** Valida a resposta de `GET /api/channels/{id}/messages`. null = formato inesperado. */
export function parseMessagesPage(payload: unknown): MessagesPage | null {
  if (!isRecord(payload)) return null;
  const messages = payload['messages'];
  const nextCursor = payload['nextCursor'];
  if (!Array.isArray(messages) || !messages.every(isChannelMessage)) return null;
  if (nextCursor !== null && typeof nextCursor !== 'string') return null;
  return { messages, nextCursor };
}

/** Valida a resposta de `POST /api/channels/{id}/messages`. null = formato inesperado. */
export function parseSentMessage(payload: unknown): ChannelMessage | null {
  if (!isRecord(payload)) return null;
  const message = payload['message'];
  return isChannelMessage(message) ? message : null;
}

const ERROR_CODES: readonly string[] = ['invalid', 'not_found', 'limit', 'unavailable'];

/**
 * Lê um frame do servidor. null para o que não é JSON, não é do formato do
 * contrato ou é de um tipo desconhecido (o cliente ignora tipos novos, como os
 * `message_edited` e `message_deleted` da fase 2).
 */
export function parseChatEvent(raw: string): ChatServerEvent | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data) || typeof data['channelId'] !== 'string') return null;
  const channelId = data['channelId'];
  switch (data['type']) {
    case 'subscribed':
      return { type: 'subscribed', channelId };
    case 'new_message': {
      const message = data['message'];
      return isChannelMessage(message) ? { type: 'new_message', channelId, message } : null;
    }
    case 'typing': {
      const { userId, username } = data;
      return typeof userId === 'string' && typeof username === 'string'
        ? { type: 'typing', channelId, userId, username }
        : null;
    }
    case 'error': {
      const { code, message } = data;
      return typeof code === 'string' && ERROR_CODES.includes(code) && typeof message === 'string'
        ? { type: 'error', channelId, code: code as ChatErrorCode, message }
        : null;
    }
    default:
      return null;
  }
}
