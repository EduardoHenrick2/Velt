// client/src/hooks/useVeltMembers.ts
//
// Lista de membros online e a conexão de presença que a mantém em tempo real.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { api } from '../services/api';
import {
  applyMemberUpdate,
  buildPresenceUrl,
  parsePresenceEvent,
  parseServerUpdateEvent,
  parseVoiceStateEvent,
  selectServerVoiceRooms,
  selectVoiceParticipants,
  voiceStore,
  type VoiceChange,
  type VoiceParticipant,
} from '../services/presence';
import { tokenUserId } from '../services/authSession';
import { ReconnectTracker } from '../services/reconnectPolicy';
import { SIGNALING_BASE_URL } from '../services/webrtcConfig';
import { forgetServerInCache, renameServerInCache } from './useVeltServers';
import type { Member } from '../types/api';
import { CloseCode } from '../types/protocol';
import { useAuth } from './useAuth';

export const membersKey = (serverId: string) => ['members', serverId] as const;

/** Membros online do servidor. Os eventos de presença atualizam este cache. */
export function useMembers(serverId: string | undefined): UseQueryResult<Member[]> {
  const { token } = useAuth();
  return useQuery({
    queryKey: membersKey(serverId ?? ''),
    queryFn: ({ signal }) => api.listMembers(token ?? '', serverId ?? '', signal),
    enabled: token !== null && serverId !== undefined,
    // A lista muda o tempo todo e vem por evento: ao abrir um servidor, busca de novo.
    staleTime: 0,
  });
}

/**
 * Mantém aberta a conexão /ws/presence enquanto há login. Cada `member_update`
 * entra no cache da lista do servidor; a cada (re)conexão a lista é buscada de
 * novo, para cobrir o que passou enquanto estava fora. Reconecta com backoff
 * com jitter, sem limite de tentativas (services/reconnectPolicy.ts): a contagem
 * só zera depois de 10 s conectado.
 * Fecha de vez com 4005 (token recusado): quem usa o app volta ao login.
 *
 * Retorna se a conexão está aberta.
 */
export function usePresence(): boolean {
  const { token, logout, refreshSession } = useAuth();
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  // Token por ref: a renovação da sessão não reconecta; só trocar de conta.
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const account = token ? (tokenUserId(token) ?? token) : null;

  useEffect(() => {
    if (!account) return;
    let disposed = false;
    // Uma única renovação por 4005, até a conexão abrir de novo.
    let renewedAfterRefusal = false;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const tracker = new ReconnectTracker({
      now: () => Date.now(),
      timers: {
        set: (callback, ms) => setTimeout(callback, ms),
        clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      },
      maxAttempts: null,
    });

    const connect = (): void => {
      if (disposed) return;
      tracker.markAttemptStart();
      const ws = new WebSocket(buildPresenceUrl(SIGNALING_BASE_URL, tokenRef.current ?? ''));
      socket = ws;

      ws.onopen = () => {
        if (disposed || socket !== ws) return;
        tracker.markOpen();
        renewedAfterRefusal = false;
        setConnected(true);
        // Quem entrou ou saiu enquanto estava fora do ar não chegou por evento.
        void queryClient.invalidateQueries({ queryKey: ['members'] });
        // Ocupação de voz: o servidor manda um snapshot logo após conectar.
        voiceStore.reset();
      };

      ws.onmessage = (message: MessageEvent<unknown>) => {
        if (socket !== ws || typeof message.data !== 'string') return;
        const voice = parseVoiceStateEvent(message.data);
        if (voice) {
          voiceStore.apply(voice);
          return;
        }
        const serverUpdate = parseServerUpdateEvent(message.data);
        if (serverUpdate) {
          if (serverUpdate.action === 'updated') renameServerInCache(queryClient, serverUpdate.serverId, serverUpdate.name);
          else forgetServerInCache(queryClient, serverUpdate.serverId);
          return;
        }
        const event = parsePresenceEvent(message.data);
        if (!event) return;
        // Só atualiza listas já carregadas: as outras são buscadas inteiras ao abrir.
        queryClient.setQueryData<Member[]>(membersKey(event.serverId), (current) =>
          current ? applyMemberUpdate(current, event) : current,
        );
      };

      ws.onclose = (event) => {
        if (socket !== ws) return;
        socket = null;
        setConnected(false);
        if (disposed) return;
        if (event.code === CloseCode.Unauthorized) {
          // Token recusado (vencido ou sessão revogada): renova UMA vez e
          // reconecta; se a sessão acabou, volta ao login.
          if (renewedAfterRefusal) {
            logout();
            return;
          }
          renewedAfterRefusal = true;
          void refreshSession().then((fresh) => {
            if (disposed) return;
            if (fresh) connect();
            else logout();
          });
          return;
        }
        const decision = tracker.markClose(event.code);
        if (decision.kind !== 'retry') return; // sem limite nem fatais aqui: não acontece
        retryTimer = setTimeout(connect, decision.delayMs);
      };
    };

    connect();
    return () => {
      disposed = true;
      tracker.dispose();
      if (retryTimer !== null) clearTimeout(retryTimer);
      const ws = socket;
      socket = null;
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.close();
      }
      setConnected(false);
      // Logout ou troca de conta: a ocupação de outra sessão não vale mais.
      voiceStore.reset();
    };
  }, [account, queryClient, logout, refreshSession]);

  return connected;
}

