// client/src/services/chatSocket.ts
//
// Conexão /ws/chat: reconecta sozinha com backoff, lembra os canais assinados e
// os assina de novo a cada (re)conexão (as assinaturas morrem com a conexão).
// Sem React nem DOM: o WebSocket e as regras de parse e espera entram por
// parâmetro, então o node --test usa um WebSocket falso.
//
// Contrato: docs/protocol.md ("WebSocket: /ws/chat").
import type { ChatServerEvent } from '../types/channelChat';

/**
 * Igual a STABLE_MS de reconnectPolicy.ts. Repetido aqui porque o node --test
 * importa este módulo direto e não resolve imports relativos sem extensão.
 */
const STABLE_MS = 10_000;

export type ChatSocketStatus =
  | 'connecting' // primeira conexão em andamento
  | 'open'
  | 'reconnecting' // caiu; esperando o backoff ou tentando de novo
  | 'closed' // encerrada por quem a criou
  | 'failed'; // o servidor recusou (4005 token, 4003 protocolo): tentar de novo não adianta

/** O que o ChatSocket usa de um WebSocket (o do navegador cabe aqui). */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

const WS_OPEN = 1;
const NORMAL_CLOSURE = 1000;
/** 4005 token inválido ou vencido, 4003 protocolo: reconectar com os mesmos dados falharia igual. */
const FATAL_CLOSE_CODES: readonly number[] = [4003, 4005];

export interface ChatSocketOptions {
  /** Chamada a cada tentativa, para usar o token mais novo. */
  url: () => string;
  createSocket: (url: string) => WebSocketLike;
  /** Lê um frame do servidor; null = ignorar. */
  parseEvent: (raw: string) => ChatServerEvent | null;
  /** Espera em ms antes da tentativa `attempt` (0 = primeira). */
  backoff: (attempt: number) => number;
  onStatus?: (status: ChatSocketStatus) => void;
  /**
   * Tempo aberta para a conexão contar como estável e zerar o backoff. Zerar no
   * `open` fazia um loop de 1 s quando o servidor aceitava e fechava logo. Padrão: 10 s.
   */
  stableMs?: number;
}

export type ChatEventListener = (event: ChatServerEvent) => void;

export class ChatSocket {
  private readonly options: ChatSocketOptions;
  private socket: WebSocketLike | null = null;
  private currentStatus: ChatSocketStatus = 'connecting';
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stableTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private readonly wanted = new Set<string>();
  private readonly listeners = new Set<ChatEventListener>();

  constructor(options: ChatSocketOptions) {
    this.options = options;
  }

  get status(): ChatSocketStatus {
    return this.currentStatus;
  }

  /** Abre a conexão. Chamar de novo, ou depois de close(), não faz nada. */
  connect(): void {
    if (this.stopped || this.socket !== null || this.timer !== null) return;
    this.open();
  }

  /** Encerra de vez: fecha a conexão, cancela a reconexão e esquece os ouvintes. */
  close(): void {
    this.stopped = true;
    this.clearTimer();
    this.clearStableTimer();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      detach(socket);
      socket.close(NORMAL_CLOSURE);
    }
    this.listeners.clear();
    this.setStatus('closed');
  }

  /** Recebe os eventos do servidor. Devolve a função que cancela. */
  addListener(listener: ChatEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Passa a seguir o canal (e volta a segui-lo depois de cada reconexão). */
  subscribe(channelId: string): void {
    this.wanted.add(channelId);
    this.sendIfOpen({ type: 'subscribe', channelId });
  }

  unsubscribe(channelId: string): void {
    if (!this.wanted.delete(channelId)) return;
    this.sendIfOpen({ type: 'unsubscribe', channelId });
  }

  /** Avisa que a conta está digitando no canal. Se a conexão não está aberta, descarta. */
  typing(channelId: string): void {
    this.sendIfOpen({ type: 'typing', channelId });
  }

  /**
   * Volta a tentar já, sem esperar o backoff (a rede voltou). Não faz nada se a
   * conexão está aberta, se foi recusada ou se foi encerrada.
   */
  reconnectNow(): void {
    if (this.stopped || this.currentStatus !== 'reconnecting' || this.socket !== null) return;
    this.clearTimer();
    this.open();
  }

  private open(): void {
    let socket: WebSocketLike;
    try {
      socket = this.options.createSocket(this.options.url());
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      // Só zera o backoff se a conexão ficar de pé (o servidor pode aceitar e fechar logo).
      this.clearStableTimer();
      this.stableTimer = setTimeout(() => {
        this.stableTimer = null;
        this.attempt = 0;
      }, this.options.stableMs ?? STABLE_MS);
      this.setStatus('open');
      for (const channelId of this.wanted) this.sendIfOpen({ type: 'subscribe', channelId });
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket || typeof event.data !== 'string') return;
      const parsed = this.options.parseEvent(event.data);
      if (parsed) this.dispatch(parsed);
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return; // uma conexão antiga, já substituída
      this.socket = null;
      this.clearStableTimer();
      if (this.stopped) return;
      if (FATAL_CLOSE_CODES.includes(event.code)) {
        this.setStatus('failed');
        return;
      }
      this.scheduleReconnect();
    };
    // O navegador sempre fecha depois de um erro: o onclose cuida de reconectar.
    socket.onerror = () => undefined;
  }

  private scheduleReconnect(): void {
    this.setStatus('reconnecting');
    const delay = this.options.backoff(this.attempt);
    this.attempt += 1;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.stopped) this.open();
    }, delay);
  }

  private clearStableTimer(): void {
    if (this.stableTimer !== null) clearTimeout(this.stableTimer);
    this.stableTimer = null;
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private sendIfOpen(frame: { type: string; channelId: string }): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WS_OPEN) return;
    try {
      socket.send(JSON.stringify(frame));
    } catch {
      // Caiu entre a checagem e o envio: o onclose reconecta e assina de novo.
    }
  }

  private dispatch(event: ChatServerEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch (error) {
        // Um ouvinte com defeito não pode impedir os outros de receber o evento.
        console.error('[Velt] erro num ouvinte do chat:', error);
      }
    }
  }

  private setStatus(status: ChatSocketStatus): void {
    if (this.currentStatus === status) return;
    this.currentStatus = status;
    this.options.onStatus?.(status);
  }
}

function detach(socket: WebSocketLike): void {
  socket.onopen = null;
  socket.onmessage = null;
  socket.onclose = null;
  socket.onerror = null;
}
