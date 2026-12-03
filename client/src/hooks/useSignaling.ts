// client/src/hooks/useSignaling.ts
import { debugLog } from '@/lib/debugLog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { tokenUserId } from '@/services/authSession';
import { CALL_MAX_ATTEMPTS, ReconnectTracker } from '@/services/reconnectPolicy';
import { RoomSwitcher } from '@/services/roomSwitch';
import { buildSignalingUrl, redactSignalingUrl } from '@/services/signalingUrl';
import { SIGNALING_BASE_URL } from '@/services/webrtcConfig';
import { useVeltCallStore, type CallConnection } from '@/store/useVeltCallStore';
import {
  isFatalCloseCode,
  MessageType,
  parseSignalMessage,
  type OutgoingSignal,
  type SignalMessage,
} from '@/types/protocol';

export type SignalingStatus =
  | 'connecting' // primeira tentativa
  | 'connected'
  | 'reconnecting' // aguardando backoff ou tentando de novo
  | 'closed' // desmontado, desabilitado ou tentativas esgotadas (ver reconnectFailed)
  | 'rejected'; // servidor recusou (4001 a 4006): não reconecta

const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;
const MAX_QUEUE_SIZE = 100;

export type SignalListener = (message: SignalMessage) => void;

export type OpenListener = () => void;

/** Chamado quando a conexão passa para outra sala (troca em linha), antes de o pedido sair. */
export type SwitchListener = () => void;

export interface UseSignalingProps {
  room: string;
  nickname: string;
  /**
   * Senha da sala (protocol.md, "Senha da sala"). Vazia ou ausente = sala
   * aberta. Reenviada em cada reconexão; nunca aparece nos logs.
   */
  password?: string;
  /**
   * JWT da conta (protocol.md, "Autenticação"). Com ele, o servidor identifica
   * quem conecta e usa o id da conta como `userId` na sala (o `sub` do token).
   * Sem ele, a conexão é anônima, com um `userId` aleatório por conexão.
   */
  token?: string;
  /** Desliga a conexão sem desmontar o componente. Padrão: true. */
  enabled?: boolean;
  /** Base do servidor (ws://host:porta). Padrão: VITE_SIGNALING_URL (ver webrtcConfig.ts). */
  baseUrl?: string;
  onMessage?: SignalListener;
  onOpen?: () => void;
  onClose?: (code: number, reason: string) => void;
  onError?: (event: Event) => void;
}

export interface SignalingApi {
  /**
   * Identidade da conexão atual (o servidor sobrescreve `sender` com ela).
   * Muda a cada (re)conexão: cada conexão é uma sessão nova no servidor.
   */
  userId: string;
  /** Lê a identidade atual sem depender de re-render (para handlers de rede). */
  getUserId: () => string;
  /**
   * Envia uma mensagem. Se o socket não estiver aberto, só o chat é enfileirado
   * para a próxima conexão; offer/answer/candidate pertencem à sessão atual e
   * são descartados (retorna false). Também retorna false sem `target`.
   */
  sendSignal: (signal: OutgoingSignal) => boolean;
  /** Registra um listener de mensagens válidas. Retorna a função de cancelamento. */
  subscribe: (listener: SignalListener) => () => void;
  isConnected: boolean;
  connectionStatus: SignalingStatus;
  /**
   * Registra um listener chamado de forma síncrona a cada conexão aberta, antes
   * de qualquer mensagem dessa conexão. Retorna a função de cancelamento.
   */
  subscribeOpen: (listener: OpenListener) => () => void;
  /**
   * Registra um listener chamado quando a conexão ABERTA passa para outra sala
   * (troca em linha, sem reconectar). Quem guarda estado da sala (conexões P2P,
   * chat) deve zerá-lo: o que vier depois é da sala nova. Se o servidor não
   * suportar a troca em linha, o hook reconecta e vale subscribeOpen.
   */
  subscribeSwitch: (listener: SwitchListener) => () => void;
  /** Há uma troca de sala esperando a confirmação do servidor. */
  isSwitching: boolean;
  /** Último código de fechamento recebido, se houver. */
  closeCode: number | null;
  /** Tentativa de reconexão em curso (1-based); 0 = conectado ou primeira conexão. */
  reconnectAttempt: number;
  maxReconnectAttempts: number;
  /** As tentativas acabaram (status 'closed'): só volta com reconnect(). */
  reconnectFailed: boolean;
  /** Recomeça as tentativas já (botão "Reconectar"). */
  reconnect: () => void;
}

