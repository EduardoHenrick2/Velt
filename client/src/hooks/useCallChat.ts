// client/src/hooks/useCallChat.ts
//
// Chat do painel da chamada (T7). Com conta: mensagens salvas no canal de voz
// (useVeltChatSocket + useVeltChannelMessages, channelId = sala da chamada),
// mais as linhas locais de entrada/saída do useRoomChat. Sem conta: só o
// useRoomChat (efêmero, pela sinalização). A saída tem o formato do
// RoomChatApi, então o painel (ChatMessageList/ChatComposer) não muda.
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  callChatMode,
  callChatProblem,
  countUnread,
  latestMessageAt,
  mergeCallEntries,
  type CallChatMode,
  type CallChatProblem,
} from '@/services/callChatAdapter';
import { ERRORS } from '@/copy';
import { prepareOutgoing, type SendResult } from '@/services/chat';
import { useAuth } from './useAuth';
import { useRoomChat, type RoomChatApi } from './useRoomChat';
import type { SignalingApi } from './useSignaling';
import { useVeltChannelMessages } from './useVeltChannelMessages';
import { useVeltChatSocket } from './useVeltChatSocket';

export interface CallChatApi extends RoomChatApi {
  mode: CallChatMode;
  /** Erro do chat salvo para mostrar no painel (null = nada). */
  problem: CallChatProblem | null;
  /** Fecha o aviso pontual. */
  dismissProblem: () => void;
  /** Tenta de novo a carga do histórico. */
  reload: () => void;
}

const noop = (): void => undefined;

const SELF_LABEL = 'Você';

export function useCallChat(signaling: SignalingApi, room: string, token: string | null): CallChatApi {
  const mode = callChatMode(token);
  const persisted = mode === 'persisted';
  const { user } = useAuth();
  const selfId = user?.id ?? null;

  // Sempre ligado: linhas de entrada/saída e não lidas de entrada; no modo efêmero, o chat todo.
  const local = useRoomChat(signaling);

  // Sem conta, o socket fica fechado e o canal não é buscado (o hook não faz nada sem token).
  const { socket, status: socketStatus } = useVeltChatSocket(persisted ? token : null);
  // Erros do chat salvo (envio, tempo real) vão para o painel, não só para o console.
  const [notice, setNotice] = useState<string | null>(null);
  const notify = useCallback((text: string) => setNotice(text), []);
  const dismissProblem = useCallback(() => setNotice(null), []);
  useEffect(() => setNotice(null), [room]);
  const channel = useVeltChannelMessages(room, persisted ? socket : null, notify);

  // Não lidas do histórico salvo: tudo até a primeira carga conta como visto.
  const [lastSeenAt, setLastSeenAt] = useState<number | null>(null);
  const [viewing, setViewingState] = useState(false);
  useEffect(() => setLastSeenAt(null), [room]);
  useEffect(() => {
    if (!persisted || channel.status !== 'ready') return;
    if (lastSeenAt === null || viewing) {
      const latest = latestMessageAt(channel.messages);
      if (lastSeenAt === null || latest > lastSeenAt) setLastSeenAt(latest);
    }
  }, [persisted, channel.status, channel.messages, viewing, lastSeenAt]);

  const { setViewing: setLocalViewing } = local;
  const setViewing = useCallback(
    (next: boolean) => {
      setLocalViewing(next);
      setViewingState(next);
    },
    [setLocalViewing],
  );

  const { send: channelSend, retry: channelRetry, discard: channelDiscard } = channel;
  const send = useCallback(
    (text: string): SendResult => {
      const prepared = prepareOutgoing(text);
      if (!prepared.ok) return { ok: false, reason: prepared.reason };
      channelSend(prepared.text);
      return { ok: true, id: '' };
    },
    [channelSend],
  );

  const entries = useMemo(
    () =>
      persisted
        ? mergeCallEntries({
            local: local.entries,
            messages: channel.messages,
            pending: channel.pending,
            selfId,
            selfLabel: SELF_LABEL,
          })
        : local.entries,
    [persisted, local.entries, channel.messages, channel.pending, selfId],
  );

  if (!persisted) return { ...local, mode, problem: null, dismissProblem: noop, reload: noop };

  const problem = callChatProblem({
    mode,
    status: channel.status,
    error: `${ERRORS.callChatLoadFailed.title}. ${ERRORS.callChatLoadFailed.body}`,
    notice,
  });

  const savedUnread = lastSeenAt === null ? 0 : countUnread(channel.messages, selfId, lastSeenAt);
  return {
    mode,
    entries,
    unread: local.unread + savedUnread,
    connected: socketStatus === 'open',
    closed: local.closed,
    send,
    retry: (id: string): SendResult => {
      channelRetry(id);
      return { ok: true, id };
    },
    discard: channelDiscard,
    setViewing,
    problem,
    dismissProblem,
    reload: channel.reload,
  };
}
