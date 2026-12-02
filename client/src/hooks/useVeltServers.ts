// client/src/hooks/useVeltServers.ts
//
// Servidores e canais da conta (React Query). Os dados só são buscados com login.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query';
import { api } from '../services/api';
import type { Channel, ServerSummary } from '../types/api';
import { useAuth } from './useAuth';

export const serversKey = ['servers'] as const;
export const channelsKey = (serverId: string) => ['channels', serverId] as const;

/** Servidores de que a conta é membro. */
export function useServers(): UseQueryResult<ServerSummary[]> {
  const { token } = useAuth();
  return useQuery({
    queryKey: serversKey,
    queryFn: ({ signal }) => api.listServers(token ?? '', signal),
    enabled: token !== null,
  });
}

/** Canais de um servidor (ordenados por posição pelo servidor). */
export function useChannels(serverId: string | undefined): UseQueryResult<Channel[]> {
  const { token } = useAuth();
  return useQuery({
    queryKey: channelsKey(serverId ?? ''),
    queryFn: ({ signal }) => api.listChannels(token ?? '', serverId ?? '', signal),
    enabled: token !== null && serverId !== undefined,
  });
}

/** Cria um servidor e já deixa a lista e os canais dele em cache. */
export function useCreateServer(): UseMutationResult<ServerSummary, Error, string> {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api.createServer(token ?? '', name),
    onSuccess: (server) => {
      queryClient.setQueryData<ServerSummary[]>(serversKey, (current) => [...(current ?? []), server]);
      if (server.channels) queryClient.setQueryData(channelsKey(server.id), server.channels);
    },
  });
}
