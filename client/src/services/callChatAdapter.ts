// client/src/services/callChatAdapter.ts
//
// Painel de chat da chamada com histórico salvo (T7): as mensagens vêm do canal
// de VOZ no servidor (REST + /ws/chat, o mesmo do canal de texto; channelId =
// sala da chamada), e as linhas "Fulano entrou/saiu" continuam locais (vêm da
// sinalização, pelo ChatSession). Este módulo junta as duas fontes no formato
// que o ChatMessageList já desenha. Puro: só tipos importados.
//
// Sem login (token null) o painel continua no caminho efêmero pela sinalização.

import type { PendingMessage } from './channelChat';
import type { ChatEntry, ChatMessageEntry } from './chat';
import type { ChannelMessage } from '../types/channelChat';

export type CallChatMode = 'persisted' | 'ephemeral';

/** Com conta, o chat da chamada é salvo; anônimo, fica só na memória da sala. */
export function callChatMode(token: string | null | undefined): CallChatMode {
  return token ? 'persisted' : 'ephemeral';
}

/** Hora da mensagem em ms. createdAt inválido → 0 (vai para o começo, não quebra a lista). */
function parseAt(iso: string): number {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? at : 0;
}

/** Mensagem salva → linha do chat. */
export function messageToEntry(message: ChannelMessage, selfId: string | null): ChatMessageEntry {
  return {
    kind: 'message',
    id: message.id,
    own: selfId !== null && message.userId === selfId,
    authorId: message.userId,
    author: message.author.username,
    text: message.content,
    at: parseAt(message.createdAt),
    status: 'sent',
    truncated: false,
  };
}

/** Mensagem própria ainda sem resposta do servidor (ou que falhou) → linha do chat. */
export function pendingToEntry(pending: PendingMessage, selfId: string | null, selfLabel: string): ChatMessageEntry {
  return {
    kind: 'message',
    id: pending.localId,
    own: true,
    authorId: selfId ?? '',
    author: selfLabel,
    text: pending.content,
    at: pending.createdAt,
    status: pending.status === 'failed' ? 'failed' : 'pending',
    truncated: false,
  };
}

export interface MergeInput {
  /** Linhas locais (entrou/saiu) do ChatSession. Mensagens efêmeras são ignoradas. */
  local: readonly ChatEntry[];
  messages: readonly ChannelMessage[];
  pending: readonly PendingMessage[];
  selfId: string | null;
  selfLabel: string;
}

/**
 * Uma lista só, em ordem de horário: mensagens salvas, linhas de entrada/saída
 * e, no fim, as próprias pendentes. Ids repetidos (a mesma mensagem chegando
 * pelo REST e pelo WebSocket) aparecem uma vez.
 */
export function mergeCallEntries({ local, messages, pending, selfId, selfLabel }: MergeInput): ChatEntry[] {
  const seen = new Set<string>();
  const timeline: ChatEntry[] = [];
  const add = (entry: ChatEntry): void => {
    if (seen.has(entry.id)) return;
    seen.add(entry.id);
    timeline.push(entry);
  };
  for (const message of messages) add(messageToEntry(message, selfId));
  for (const entry of local) if (entry.kind === 'system') add(entry);
  // Ordem estável: empate no horário mantém a ordem de chegada.
  const sorted = timeline
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.at - b.entry.at || a.index - b.index)
    .map(({ entry }) => entry);
  for (const p of pending) {
    const entry = pendingToEntry(p, selfId, selfLabel);
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      sorted.push(entry);
    }
  }
  return sorted;
}

/** Mensagens de outras pessoas depois da última vez que o fim do chat foi visto. */
export function countUnread(messages: readonly ChannelMessage[], selfId: string | null, lastSeenAt: number): number {
  let count = 0;
  for (const message of messages) {
    if (message.userId !== selfId && parseAt(message.createdAt) > lastSeenAt) count += 1;
  }
  return count;
}

/** Horário da mensagem mais recente (para marcar como vista). 0 = nenhuma. */
export function latestMessageAt(messages: readonly ChannelMessage[]): number {
  let latest = 0;
  for (const message of messages) latest = Math.max(latest, parseAt(message.createdAt));
  return latest;
}

export interface CallChatProblem {
  text: string;
  /** 'reload' = a carga do histórico falhou (botão "Tentar de novo"); 'dismiss' = aviso pontual. */
  action: 'reload' | 'dismiss';
}

/**
 * O que mostrar no topo do painel quando o chat salvo tem problema. A falha da
 * carga inicial tem prioridade (sem ela o painel fica vazio); depois, o último
 * aviso (envio que falhou, tempo real indisponível). Modo efêmero: nada.
 */
export function callChatProblem(input: {
  mode: CallChatMode;
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  notice: string | null;
}): CallChatProblem | null {
  if (input.mode !== 'persisted') return null;
  if (input.status === 'error') return { text: input.error ?? '', action: 'reload' };
  if (input.notice) return { text: input.notice, action: 'dismiss' };
  return null;
}
