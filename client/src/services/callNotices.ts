// client/src/services/callNotices.ts
//
// Avisos de chamada (T5): quem entrou na sua sala, quem saiu, e "Fulano começou
// uma chamada" para quem está fora. Lógica pura (sem React/DOM), para o node --test.
// Os textos vêm de client/src/copy/ (userJoinedCall, userLeftCall, callStarted)
// e são montados no componente CallToast.

import type { VoiceStateMap } from '../lib/voiceOccupancy';

export type CallNoticeKind = 'joined' | 'left' | 'call-started';

export interface CallNotice {
  id: string;
  kind: CallNoticeKind;
  userId: string;
  /** Nome de quem entrou/saiu/começou. */
  name: string;
  /** Sala do aviso (call-started: a sala onde a chamada começou). */
  channelId: string | null;
  /** Servidor da sala (call-started); ausente nos avisos da sua própria sala. */
  serverId?: string | null;
  /** Date.now() de quando o aviso foi criado. */
  at: number;
}

export type CallNoticeInput = Omit<CallNotice, 'id' | 'at'>;

/** Avisos visíveis ao mesmo tempo. */
export const MAX_NOTICES = 3;
/** Sair e voltar em menos que isso é reconexão, não entrada nova. */
export const RECONNECT_GRACE_MS = 5_000;
/** Tempo na tela antes de sumir sozinho. */
export const NOTICE_TTL_MS = 5_000;

export interface NoticeQueue {
  notices: readonly CallNotice[];
  /** Nome → Date.now() da última saída (para reconhecer reconexões). */
  recentLeaves: Readonly<Record<string, number>>;
}

export const EMPTY_QUEUE: NoticeQueue = Object.freeze({ notices: [], recentLeaves: {} }) as NoticeQueue;

/**
 * Coloca um aviso na fila. Regras:
 * - "saiu" e "entrou" da mesma pessoa em menos de 5 s = reconexão: tira o
 *   "saiu" da fila e não mostra o "entrou".
 * - No máximo 3 avisos: o mais antigo sai.
 * A chave da reconexão é o nome: uma conexão anônima volta com outro userId.
 */
export function enqueueNotice(queue: NoticeQueue, input: CallNoticeInput, id: string, now: number): NoticeQueue {
  const recentLeaves: Record<string, number> = {};
  for (const [name, at] of Object.entries(queue.recentLeaves)) {
    if (now - at < RECONNECT_GRACE_MS) recentLeaves[name] = at;
  }

  if (input.kind === 'left') {
    recentLeaves[input.name] = now;
  } else if (input.kind === 'joined' && recentLeaves[input.name] !== undefined) {
    delete recentLeaves[input.name];
    return {
      notices: queue.notices.filter((n) => !(n.kind === 'left' && n.name === input.name)),
      recentLeaves,
    };
  }

  const notices = [...queue.notices, { ...input, id, at: now }];
  return { notices: notices.slice(-MAX_NOTICES), recentLeaves };
}

export function dismissNotice(queue: NoticeQueue, id: string): NoticeQueue {
  return { ...queue, notices: queue.notices.filter((n) => n.id !== id) };
}

export interface VoiceDiffContext {
  selfId: string;
  /** Sala da sua chamada; null = fora de chamada. */
  myChannelId: string | null;
}

/**
 * Compara dois estados de voz de um servidor e devolve os "começou uma
 * chamada": salas que estavam vazias e agora têm alguém, fora a sua sala e
 * fora você. `prev` null = primeiro snapshot (chamadas já em andamento não
 * viram aviso).
 */
export function diffVoiceState(
  prev: VoiceStateMap | null,
  next: VoiceStateMap,
  { selfId, myChannelId }: VoiceDiffContext,
): CallNoticeInput[] {
  if (prev === null) return [];
  const out: CallNoticeInput[] = [];
  for (const [channelId, participants] of next) {
    if (channelId === myChannelId) continue;
    if ((prev.get(channelId)?.length ?? 0) > 0) continue;
    const starter = participants.find((p) => p.userId !== selfId);
    if (!starter || participants.length === 0) continue;
    out.push({ kind: 'call-started', userId: starter.userId, name: starter.username, channelId });
  }
  return out;
}

