// client/src/services/roomSwitch.ts
//
// Troca de sala na MESMA conexão WebSocket (protocol.md, "Troca de canal").
// Sem React, sem enums e sem imports: testável com `node --test`. O
// useSignaling cria uma instância e liga os eventos do socket a ela.
//
// O que a classe sabe:
// - em que sala o servidor acha que estamos (`room`): muda no instante do
//   pedido, não na resposta, e por isso mensagens de outra sala (já na fila
//   quando pedimos) são descartadas por `accepts`;
// - se há uma troca esperando o aviso de conclusão, e por quanto tempo;
// - se o servidor entende `channel_switch`. Um servidor antigo fecha a conexão
//   com 4003 ao receber o pedido: lembramos disso e passamos a reconectar.

/** Mesmo valor de MessageType.ChannelSwitch (types/protocol.ts); tests/roomSwitch.test.ts confere. */
export const CHANNEL_SWITCH_TYPE = 'channel_switch';

/** Código de fechamento "protocolo inválido" (CloseCode.InvalidProtocol). */
const CLOSE_INVALID_PROTOCOL = 4003;

/** Sem o aviso de conclusão nesse tempo, abandona a troca e reconecta do zero. */
export const SWITCH_ACK_TIMEOUT_MS = 3_000;

export interface SwitchTimers {
  set: (callback: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

export interface RoomSwitcherDeps {
  timers: SwitchTimers;
  /** Relógio monotônico em ms (performance.now). */
  now: () => number;
  /** Escreve um frame no socket aberto. false = não foi possível. */
  send: (frame: string) => boolean;
  /** Há (ou deixou de haver) uma troca esperando conclusão. */
  onSwitching: (switching: boolean) => void;
  /**
   * Uma sessão nova começa na sala de destino: quem guarda estado da sala
   * (conexões P2P, chat) deve zerá-lo. Chamado antes de o pedido sair.
   */
  onRoomChange: () => void;
  /** Sem aviso a tempo: abrir um socket novo na sala atual. */
  onGiveUp: () => void;
}

/** O mínimo que o switcher lê de uma mensagem do servidor. */
export interface IncomingSwitchMessage {
  type: string;
  room: string;
  sender: string;
}

export type SwitchRequestResult =
  /** Pedido enviado: aguardar o aviso de conclusão. */
  | 'sent'
  /** Nada a fazer (já está na sala, ou o socket não está aberto: a conexão em curso usa a sala certa). */
  | 'none'
  /** O socket atual não serve (servidor sem suporte, envio falhou): reconectar já. */
  | 'reconnect';

export type SwitchCloseOutcome =
  /** Fechamento comum: seguir a lógica normal de reconexão. */
  | 'normal'
  /** O servidor não conhece channel_switch: reconectar já, na sala nova. */
  | 'unsupported';

/** O servidor só remove espaços das pontas da sala (protocol.md). */
export function normalizeRoom(room: string): string {
  return room.trim();
}

export class RoomSwitcher {
  private readonly deps: RoomSwitcherDeps;
  private readonly ackTimeoutMs: number;
  private serverRoom = '';
  private pending: { startedAt: number } | null = null;
  private timer: unknown = null;
  private supported = true;

  constructor(deps: RoomSwitcherDeps, ackTimeoutMs: number = SWITCH_ACK_TIMEOUT_MS) {
    this.deps = deps;
    this.ackTimeoutMs = ackTimeoutMs;
  }

  /** Sala em que o servidor tem esta conexão (já a de destino, durante uma troca). */
  get room(): string {
    return this.serverRoom;
  }

  get switching(): boolean {
    return this.pending !== null;
  }

  /** Um socket novo vai entrar em `room` pela URL de conexão. */
  attach(room: string): void {
    this.abandonPending();
    this.serverRoom = normalizeRoom(room);
  }

  /** O socket acabou (fechado ou desmontado). */
  detach(): void {
    this.abandonPending();
  }

  /**
   * Pede ao servidor para mover a conexão aberta para `room`.
   * `socketOpen` false = não há socket aberto: o `attach` da próxima conexão
   * já usará a sala certa. `selfId` é o id desta conexão (campo `sender`).
   */
  request(room: string, password: string, socketOpen: boolean, selfId: string): SwitchRequestResult {
    const target = normalizeRoom(room);
    if (target === this.serverRoom || !socketOpen) return 'none';
    if (!this.supported) return 'reconnect';

    const frame = JSON.stringify({
      type: CHANNEL_SWITCH_TYPE,
      // O servidor sobrescreve room e sender com a identidade da conexão.
      room: this.serverRoom,
      sender: selfId,
      payload: password === '' ? { to: target } : { to: target, password },
    });

    // Daqui em diante só a sala nova vale; o resto da sala antiga é descartado.
    this.serverRoom = target;
    this.clearTimer();
    this.pending = { startedAt: this.deps.now() };
    this.timer = this.deps.timers.set(() => this.giveUp(), this.ackTimeoutMs);
    this.deps.onSwitching(true);
    this.deps.onRoomChange();

    if (!this.deps.send(frame)) {
      this.abandonPending();
      return 'reconnect';
    }
    return 'sent';
  }

  /**
   * O aviso de conclusão (channel_switch com o nosso id, na sala de destino)?
   * Retorna o tempo da troca em ms, ou null se a mensagem não é o aviso. O
   * aviso é consumido aqui; não deve ir para os outros ouvintes.
   */
  handleAck(message: IncomingSwitchMessage, selfId: string): number | null {
    if (message.type !== CHANNEL_SWITCH_TYPE || message.sender !== selfId || message.room !== this.serverRoom) {
      return null;
    }
    const startedAt = this.pending?.startedAt ?? this.deps.now();
    this.abandonPending();
    return Math.max(0, this.deps.now() - startedAt);
  }

  /** Mensagem da sala atual? As de outra sala já estavam na fila quando pedimos a troca. */
  accepts(message: IncomingSwitchMessage): boolean {
    return message.room === this.serverRoom;
  }

  /** O socket fechou com `code`. */
  handleClose(code: number): SwitchCloseOutcome {
    const wasPending = this.pending !== null;
    this.abandonPending();
    if (wasPending && code === CLOSE_INVALID_PROTOCOL) {
      this.supported = false;
      return 'unsupported';
    }
    return 'normal';
  }

  private giveUp(): void {
    this.timer = null;
    if (!this.pending) return;
    this.abandonPending();
    this.deps.onGiveUp();
  }

  private abandonPending(): void {
    this.clearTimer();
    if (this.pending) {
      this.pending = null;
      this.deps.onSwitching(false);
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      this.deps.timers.clear(this.timer);
      this.timer = null;
    }
  }
}