// Mantido exportado daqui por compatibilidade; a implementação mora em services/signalingUrl.ts.
export { buildSignalingUrl };

/**
 * 1s, 2s, 4s, 8s, 16s, 30s, 30s... sem jitter. Mantido por compatibilidade; a
 * reconexão usa services/reconnectPolicy.ts (jitter, piso de 2s, limite de 5).
 */
export function backoffDelay(attempt: number): number {
  return Math.min(BACKOFF_BASE_MS * 2 ** attempt, BACKOFF_MAX_MS);
}

/** Identidade nova para uma conexão. UUID aleatório: não dá para adivinhar nem reaproveitar. */
export function newSessionUserId(): string {
  return crypto.randomUUID();
}

/** Só o chat sobrevive a uma reconexão; a sinalização WebRTC é da sessão em que foi criada. */
function isQueueable(signal: OutgoingSignal): boolean {
  return signal.type === MessageType.Chat;
}

/**
 * Conexão WebSocket com o servidor de sinalização Velt.
 *
 * - Cada tentativa de conexão usa um `userId` novo. O servidor pode levar até
 *   60 s (ping/pong) para perceber que a conexão anterior caiu; com o mesmo id,
 *   a reconexão seria recusada com 4002 e o usuário ficaria preso.
 * - Reconecta com backoff exponencial com jitter (services/reconnectPolicy.ts):
 *   a contagem só zera depois de 10 s conectado, há piso de 2 s entre tentativas
 *   e, depois de 5 tentativas sem sucesso, para e espera reconnect().
 * - A rede voltou (`online`): tenta já, sem esperar o backoff.
 * - Enquanto offline, enfileira só chat; sinalização WebRTC antiga é descartada.
 * - Não reconecta quando o servidor recusa a entrada (4001/4002/4003/4004).
 * - Envia a senha da sala (se houver) e o token da conta em toda conexão; os logs mostram `***`.
 * - Não reconecta com 4005 (token recusado) nem 4006 (outra conexão da conta tomou o lugar).
 * - Fecha o socket e limpa timers ao desmontar.
 * - Trocar `room` com o socket aberto NÃO reconecta: pede ao servidor para mover a
 *   mesma conexão (channel_switch, protocol.md) e descarta o que ainda chegar da
 *   sala antiga. Sem socket aberto, a próxima conexão já entra na sala nova. Se o
 *   servidor não confirmar a tempo, ou não entender o pedido (4003), abre um
 *   socket novo na sala nova.
 *
 * Os callbacks são lidos por ref: trocar uma função inline não reconecta.
 */