// --- Som ---------------------------------------------------------------------

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const CALL_SOUNDS_KEY = 'velt.callSounds.v1';

/** Som curto de entrada/saída. Ligado por padrão. */
export function loadCallSoundsEnabled(storage: StorageLike | null): boolean {
  try {
    return storage?.getItem(CALL_SOUNDS_KEY) !== '0';
  } catch {
    return true;
  }
}

export function saveCallSoundsEnabled(storage: StorageLike | null, enabled: boolean): void {
  try {
    storage?.setItem(CALL_SOUNDS_KEY, enabled ? '1' : '0');
  } catch {
    // Storage indisponível: vale só nesta sessão.
  }
}

/** Toca o som para este aviso? Nunca para você mesmo; respeita a preferência. */
export function shouldPlaySound(enabled: boolean, notice: Pick<CallNotice, 'userId'>, selfId: string): boolean {
  return enabled && notice.userId !== selfId;
}

/** O que o voice_state avisa de uma sala (formato de services/presence.ts, VoiceChange). */
export interface VoiceChangeLike {
  serverId: string;
  channelId: string;
  participants: readonly { userId: string; username: string }[];
  joined: readonly { userId: string; username: string }[];
  snapshot: boolean;
}

/**
 * Uma mudança ao vivo do voice_state → aviso "Fulano começou uma chamada em X",
 * ou null. Só quando a sala estava vazia (todos os presentes acabaram de
 * entrar), fora da sua sala e sobre outra pessoa, em QUALQUER servidor seu
 * (`serverIds`; ausente = qualquer um que a presença mandar). Snapshot da
 * (re)conexão nunca avisa.
 */
export function noticeFromVoiceChange(
  change: VoiceChangeLike,
  ctx: VoiceDiffContext & { serverIds?: ReadonlySet<string> },
): CallNoticeInput | null {
  if (change.snapshot) return null;
  if (ctx.serverIds && !ctx.serverIds.has(change.serverId)) return null;
  if (change.channelId === ctx.myChannelId) return null;
  if (change.joined.length === 0 || change.joined.length !== change.participants.length) return null;
  const starter = change.joined.find((p) => p.userId !== ctx.selfId);
  if (!starter) return null;
  return {
    kind: 'call-started',
    userId: starter.userId,
    name: starter.username,
    channelId: change.channelId,
    serverId: change.serverId,
  };
}

/**
 * Onde a chamada começou, para "começou uma chamada em X": no servidor aberto,
 * só o nome da sala; em outro servidor, "sala · servidor" (ou só o servidor,
 * se os canais dele ainda não foram carregados).
 */
export function callStartedPlace(
  channelName: string | null | undefined,
  serverName: string | null | undefined,
  sameServer: boolean,
): string {
  const room = channelName?.trim() || '';
  const server = serverName?.trim() || '';
  if (sameServer || !server) return room || server;
  return room ? `${room} · ${server}` : server;
}

export interface PendingJoin {
  serverId: string;
  channelId: string;
}

/**
 * "Entrar" num aviso de outro servidor: o App navega para o servidor e espera os
 * canais dele. 'wait' = ainda não; 'drop' = a sala não existe mais; senão, a sala.
 */
export function resolvePendingJoin<C extends { id: string; type: string }>(
  pending: PendingJoin,
  selectedServerId: string | null | undefined,
  channels: readonly C[] | undefined,
): C | 'wait' | 'drop' {
  if (selectedServerId !== pending.serverId || channels === undefined) return 'wait';
  const channel = channels.find((c) => c.id === pending.channelId && c.type === 'voice');
  return channel ?? 'drop';
}
