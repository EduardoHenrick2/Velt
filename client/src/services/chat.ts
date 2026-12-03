// client/src/services/chat.ts
//
// Chat da sala: regras e estado, sem React nem DOM (testável com node --test).
//
// Usa só o tipo `chat` do protocol.md, sem mudar o contrato:
// - payload `{ message, timestamp }`; o servidor sobrescreve `sender` com o id
//   da conexão, então o autor vem do `sender`, nunca do payload;
// - broadcast para todos MENOS quem enviou: o eco local é feito aqui;
// - o servidor não guarda histórico nem confirma entrega. "Enviada" significa
//   "entregue ao socket aberto", não "lida pelos outros";
// - acima de 2 msg/s (rajada 10) o servidor descarta em silêncio. O limite
//   local abaixo é mais apertado para nenhuma mensagem sumir sem aviso.
//
// Textos de entrada/saída vêm de copy/systemLines (sem imports; o teste resolve
// o '.ts' do import relativo com registerHooks).
import { userJoinedRoomLine, userLeftRoomLine } from '../copy/systemLines';

/** Tamanho máximo de uma mensagem, em caracteres (code points). */
export const CHAT_MAX_LENGTH = 500;
/** Mensagens mantidas em memória; as mais antigas saem primeiro. */
export const CHAT_HISTORY_LIMIT = 300;
/** Mensagens aguardando conexão. Acima disso, o envio é recusado. */
export const CHAT_OUTBOX_LIMIT = 20;
/** Mensagem aguardando conexão por mais que isso vira "não enviada". */
export const CHAT_PENDING_TTL_MS = 30_000;
/**
 * Depois de abrir a conexão, o servidor manda um `user-joined` para cada
 * participante já presente (sync inicial). Nessa janela, `user-joined` é a
 * lista de presentes, não "fulano entrou".
 */
export const CHAT_SYNC_WINDOW_MS = 1_500;
/** Limite local de envio: 1 msg/s, rajada de 5 (servidor: 2 msg/s, rajada 10). */
export const CHAT_RATE_PER_SECOND = 1;
export const CHAT_RATE_BURST = 5;

const NICKNAME_MAX_LENGTH = 64;
const UNKNOWN_AUTHOR = 'Participante';
const EXPIRY_CHECK_MS = 5_000;

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

/**
 * Caracteres removidos: controles (menos \n), surrogates soltos, marcas e
 * overrides de direção (usados para disfarçar texto, ex.: "gpj.exe") e BOM.
 * O ZWJ (U+200D) fica: emojis compostos dependem dele.
 */
function isStripped(cp: number): boolean {
  return (
    (cp < 0x20 && cp !== 0x0a) ||
    (cp >= 0x7f && cp <= 0x9f) ||
    (cp >= 0xd800 && cp <= 0xdfff) ||
    cp === 0x200e ||
    cp === 0x200f ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2066 && cp <= 0x2069) ||
    cp === 0xfeff
  );
}

/** Tamanho em caracteres (code points), não em unidades UTF-16. */
export function chatLength(text: string): number {
  return Array.from(text).length;
}

function sliceChars(text: string, max: number): string {
  return Array.from(text).slice(0, max).join('');
}

/**
 * Normaliza o texto de uma mensagem. O resultado é exibido como TEXTO (nunca
 * como HTML); isto só tira o que atrapalha a leitura ou engana o leitor.
 */
