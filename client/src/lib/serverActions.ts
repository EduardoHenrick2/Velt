// client/src/lib/serverActions.ts
//
// Regras do menu do servidor e da exclusão (T6). Puro, sem React, para o node --test.

export type ServerRoleLike = 'owner' | 'admin' | 'member';

export type ServerMenuItem = 'invite' | 'rename' | 'delete';

/** Nome do servidor: 1 a 64 caracteres (code points) depois de tirar os espaços das pontas, como o backend. */
export const SERVER_NAME_MAX = 64;

/** Só o dono pode excluir o servidor (o backend responde 403 para os outros). */
export function canDeleteServer(server: { role: ServerRoleLike }): boolean {
  return server.role === 'owner';
}

/** Só o dono renomeia (o backend responde 403 para os outros). */
export function canRenameServer(server: { role: ServerRoleLike }): boolean {
  return server.role === 'owner';
}

/** Itens do menu do servidor, na ordem. "Excluir" fica por último (ação destrutiva). */
export function serverMenuItems(server: { role: ServerRoleLike }, canInvite: boolean): ServerMenuItem[] {
  const items: ServerMenuItem[] = [];
  if (canInvite) items.push('invite');
  if (canRenameServer(server)) items.push('rename');
  if (canDeleteServer(server)) items.push('delete');
  return items;
}

export type RenameCheck = { ok: true; name: string } | { ok: false; reason: 'empty' | 'too-long' | 'unchanged' };

/** Valida o nome novo: 1 a 64 caracteres (sem as pontas) e diferente do atual. */
export function validateServerName(raw: string, currentName: string): RenameCheck {
  const name = raw.trim();
  const length = [...name].length;
  if (length === 0) return { ok: false, reason: 'empty' };
  if (length > SERVER_NAME_MAX) return { ok: false, reason: 'too-long' };
  if (name === currentName.trim()) return { ok: false, reason: 'unchanged' };
  return { ok: true, name };
}

/**
 * Confirmação digitando o nome: igual ao nome do servidor, ignorando espaços
 * nas pontas, diferenciando maiúsculas. Nome vazio nunca confirma.
 */
export function canConfirmDelete(typed: string, serverName: string): boolean {
  const name = serverName.trim();
  return name !== '' && typed.trim() === name;
}

/** A chamada ativa é do servidor excluído? Então ela termina. */
export function callEndsOnServerDelete(session: { serverId: string } | null, deletedServerId: string): boolean {
  return session !== null && session.serverId === deletedServerId;
}

/**
 * A lista de servidores recarregou e o da chamada sumiu (excluído por outra
 * pessoa, ou você saiu): a chamada termina. Lista ainda não carregada: não decide.
 */
export function callServerGone(
  session: { serverId: string } | null,
  servers: readonly { id: string }[] | undefined,
): boolean {
  if (session === null || servers === undefined) return false;
  return !servers.some((s) => s.id === session.serverId);
}

export type DeleteOutcome = 'deleted' | 'forbidden' | 'failed';

/**
 * Resultado da tentativa de excluir, a partir do erro (ou null = sucesso).
 * 404 = o servidor já não existe: para quem pediu, é o mesmo que excluído.
 */
export function deleteOutcome(error: unknown): DeleteOutcome {
  if (error === null || error === undefined) return 'deleted';
  const status = typeof error === 'object' && 'status' in error ? (error as { status: unknown }).status : undefined;
  if (status === 404) return 'deleted';
  if (status === 403) return 'forbidden';
  return 'failed';
}