// ---------------------------------------------------------------------------
// Ocupação das salas de voz (protocol.md, "voice_state"). Fonte ÚNICA para o
// contador "X / 6" dos cards de sala e para avisos de entrada em chamada de
// quem está fora dela. Alimentada por usePresence (precisa estar montado).
// ---------------------------------------------------------------------------

/**
 * Quem está agora na sala de voz `channelId` do servidor `serverId`.
 * Lista vazia (referência estável) se ninguém, ou se algum id faltar.
 * Inclui você quando você está na sala.
 */
export function useVoiceParticipants(
  serverId: string | undefined,
  channelId: string | undefined,
): readonly VoiceParticipant[] {
  const getSnapshot = useCallback(
    () => selectVoiceParticipants(voiceStore.getSnapshot(), serverId, channelId),
    [serverId, channelId],
  );
  return useSyncExternalStore(voiceStore.subscribe, getSnapshot, getSnapshot);
}

/** Salas de voz ocupadas do servidor: channelId → participantes (salas vazias não aparecem). */
export function useServerVoiceRooms(
  serverId: string | undefined,
): Readonly<Record<string, readonly VoiceParticipant[]>> {
  const getSnapshot = useCallback(
    () => selectServerVoiceRooms(voiceStore.getSnapshot(), serverId),
    [serverId],
  );
  return useSyncExternalStore(voiceStore.subscribe, getSnapshot, getSnapshot);
}

/**
 * Mesmo dado de useServerVoiceRooms como `Map` channelId → participantes, no
 * formato `VoiceStateMap` de lib/voiceOccupancy.ts (occupantsFor/totalInVoice).
 * A referência só muda quando alguma sala do servidor muda.
 */
export function useVoiceStateMap(serverId: string | undefined): ReadonlyMap<string, readonly VoiceParticipant[]> {
  const rooms = useServerVoiceRooms(serverId);
  return useMemo(() => new Map(Object.entries(rooms)), [rooms]);
}

/**
 * Chama `listener` a cada mudança numa sala de voz (quem entrou/saiu).
 * Ignore `change.snapshot === true` para avisos/sons: é o estado inicial da
 * conexão, não uma entrada ao vivo. O listener mais recente é sempre usado.
 */
export function useVoiceChanges(listener: (change: VoiceChange) => void): void {
  const ref = useRef(listener);
  useEffect(() => {
    ref.current = listener;
  }, [listener]);
  useEffect(() => voiceStore.onChange((change) => ref.current(change)), []);
}
