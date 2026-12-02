// client/src/hooks/useVeltInvites.ts
//
// Convites de um servidor (criar, listar, revogar) e aceite de um convite.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query';
import { api } from '../services/api';
import type { AcceptInviteResponse, CreateInviteOptions, Invite, ServerSummary } from '../types/api';
import { useAuth } from './useAuth';
import { channelsKey, serversKey } from './useVeltServers';

export const invitesKey = (serverId: string) => ['invites', serverId] as const;

/** Convites ativos do servidor. Só dono e admins podem listar: `enabled` evita o 403. */
export function useInvites(serverId: string | undefined, enabled: boolean): UseQueryResult<Invite[]> {
  const { token } = useAuth();
  return useQuery({
    queryKey: invitesKey(serverId ?? ''),
    queryFn: ({ signal }) => api.listInvites(token ?? '', serverId ?? '', signal),
    enabled: enabled && token !== null && serverId !== undefined,
    staleTime: 0,
  });
}

export function useCreateInvite(serverId: string): UseMutationResult<Invite, Error, CreateInviteOptions> {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (options: CreateInviteOptions) => api.createInvite(token ?? '', serverId, options),
    onSuccess: (invite) => {
      queryClient.setQueryData<Invite[]>(invitesKey(serverId), (current) => [invite, ...(current ?? [])]);
    },
  });
}

export function useRevokeInvite(serverId: string): UseMutationResult<void, Error, string> {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => api.revokeInvite(token ?? '', code),
    onSuccess: (_void, code) => {
      queryClient.setQueryData<Invite[]>(invitesKey(serverId), (current) =>
        current?.filter((invite) => invite.code !== code),
      );
    },
  });
}

/** Entra no servidor do convite e deixa a lista de servidores e os canais dele em cache. */
export function useAcceptInvite(): UseMutationResult<AcceptInviteResponse, Error, string> {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => api.acceptInvite(token ?? '', code),
    onSuccess: ({ server }) => {
      queryClient.setQueryData<ServerSummary[]>(serversKey, (current) =>
        current && !current.some((s) => s.id === server.id) ? [...current, server] : current,
      );
      if (server.channels) queryClient.setQueryData(channelsKey(server.id), server.channels);
      // Se a lista de servidores ainda não tinha sido carregada, busca (não há o que mesclar).
      void queryClient.invalidateQueries({ queryKey: serversKey });
    },
  });
}
