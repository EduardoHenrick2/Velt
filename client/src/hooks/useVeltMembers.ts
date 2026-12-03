// client/src/hooks/useVeltMembers.ts
//
// Lista de membros online e a conexão de presença que a mantém em tempo real.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { api } from '../services/api';
import { applyMemberUpdate, buildPresenceUrl, parsePresenceEvent } from '../services/presence';
import { ReconnectTracker } from '../services/reconnectPolicy';
import { SIGNALING_BASE_URL } from '../services/webrtcConfig';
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
  const { token, logout } = useAuth();
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!token) return;
    let disposed = false;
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
      const ws = new WebSocket(buildPresenceUrl(SIGNALING_BASE_URL, token));
      socket = ws;

      ws.onopen = () => {
        if (disposed || socket !== ws) return;
        tracker.markOpen();
        setConnected(true);
        // Quem entrou ou saiu enquanto estava fora do ar não chegou por evento.
        void queryClient.invalidateQueries({ queryKey: ['members'] });
      };

      ws.onmessage = (message: MessageEvent<unknown>) => {
        if (socket !== ws || typeof message.data !== 'string') return;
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
          logout();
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
    };
  }, [token, queryClient, logout]);

  return connected;
}