export function useSignaling({
  room,
  nickname,
  password = '',
  token = '',
  enabled = true,
  baseUrl = SIGNALING_BASE_URL,
  onMessage,
  onOpen,
  onClose,
  onError,
}: UseSignalingProps): SignalingApi {
  const [connectionStatus, setConnectionStatus] = useState<SignalingStatus>('closed');
  const [closeCode, setCloseCode] = useState<number | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [reconnectFailed, setReconnectFailed] = useState(false);

  const socketRef = useRef<WebSocket | null>(null);
  const queueRef = useRef<string[]>([]);
  const listenersRef = useRef<Set<SignalListener>>(new Set());
  const openListenersRef = useRef<Set<OpenListener>>(new Set());
  const switchListenersRef = useRef<Set<SwitchListener>>(new Set());
  const [isSwitching, setIsSwitching] = useState(false);

  // O token é lido por ref a cada (re)conexão: a renovação da sessão troca o
  // token a cada ~12 min e não pode derrubar a chamada. Só trocar de conta
  // (outro `sub`) reconecta. Uma conexão aberta continua valendo depois que o
  // token vence (o servidor só confere no handshake).
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const account = token !== '' ? (tokenUserId(token) ?? token) : '';

  const callbacksRef = useRef({ onMessage, onOpen, onClose, onError });
  useEffect(() => {
    callbacksRef.current = { onMessage, onOpen, onClose, onError };
  });

  // A identidade muda a cada conexão. O ref é a fonte da verdade para quem
  // envia/recebe mensagens; o estado só serve para a UI re-renderizar.
  const [userId, setUserId] = useState<string>(newSessionUserId);
  const userIdRef = useRef(userId);
  const roomRef = useRef(room);
  roomRef.current = room;
  const passwordRef = useRef(password);
  passwordRef.current = password;
  // Fecha o socket atual e reconecta na hora, sem esperar o backoff. Definido pelo efeito de conexão.
  const reconnectNowRef = useRef<(() => void) | null>(null);
  // Recomeça a contagem e tenta já (botão "Reconectar" ou rede voltou). Definido pelo efeito de conexão.
  const retryNowRef = useRef<(() => void) | null>(null);

  // A troca de sala em linha (services/roomSwitch.ts). Criado uma vez; só usa refs.
  const [switcher] = useState(
    () =>
      new RoomSwitcher({
        timers: {
          set: (callback, ms) => window.setTimeout(callback, ms),
          clear: (handle) => window.clearTimeout(handle as number),
        },
        now: () => performance.now(),
        send: (frame) => {
          const socket = socketRef.current;
          if (!socket || socket.readyState !== WebSocket.OPEN) return false;
          socket.send(frame);
          return true;
        },
        onSwitching: setIsSwitching,
        onRoomChange: () => {
          for (const listener of [...switchListenersRef.current]) {
            try {
              listener();
            } catch (error) {
              console.error('[Velt] Signaling: switch listener threw', error);
            }
          }
        },
        onGiveUp: () => {
          console.warn('[Velt] Signaling: room switch not confirmed in time, reconnecting');
          reconnectNowRef.current?.();
        },
      }),
  );

  useEffect(() => {
    if (!enabled) {
      setConnectionStatus('closed');
      return;
    }

    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    // O próximo fechamento deve reconectar já, sem backoff (troca de sala sem resposta).
    let reconnectAtOnce = false;
    const tracker = new ReconnectTracker({
      now: () => Date.now(),
      timers: {
        set: (callback, ms) => setTimeout(callback, ms),
        clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      },
      maxAttempts: CALL_MAX_ATTEMPTS,
      isFatal: isFatalCloseCode,
    });

    // Estado local (para quem usa o hook) + store (indicador de status da UI).
    let lastStatus: CallConnection['status'] = 'idle';
    const publish = (status: CallConnection['status'], attempt: number, nextRetryAt: number | null): void => {
      lastStatus = status;
      setReconnectAttempt(attempt);
      setReconnectFailed(status === 'failed');
      setConnectionStatus(status === 'failed' || status === 'idle' ? 'closed' : status);
      useVeltCallStore.getState().setConnection({ status, attempt, maxAttempts: CALL_MAX_ATTEMPTS, nextRetryAt });
    };

    const schedule = (delay: number): void => {
      if (retryTimer !== null) clearTimeout(retryTimer);
      debugLog(`[Velt] Signaling: reconnecting in ${delay}ms`);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        connect();
      }, delay);
    };

    const connect = (): void => {
      if (disposed) return;
      const attempt = tracker.attempt;
      publish(attempt === 0 ? 'connecting' : 'reconnecting', attempt, null);
      tracker.markAttemptStart();

      // Anônimo: sessão nova, id novo, antes de qualquer mensagem desta conexão.
      // Com conta: o id é o da conta, o mesmo que o servidor usa como `sender`.
      // Reconectar com ele é seguro: o servidor troca a conexão antiga pela nova.
      const currentToken = tokenRef.current;
      const sessionId = (currentToken !== '' ? tokenUserId(currentToken) : null) ?? newSessionUserId();
      userIdRef.current = sessionId;
      setUserId(sessionId);

      // A sala é a mais recente: pode ter mudado desde a última tentativa.
      const url = buildSignalingUrl(baseUrl, roomRef.current, sessionId, nickname, password, currentToken);
      if (import.meta.env.DEV) {
        debugLog(`[Velt] Signaling: connecting (attempt ${attempt + 1}) ${redactSignalingUrl(url)}`);
      }
      const socket = new WebSocket(url);
      socketRef.current = socket;
      switcher.attach(roomRef.current);

      socket.onopen = () => {
        if (disposed || socketRef.current !== socket) return;
        // Não zera a contagem aqui: só depois de a conexão ficar estável (o
        // servidor pode aceitar e fechar logo em seguida com 1011/1013).
        tracker.markOpen();
        setCloseCode(null);
        publish('connected', 0, null);
        debugLog('[Velt] Signaling: connected');

        // Drena a fila acumulada enquanto estava offline.
        const pending = queueRef.current;
        queueRef.current = [];
        if (pending.length > 0) {
          debugLog(`[Velt] Signaling: flushing ${pending.length} queued message(s)`);
        }
        for (const frame of pending) socket.send(frame);

        for (const listener of [...openListenersRef.current]) {
          try {
            listener();
          } catch (error) {
            console.error('[Velt] Signaling: open listener threw', error);
          }
        }
        callbacksRef.current.onOpen?.();

        // A sala mudou enquanto o socket abria (a URL já tinha a antiga): move agora.
        if (switcher.request(roomRef.current, passwordRef.current, true, userIdRef.current) === 'reconnect') {
          reconnectNowRef.current?.();
        }
      };

      socket.onmessage = (event: MessageEvent<unknown>) => {
        if (socketRef.current !== socket) return;
        if (typeof event.data !== 'string') {
          console.warn('[Velt] Signaling: ignoring non-text frame');
          return;
        }
        const message = parseSignalMessage(event.data);
        if (!message) {
          // Só o tamanho: o frame pode trazer texto de chat de outra pessoa.
          console.warn(`[Velt] Signaling: dropped invalid message (${event.data.length} chars)`);
          return;
        }
        // Aviso de que o servidor concluiu a nossa troca de sala: consumido aqui.
        const switchMs = switcher.handleAck(message, userIdRef.current);
        if (switchMs !== null) {
          debugLog(`[Velt] Signaling: room switch confirmed in ${Math.round(switchMs)}ms`);
          return;
        }
        // Sobra da sala antiga que já estava na fila quando pedimos a troca.
        if (!switcher.accepts(message)) {
          debugLog(`[Velt] Signaling: dropped ${message.type} from a previous room`);
          return;
        }
        callbacksRef.current.onMessage?.(message);
        // Copia: um listener pode se cancelar durante a iteração.
        for (const listener of [...listenersRef.current]) {
          try {
            listener(message);
          } catch (error) {
            console.error('[Velt] Signaling: listener threw', error);
          }
        }
      };

      socket.onerror = (event) => {
        if (socketRef.current !== socket) return;
        console.warn('[Velt] Signaling: socket error');
        callbacksRef.current.onError?.(event);
      };

      socket.onclose = (event) => {
        if (socketRef.current !== socket) return; // socket antigo ou já descartado
        socketRef.current = null;
        debugLog(`[Velt] Signaling: closed code=${event.code} reason="${event.reason}"`);
        // 4003 logo após um pedido de troca = servidor antigo, sem channel_switch.
        const unsupported = switcher.handleClose(event.code) === 'unsupported';
        if (disposed) {
          tracker.dispose();
          return;
        }
        if (unsupported) {
          console.warn('[Velt] Signaling: server has no channel_switch, reconnecting to switch rooms');
          reconnectAtOnce = true;
        } else {
          setCloseCode(event.code);
          callbacksRef.current.onClose?.(event.code, event.reason);
        }

        // Reconexão pedida (troca de sala): não conta como tentativa, só respeita o piso de 2 s.
        if (reconnectAtOnce) {
          reconnectAtOnce = false;
          tracker.dispose();
          const delay = tracker.immediateDelay();
          publish(tracker.attempt === 0 ? 'connecting' : 'reconnecting', tracker.attempt, Date.now() + delay);
          schedule(delay);
          return;
        }

        const decision = tracker.markClose(event.code);
        if (decision.kind === 'fatal') {
          publish('rejected', 0, null);
          return;
        }
        if (decision.kind === 'failed') {
          console.warn(`[Velt] Signaling: gave up after ${decision.attempt} attempts`);
          publish('failed', decision.attempt, null);
          return;
        }
        publish('reconnecting', decision.attempt, Date.now() + decision.delayMs);
        schedule(decision.delayMs);
      };
    };

    // Troca de sala sem resposta, ou servidor sem suporte: socket novo, sem backoff.
    reconnectNowRef.current = () => {
      const socket = socketRef.current;
      if (disposed || !socket) return;
      reconnectAtOnce = true;
      socket.close(4000, 'room switch');
    };

    // "Reconectar" ou rede de volta: recomeça a contagem e tenta já (respeitando o piso).
    // Só age sem socket (esperando o backoff ou desistido) e se a entrada não foi recusada.
    retryNowRef.current = () => {
      if (disposed || socketRef.current !== null) return;
      if (lastStatus === 'rejected') return;
      tracker.reset();
      const delay = tracker.immediateDelay();
      publish('reconnecting', 1, Date.now() + delay);
      schedule(delay);
    };

    const onOnline = (): void => retryNowRef.current?.();
    window.addEventListener('online', onOnline);

    connect();

    return () => {
      disposed = true;
      window.removeEventListener('online', onOnline);
      reconnectNowRef.current = null;
      retryNowRef.current = null;
      tracker.dispose();
      switcher.detach();
      if (retryTimer !== null) clearTimeout(retryTimer);
      const socket = socketRef.current;
      socketRef.current = null;
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.close();
      }
      queueRef.current = [];
      setConnectionStatus('closed');
      setReconnectAttempt(0);
      setReconnectFailed(false);
      useVeltCallStore.getState().setConnection({ status: 'idle', attempt: 0, maxAttempts: 0, nextRetryAt: null });
    };
  }, [enabled, baseUrl, nickname, password, account, switcher]);

  // Botão "Reconectar" em qualquer lugar da UI (via store): recomeça as tentativas.
  useEffect(
    () =>
      useVeltCallStore.subscribe((state, previous) => {
        if (state.reconnectNonce !== previous.reconnectNonce) retryNowRef.current?.();
      }),
    [],
  );

  const reconnect = useCallback((): void => retryNowRef.current?.(), []);

  // Sala nova com a conexão aberta: move a mesma conexão (sem reconectar). Sem
  // conexão aberta, a tentativa em curso (ou a próxima) já usa a sala mais recente.
  useEffect(() => {
    if (!enabled) return;
    const socket = socketRef.current;
    const open = socket !== null && socket.readyState === WebSocket.OPEN;
    if (switcher.request(room, passwordRef.current, open, userIdRef.current) === 'reconnect') {
      reconnectNowRef.current?.();
    }
  }, [room, enabled, switcher]);

  const getUserId = useCallback((): string => userIdRef.current, []);

  const sendSignal = useCallback((signal: OutgoingSignal): boolean => {
    // Contrato: offer/answer/candidate nunca saem sem target.
    if (
      (signal.type === MessageType.Offer ||
      signal.type === MessageType.Answer ||
      signal.type === MessageType.Candidate) &&
      !signal.target
    ) {
      console.error(`[Velt] Signaling: refusing to send ${signal.type} without target`);
      return false;
    }

    const frame = JSON.stringify({
      ...signal,
      room: roomRef.current,
      sender: userIdRef.current,
    });

    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(frame);
      return true;
    }

    // CONNECTING, CLOSING ou CLOSED. A próxima conexão é outra sessão: os peers
    // atuais serão descartados e renegociados, então offer/answer/candidate
    // antigos só causariam colisões do outro lado.
    if (!isQueueable(signal)) {
      console.warn(`[Velt] Signaling: offline, dropped ${signal.type}`);
      return false;
    }
    if (queueRef.current.length >= MAX_QUEUE_SIZE) {
      queueRef.current.shift(); // descarta a mais antiga
      console.warn('[Velt] Signaling: queue full, dropped oldest message');
    }
    queueRef.current.push(frame);
    return true;
  }, []);

  const subscribe = useCallback((listener: SignalListener): (() => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const subscribeOpen = useCallback((listener: OpenListener): (() => void) => {
    openListenersRef.current.add(listener);
    return () => {
      openListenersRef.current.delete(listener);
    };
  }, []);

  const subscribeSwitch = useCallback((listener: SwitchListener): (() => void) => {
    switchListenersRef.current.add(listener);
    return () => {
      switchListenersRef.current.delete(listener);
    };
  }, []);

  return useMemo(
    () => ({
      userId,
      getUserId,
      sendSignal,
      subscribe,
      subscribeOpen,
      subscribeSwitch,
      isSwitching,
      isConnected: connectionStatus === 'connected',
      connectionStatus,
      closeCode,
      reconnectAttempt,
      maxReconnectAttempts: CALL_MAX_ATTEMPTS,
      reconnectFailed,
      reconnect,
    }),
    [
      userId,
      getUserId,
      sendSignal,
      subscribe,
      subscribeOpen,
      subscribeSwitch,
      isSwitching,
      connectionStatus,
      closeCode,
      reconnectAttempt,
      reconnectFailed,
      reconnect,
    ],
  );
}
