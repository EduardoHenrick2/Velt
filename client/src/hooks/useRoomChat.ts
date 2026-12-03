// client/src/hooks/useRoomChat.ts
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { ChatSession, type ChatSnapshot, type SendResult } from '@/services/chat';
import { useVeltCallStore } from '@/store/useVeltCallStore';
import { MessageType } from '@/types/protocol';
import type { SignalingApi } from './useSignaling';

export interface RoomChatApi extends ChatSnapshot {
  send: (text: string) => SendResult;
  retry: (id: string) => SendResult;
  discard: (id: string) => void;
  /** Painel aberto + rolado até o fim + aba visível. Zera as não lidas. */
  setViewing: (viewing: boolean) => void;
}

/**
 * Chat da sala sobre a conexão de sinalização existente (tipo `chat` do
 * protocol.md). Toda a regra fica em services/chat.ts; aqui só se liga a
 * sessão aos eventos do useSignaling.
 *
 * Só envia com o socket aberto: offline, a mensagem fica na fila da sessão
 * (que respeita o limite de taxa ao reconectar), e não na fila do
 * useSignaling (que despejaria tudo de uma vez e o servidor descartaria o
 * excesso em silêncio).
 */
export function useRoomChat(signaling: SignalingApi): RoomChatApi {
  const { sendSignal, subscribe, subscribeOpen, subscribeSwitch, connectionStatus } = signaling;

  const sendRef = useRef(sendSignal);
  sendRef.current = sendSignal;

  const [session] = useState(
    () =>
      new ChatSession({
        transport: { send: (payload) => sendRef.current({ type: MessageType.Chat, payload }) },
        // Entradas e saídas viram aviso fora do painel (CallToast no App): a sala
        // fica oculta quando a chamada está minimizada.
        onParticipantEvent: ({ kind, userId, name }) =>
          useVeltCallStore.getState().pushCallNotice({ kind, userId, name, channelId: null }),
      }),
  );

  useEffect(() => () => session.dispose(), [session]);

  // Síncrono no `open`, antes de qualquer mensagem da conexão nova.
  useEffect(() => subscribeOpen(() => session.handleOpen()), [subscribeOpen, session]);

  // Troca de canal na mesma conexão: o chat é da sala, então recomeça.
  useEffect(() => subscribeSwitch(() => session.handleRoomSwitch()), [subscribeSwitch, session]);

  useEffect(
    () =>
      subscribe((message) => {
        switch (message.type) {
          case MessageType.Chat:
            session.handleChat(message.sender, message.payload.message);
            break;
          case MessageType.UserJoined:
            session.handleUserJoined(message.payload.userId, message.payload.nickname);
            break;
          case MessageType.UserLeft:
            session.handleUserLeft(message.payload.userId);
            break;
          default:
            break;
        }
      }),
    [subscribe, session],
  );

  useEffect(() => {
    if (connectionStatus === 'rejected') session.handleClosed();
    else if (connectionStatus === 'reconnecting' || connectionStatus === 'closed') session.handleConnectionLost();
  }, [connectionStatus, session]);

  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);

  const send = useCallback((text: string) => session.send(text), [session]);
  const retry = useCallback((id: string) => session.retry(id), [session]);
  const discard = useCallback((id: string) => session.discard(id), [session]);
  const setViewing = useCallback((viewing: boolean) => session.setViewing(viewing), [session]);

  return useMemo(
    () => ({ ...snapshot, send, retry, discard, setViewing }),
    [snapshot, send, retry, discard, setViewing],
  );
}
