// client/src/hooks/useSignaling.ts
import { debugLog } from '@/lib/debugLog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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
  | 'rejected'; // servidor recusou (4001/4002/4003/4004): não reconecta

const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;
const MAX_QUEUE_SIZE = 100;

export type SignalListener = (message: SignalMessage) => void;

export type OpenListener = () => void;

export interface UseSignalingProps {
  room: string;
  nickname: string;
  /**
   * Senha da sala (protocol.md, "Senha da sala"). Vazia ou ausente = sala
   * aberta. Reenviada em cada reconexão; nunca aparece nos logs.
   */
  password?: string;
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
 * - Envia a senha da sala (se houver) em toda conexão; os logs mostram `***`.
 * - Fecha o socket e limpa timers ao desmontar.
 *
 * Os callbacks são lidos por ref: trocar uma função inline não reconecta.
 */
export function useSignaling({
  room,
  nickname,
  password = '',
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

  useEffect(() => {
    if (!enabled) {
      setConnectionStatus('closed');
      return;
    }

    let disposed = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = (): void => {
      if (disposed) return;
      setConnectionStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      // Sessão nova: id novo, antes de qualquer mensagem desta conexão.
      const sessionId = newSessionUserId();
      userIdRef.current = sessionId;
      setUserId(sessionId);

      const url = buildSignalingUrl(baseUrl, room, sessionId, nickname, password);
      if (import.meta.env.DEV) {
        debugLog(`[Velt] Signaling: connecting (attempt ${attempt + 1}) ${redactSignalingUrl(url)}`);
      }
      const socket = new WebSocket(url);
      socketRef.current = socket;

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
        setCloseCode(event.code);
        callbacksRef.current.onClose?.(event.code, event.reason);
        if (disposed) return;

        if (isFatalCloseCode(event.code)) {
          setConnectionStatus('rejected');
          return;
        }

        const delay = backoffDelay(attempt);
        attempt += 1;
        setConnectionStatus('reconnecting');
        debugLog(`[Velt] Signaling: reconnecting in ${delay}ms`);
        retryTimer = setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      disposed = true;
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
  }, [enabled, baseUrl, room, nickname, password]);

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

  return useMemo(
    () => ({
      userId,
      getUserId,
      sendSignal,
      subscribe,
      subscribeOpen,
      isConnected: connectionStatus === 'connected',
      connectionStatus,
      closeCode,
    }),
    [userId, getUserId, sendSignal, subscribe, subscribeOpen, connectionStatus, closeCode],
  );
}