export function sanitizeChatText(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  let out = '';
  for (const ch of normalized) {
    if (!isStripped(ch.codePointAt(0) ?? 0)) out += ch;
  }
  return (
    out
      // "Zalgo": no máximo 4 marcas combinantes seguidas.
      .replace(/(\p{M}{4})\p{M}+/gu, '$1')
      // No máximo uma linha em branco seguida.
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

/** Apelido para exibição: uma linha, sem controles, até 64 caracteres. */
export function sanitizeNickname(raw: string): string {
  const clean = sanitizeChatText(raw).replace(/\s+/g, ' ');
  return sliceChars(clean, NICKNAME_MAX_LENGTH);
}

export type PrepareResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'empty' | 'too-long'; length: number };

/** Valida o que o usuário digitou antes de enviar. */
export function prepareOutgoing(raw: string): PrepareResult {
  const text = sanitizeChatText(raw);
  const length = chatLength(text);
  if (length === 0) return { ok: false, reason: 'empty', length };
  if (length > CHAT_MAX_LENGTH) return { ok: false, reason: 'too-long', length };
  return { ok: true, text };
}

/**
 * Texto recebido de outro participante. Outro cliente pode mandar até 64 KB;
 * acima do limite, a mensagem é cortada e marcada. Vazia = ignorar.
 */
export function prepareIncoming(raw: string): { text: string; truncated: boolean } | null {
  const text = sanitizeChatText(raw);
  if (text === '') return null;
  if (chatLength(text) <= CHAT_MAX_LENGTH) return { text, truncated: false };
  return { text: sliceChars(text, CHAT_MAX_LENGTH), truncated: true };
}

const timeFormat = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Horário curto (HH:mm) no fuso local. */
export function formatChatTime(at: number): string {
  return timeFormat.format(at);
}

// ---------------------------------------------------------------------------
// Limite de envio
// ---------------------------------------------------------------------------

/** Balde de fichas: `burst` fichas, repostas a `ratePerSecond` por segundo. */
export class TokenBucket {
  private readonly ratePerSecond: number;
  private readonly burst: number;
  private tokens: number;
  private last: number;

  constructor(ratePerSecond: number, burst: number, now: number) {
    this.ratePerSecond = ratePerSecond;
    this.burst = burst;
    this.tokens = burst;
    this.last = now;
  }

  private refill(now: number): void {
    const elapsed = Math.max(0, now - this.last);
    this.last = now;
    this.tokens = Math.min(this.burst, this.tokens + (elapsed * this.ratePerSecond) / 1000);
  }

  take(now: number): boolean {
    this.refill(now);
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  /** Milissegundos até haver uma ficha (0 = já há). */
  msUntilToken(now: number): number {
    this.refill(now);
    if (this.tokens >= 1) return 0;
    return Math.ceil(((1 - this.tokens) * 1000) / this.ratePerSecond);
  }
}

// ---------------------------------------------------------------------------
// Sessão de chat
// ---------------------------------------------------------------------------

export type ChatMessageStatus = 'pending' | 'sent' | 'failed';

export interface ChatMessageEntry {
  kind: 'message';
  id: string;
  own: boolean;
  /** Id da conexão do autor (o `sender` do servidor). Não é exibido. */
  authorId: string;
  author: string;
  text: string;
  /** Horário local: envio (próprias) ou recebimento (dos outros). */
  at: number;
  status: ChatMessageStatus;
  truncated: boolean;
}

export interface ChatSystemEntry {
  kind: 'system';
  id: string;
  text: string;
  at: number;
  tone: 'info' | 'warning';
}

export type ChatEntry = ChatMessageEntry | ChatSystemEntry;

export interface ChatSnapshot {
  entries: readonly ChatEntry[];
  /** Mensagens de outros chegadas enquanto o usuário não estava vendo o fim do chat. */
  unread: number;
  /** Conexão aberta com a sala. */
  connected: boolean;
  /** O servidor recusou a entrada: não há como enviar. */
  closed: boolean;
}

export type SendFailure = 'empty' | 'too-long' | 'rate-limited' | 'outbox-full' | 'unavailable';

export type SendResult = { ok: true; id: string } | { ok: false; reason: SendFailure; retryInMs?: number };

export interface ChatTransport {
  /** Envia um `chat`. false = não foi entregue ao socket. */
  send: (payload: { message: string; timestamp: number }) => boolean;
}

export interface ChatClock {
  now: () => number;
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

const realClock: ChatClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface ChatSessionOptions {
  transport: ChatTransport;
  clock?: ChatClock;
  /** Nome exibido nas mensagens próprias. Padrão: "Você". */
  selfLabel?: string;
  /**
   * Alguém entrou ou saiu DEPOIS da sua entrada (não dispara para quem já
   * estava na sala). Para avisos fora do painel de chat (toast, som).
   */
  onParticipantEvent?: (event: ParticipantEvent) => void;
}

export interface ParticipantEvent {
  kind: 'joined' | 'left';
  userId: string;
  name: string;
}

type TimerName = 'syncTimer' | 'flushTimer' | 'expiryTimer';

/**
 * Estado do chat de UMA sala, do ponto de vista deste usuário.
 *
 * Entradas: eventos da conexão (`handleOpen`, `handleConnectionLost`,
 * `handleClosed`), mensagens do servidor (`handleUserJoined`, `handleUserLeft`,
 * `handleChat`) e ações do usuário (`send`, `retry`, `discard`, `setViewing`).
 * Saída: `getSnapshot()` imutável + `subscribe()` (formato do
 * useSyncExternalStore).
 *
 * O histórico vive só aqui, em memória: some ao sair da sala, e quem entra
 * depois não vê as mensagens anteriores (o servidor não guarda histórico).
 */
export class ChatSession {
  private readonly transport: ChatTransport;
  private readonly clock: ChatClock;
  private readonly selfLabel: string;
  private readonly onParticipantEvent: ((event: ParticipantEvent) => void) | undefined;
  private readonly bucket: TokenBucket;

  private entries: ChatEntry[] = [];
  private unread = 0;
  private viewing = false;
  private connected = false;
  private everConnected = false;
  private closed = false;

  private readonly nicknames = new Map<string, string>();
  /** Ids das mensagens próprias aguardando envio, na ordem. */
  private outbox: string[] = [];
  private seq = 0;

  private syncUntil = 0;
  private syncRoster: string[] = [];
  private timers: Record<TimerName, unknown> = { syncTimer: null, flushTimer: null, expiryTimer: null };

  private snapshot: ChatSnapshot;
  private readonly listeners = new Set<() => void>();

  constructor({ transport, clock = realClock, selfLabel = 'Você', onParticipantEvent }: ChatSessionOptions) {
    this.transport = transport;
    this.clock = clock;
    this.selfLabel = selfLabel;
    this.onParticipantEvent = onParticipantEvent;
    this.bucket = new TokenBucket(CHAT_RATE_PER_SECOND, CHAT_RATE_BURST, clock.now());
    this.snapshot = this.buildSnapshot();
  }

  // --- leitura ---------------------------------------------------------------

  getSnapshot = (): ChatSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  // --- conexão ---------------------------------------------------------------

  /** Conexão aberta (cada reconexão é uma sessão nova no servidor). */
  handleOpen(): void {
    if (this.closed) return;
    const now = this.clock.now();
    const reconnect = this.everConnected;
    this.connected = true;
    this.everConnected = true;
    this.syncUntil = now + CHAT_SYNC_WINDOW_MS;
    this.syncRoster = [];
    this.clearTimer('syncTimer');

    // Reconexão não vira linha no chat: o estado da conexão aparece no indicador
    // de status (useVeltCallStore.connection), não no histórico.
    if (!reconnect) {
      this.startTimer('syncTimer', CHAT_SYNC_WINDOW_MS, () => {
        const names = this.syncRoster;
        this.pushSystem(
          names.length > 0
            ? `Você entrou na sala. Também aqui: ${names.join(', ')}.`
            : 'Você entrou na sala. Ninguém mais por aqui ainda.',
          'info',
        );
        this.emit();
      });
    }
    this.flush();
    this.emit();
  }

  /** A conexão caiu e o cliente vai tentar de novo. */
  handleConnectionLost(): void {
    if (!this.connected) return;
    this.connected = false;
    this.clearTimer('syncTimer');
    this.clearTimer('flushTimer');
    this.scheduleExpiry();
    this.emit();
  }

  /**
   * A conexão passou para outra sala (channel_switch). O chat é de uma sala só:
   * recomeça como numa entrada nova. O histórico e a fila de envio eram da sala
   * antiga e não vão para a nova.
   */
  handleRoomSwitch(): void {
    if (this.closed) return;
    this.entries = [];
    this.unread = 0;
    this.outbox = [];
    this.nicknames.clear();
    this.clearTimers();
    this.connected = false;
    this.everConnected = false; // sem "Conexão restabelecida": é uma entrada, não uma reconexão
    this.handleOpen();
  }

  /** Não haverá reconexão (entrada recusada). Pendentes viram falha. */
  handleClosed(): void {
    if (this.closed) return;
    this.closed = true;
    this.connected = false;
    this.clearTimers();
    this.failPending(() => true);
    this.emit();
  }

  // --- mensagens do servidor -------------------------------------------------

  handleUserJoined(userId: string, nickname: string): void {
    const name = sanitizeNickname(nickname) || UNKNOWN_AUTHOR;
    this.nicknames.set(userId, name);
    if (this.clock.now() < this.syncUntil) {
      // Sync inicial: já estava na sala antes de nós.
      this.syncRoster.push(name);
      return;
    }
    this.pushSystem(userJoinedRoomLine(name), 'info');
    // Conta como não lida: o badge do chat acende quando alguém chega.
    if (!this.viewing) this.unread += 1;
    this.emit();
    this.notifyParticipant({ kind: 'joined', userId, name });
  }

  handleUserLeft(userId: string): void {
    const name = this.nicknames.get(userId);
    if (name === undefined) return;
    this.nicknames.delete(userId);
    this.pushSystem(userLeftRoomLine(name), 'info');
    this.emit();
    this.notifyParticipant({ kind: 'left', userId, name });
  }

  private notifyParticipant(event: ParticipantEvent): void {
    if (this.closed || !this.onParticipantEvent) return;
    try {
      this.onParticipantEvent(event);
    } catch (error) {
      console.error('[Velt] erro no aviso de entrada/saída:', error);
    }
  }

  handleChat(senderId: string, message: string): void {
    if (this.closed) return;
    const prepared = prepareIncoming(message);
    if (!prepared) return;
    this.push({
      kind: 'message',
      id: this.nextId(),
      own: false,
      authorId: senderId,
      author: this.nicknames.get(senderId) ?? UNKNOWN_AUTHOR,
      text: prepared.text,
      at: this.clock.now(),
      status: 'sent',
      truncated: prepared.truncated,
    });
    if (!this.viewing) this.unread += 1;
    this.emit();
  }

  // --- ações do usuário ------------------------------------------------------

  send(raw: string): SendResult {
    if (this.closed) return { ok: false, reason: 'unavailable' };
    const prepared = prepareOutgoing(raw);
    if (!prepared.ok) return { ok: false, reason: prepared.reason };
    const now = this.clock.now();

    // Online e sem fila: envia já, se houver ficha.
    if (this.connected && this.outbox.length === 0) {
      if (!this.bucket.take(now)) {
        return { ok: false, reason: 'rate-limited', retryInMs: this.bucket.msUntilToken(now) };
      }
      const entry = this.ownEntry(prepared.text, now);
      this.push(entry);
      this.setStatus(entry.id, this.deliver(entry) ? 'sent' : 'failed');
      this.emit();
      return { ok: true, id: entry.id };
    }

    // Offline (ou fila andando): aguarda a conexão.
    if (this.outbox.length >= CHAT_OUTBOX_LIMIT) return { ok: false, reason: 'outbox-full' };
    const entry = this.ownEntry(prepared.text, now);
    this.push(entry);
    this.outbox.push(entry.id);
    this.scheduleExpiry();
    if (this.connected) this.flush();
    this.emit();
    return { ok: true, id: entry.id };
  }

  /** Reenvia uma mensagem própria que falhou. Ela vai para o fim da conversa. */
  retry(id: string): SendResult {
    const entry = this.findOwn(id);
    if (!entry || entry.status !== 'failed') return { ok: false, reason: 'unavailable' };
    const result = this.send(entry.text);
    if (result.ok) {
      this.entries = this.entries.filter((e) => e.id !== id);
      this.emit();
    }
    return result;
  }

  /** Remove uma mensagem própria que falhou. */
  discard(id: string): void {
    const entry = this.findOwn(id);
    if (!entry || entry.status !== 'failed') return;
    this.entries = this.entries.filter((e) => e.id !== id);
    this.emit();
  }

  /** O usuário está vendo o fim da conversa (painel aberto, rolado até o fim, aba visível). */
  setViewing(viewing: boolean): void {
    if (this.viewing === viewing) return;
    this.viewing = viewing;
    if (viewing && this.unread > 0) {
      this.unread = 0;
      this.emit();
    }
  }

  /** Para os timers (ao desmontar). O estado continua legível. */
  dispose(): void {
    this.clearTimers();
  }

  // --- internos --------------------------------------------------------------

  private nextId(): string {
    this.seq += 1;
    return `c${this.seq}`;
  }

  private ownEntry(text: string, at: number): ChatMessageEntry {
    return {
      kind: 'message',
      id: this.nextId(),
      own: true,
      authorId: '',
      author: this.selfLabel,
      text,
      at,
      status: 'pending',
      truncated: false,
    };
  }

  private deliver(entry: ChatMessageEntry): boolean {
    try {
      return this.transport.send({ message: entry.text, timestamp: entry.at });
    } catch {
      return false;
    }
  }

  /** Envia a fila no ritmo do limite local. */
  private flush(): void {
    this.clearTimer('flushTimer');
    let changed = false;
    while (this.connected && this.outbox.length > 0) {
      const id = this.outbox[0];
      const entry = this.findOwn(id);
      if (!entry || entry.status !== 'pending') {
        this.outbox.shift();
        continue;
      }
      const now = this.clock.now();
      if (now - entry.at > CHAT_PENDING_TTL_MS) {
        this.outbox.shift();
        this.setStatus(id, 'failed');
        changed = true;
        continue;
      }
      if (!this.bucket.take(now)) {
        this.startTimer('flushTimer', this.bucket.msUntilToken(now), () => this.flush());
        break;
      }
      this.outbox.shift();
      this.setStatus(id, this.deliver(entry) ? 'sent' : 'failed');
      changed = true;
    }
    if (changed) this.emit();
  }

  private scheduleExpiry(): void {
    if (this.timers.expiryTimer !== null || this.outbox.length === 0) return;
    this.startTimer('expiryTimer', EXPIRY_CHECK_MS, () => {
      const now = this.clock.now();
      if (this.failPending((entry) => now - entry.at > CHAT_PENDING_TTL_MS)) this.emit();
      this.scheduleExpiry();
    });
  }

  /** Marca pendentes como falha. Retorna se algo mudou. */
  private failPending(predicate: (entry: ChatMessageEntry) => boolean): boolean {
    let changed = false;
    this.outbox = this.outbox.filter((id) => {
      const entry = this.findOwn(id);
      if (!entry || entry.status !== 'pending') return false;
      if (!predicate(entry)) return true;
      this.setStatus(id, 'failed');
      changed = true;
      return false;
    });
    return changed;
  }

  private findOwn(id: string): ChatMessageEntry | undefined {
    const entry = this.entries.find((e) => e.id === id);
    return entry && entry.kind === 'message' && entry.own ? entry : undefined;
  }

  private setStatus(id: string, status: ChatMessageStatus): void {
    this.entries = this.entries.map((e) => (e.id === id && e.kind === 'message' ? { ...e, status } : e));
  }

  private pushSystem(text: string, tone: ChatSystemEntry['tone']): void {
    this.push({ kind: 'system', id: this.nextId(), text, at: this.clock.now(), tone });
  }

  private push(entry: ChatEntry): void {
    const next = [...this.entries, entry];
    this.entries = next.length > CHAT_HISTORY_LIMIT ? next.slice(next.length - CHAT_HISTORY_LIMIT) : next;
  }

  private startTimer(name: TimerName, ms: number, callback: () => void): void {
    this.clearTimer(name);
    this.timers[name] = this.clock.setTimeout(() => {
      this.timers[name] = null;
      callback();
    }, ms);
  }

  private clearTimer(name: TimerName): void {
    if (this.timers[name] !== null) {
      this.clock.clearTimeout(this.timers[name]);
      this.timers[name] = null;
    }
  }

  private clearTimers(): void {
    this.clearTimer('syncTimer');
    this.clearTimer('flushTimer');
    this.clearTimer('expiryTimer');
  }

  private buildSnapshot(): ChatSnapshot {
    return { entries: this.entries, unread: this.unread, connected: this.connected, closed: this.closed };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of [...this.listeners]) listener();
  }
}
