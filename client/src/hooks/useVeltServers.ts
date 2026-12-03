// client/src/hooks/useVeltServers.ts
//
// Servidores e canais da conta (React Query). Os dados só são buscados com login.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient, UseMutationResult, UseQueryResult } from '@tanstack/react-query';
import { api } from '../services/api';
import { removeServerFromList, renameServerInList } from '../services/presence';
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

/** Troca o nome do servidor na lista em cache (resposta do PATCH ou evento server_update). */
export function renameServerInCache(queryClient: QueryClient, serverId: string, name: string): void {
  queryClient.setQueryData<ServerSummary[]>(serversKey, (current) =>
    current ? renameServerInList(current, serverId, name) : current,
  );
}

/**
 * Esquece um servidor excluído: tira da lista e descarta canais e membros em
 * cache (DELETE bem-sucedido ou evento server_update "deleted"). O App já sai
 * da tela do servidor quando ele some da lista.
 */
export function forgetServerInCache(queryClient: QueryClient, serverId: string): void {
  queryClient.setQueryData<ServerSummary[]>(serversKey, (current) =>
    current ? removeServerFromList(current, serverId) : current,
  );
  queryClient.removeQueries({ queryKey: channelsKey(serverId) });
  // Mesmo formato de membersKey (useVeltMembers.ts), sem importar de lá para não criar ciclo.
  queryClient.removeQueries({ queryKey: ['members', serverId] });
}

export interface UpdateServerVariables {
  serverId: string;
  name: string;
}

/**
 * Renomeia um servidor (só o dono). Erros vêm como ApiError com a mensagem do
 * servidor em pt-BR (403 "só o dono pode alterar o servidor", 400 nome inválido).
 */
export function useUpdateServer(): UseMutationResult<ServerSummary, Error, UpdateServerVariables> {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ serverId, name }: UpdateServerVariables) => api.updateServer(token ?? '', serverId, { name }),
    onSuccess: (server) => renameServerInCache(queryClient, server.id, server.name),
  });
}

/**
 * Exclui um servidor (só o dono), sem volta. A variável é o id do servidor.
 * Encerrar a chamada ativa nele fica com quem chama (o servidor também a
 * derruba com 4007).
 */
export function useDeleteServer(): UseMutationResult<void, Error, string> {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (serverId: string) => api.deleteServer(token ?? '', serverId),
    onSuccess: (_result, serverId) => forgetServerInCache(queryClient, serverId),
  });
}
