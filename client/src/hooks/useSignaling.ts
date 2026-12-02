// client/src/hooks/useSignaling.ts
import { debugLog } from '@/lib/debugLog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { tokenUserId } from '@/services/authSession';
import { RoomSwitcher } from '@/services/roomSwitch';
import { buildSignalingUrl, redactSignalingUrl } from '@/services/signalingUrl';
import { SIGNALING_BASE_URL } from '@/services/webrtcConfig';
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
  | 'closed' // desmontado ou desabilitado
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
}

// Mantido exportado daqui por compatibilidade; a implementação mora em services/signalingUrl.ts.
export { buildSignalingUrl };

/** 1s, 2s, 4s, 8s, 16s, 30s, 30s... */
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
 * - Reconecta com backoff exponencial (reseta ao conectar).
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

  const socketRef = useRef<WebSocket | null>(null);
  const queueRef = useRef<string[]>([]);
  const listenersRef = useRef<Set<SignalListener>>(new Set());
  const openListenersRef = useRef<Set<OpenListener>>(new Set());
  const switchListenersRef = useRef<Set<SwitchListener>>(new Set());
  const [isSwitching, setIsSwitching] = useState(false);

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
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    // O próximo fechamento deve reconectar já, sem backoff (troca de sala sem resposta).
    let reconnectAtOnce = false;

    const connect = (): void => {
      if (disposed) return;
      setConnectionStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      // Anônimo: sessão nova, id novo, antes de qualquer mensagem desta conexão.
      // Com conta: o id é o da conta, o mesmo que o servidor usa como `sender`.
      // Reconectar com ele é seguro: o servidor troca a conexão antiga pela nova.
      const sessionId = (token !== '' ? tokenUserId(token) : null) ?? newSessionUserId();
      userIdRef.current = sessionId;
      setUserId(sessionId);

      // A sala é a mais recente: pode ter mudado desde a última tentativa.
      const url = buildSignalingUrl(baseUrl, roomRef.current, sessionId, nickname, password, token);
      if (import.meta.env.DEV) {
        debugLog(`[Velt] Signaling: connecting (attempt ${attempt + 1}) ${redactSignalingUrl(url)}`);
      }
      const socket = new WebSocket(url);
      socketRef.current = socket;
      switcher.attach(roomRef.current);

      socket.onopen = () => {
        if (disposed || socketRef.current !== socket) return;
        attempt = 0;
        setCloseCode(null);
        setConnectionStatus('connected');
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
        if (disposed) return;
        if (unsupported) {
          console.warn('[Velt] Signaling: server has no channel_switch, reconnecting to switch rooms');
          reconnectAtOnce = true;
        } else {
          setCloseCode(event.code);
          callbacksRef.current.onClose?.(event.code, event.reason);
        }

        if (!reconnectAtOnce && isFatalCloseCode(event.code)) {
          setConnectionStatus('rejected');
          return;
        }

        const delay = reconnectAtOnce ? 0 : backoffDelay(attempt);
        reconnectAtOnce = false;
        attempt += 1;
        setConnectionStatus('reconnecting');
        debugLog(`[Velt] Signaling: reconnecting in ${delay}ms`);
        retryTimer = setTimeout(connect, delay);
      };
    };

    // Troca de sala sem resposta, ou servidor sem suporte: socket novo, sem backoff.
    reconnectNowRef.current = () => {
      const socket = socketRef.current;
      if (disposed || !socket) return;
      reconnectAtOnce = true;
      socket.close(4000, 'room switch');
    };

    connect();

    return () => {
      disposed = true;
      reconnectNowRef.current = null;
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
    };
  }, [enabled, baseUrl, nickname, password, token, switcher]);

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
    ],
  );
}
