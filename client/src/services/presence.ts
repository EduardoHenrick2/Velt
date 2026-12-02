// client/src/services/presence.ts
//
// Presença em tempo real (protocol.md, "WebSocket: GET /ws/presence"): leitura
// dos eventos do servidor e atualização da lista de membros online. Sem
// dependência de `import.meta.env`, para os testes (node --test) importarem direto.

import type { Member, ServerRole } from '../types/api';

/** member_update: alguém ficou online ou offline num servidor. */
export interface PresenceEvent {
  type: 'member_update';
  serverId: string;
  userId: string;
  username: string;
  avatarUrl: string | null;
  role: ServerRole;
  status: 'online' | 'offline';
}

const ROLES: readonly ServerRole[] = ['owner', 'admin', 'member'];

/** Ordem de exibição dos cargos. */
export const ROLE_ORDER: Record<ServerRole, number> = { owner: 0, admin: 1, member: 2 };

function isRole(value: unknown): value is ServerRole {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** Lê uma mensagem do servidor. Null se não for um member_update bem formado. */
export function parsePresenceEvent(raw: string): PresenceEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const { type, serverId, userId, username, avatarUrl, role, status } = v;
  if (type !== 'member_update') return null;
  if (typeof serverId !== 'string' || serverId === '' || typeof userId !== 'string' || userId === '') return null;
  if (typeof username !== 'string' || !isRole(role)) return null;
  if (status !== 'online' && status !== 'offline') return null;
  return {
    type,
    serverId,
    userId,
    username,
    avatarUrl: typeof avatarUrl === 'string' ? avatarUrl : null,
    role,
    status,
  };
}

/** Cargo, depois nome (sem distinguir maiúsculas). */
export function compareMembers(a: Member, b: Member): number {
  return ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.username.localeCompare(b.username, undefined, { sensitivity: 'base' });
}

/**
 * Aplica um member_update à lista de online: `online` entra (ou atualiza),
 * `offline` sai. Devolve uma lista nova, ordenada; a recebida não é alterada.
 */
export function applyMemberUpdate(members: readonly Member[], event: PresenceEvent): Member[] {
  const others = members.filter((m) => m.userId !== event.userId);
  if (event.status === 'offline') return others;
  const entry: Member = {
    userId: event.userId,
    username: event.username,
    avatarUrl: event.avatarUrl,
    role: event.role,
    status: 'online',
  };
  return [...others, entry].sort(compareMembers);
}

export interface MemberGroup {
  role: ServerRole;
  members: Member[];
}

/** Agrupa por cargo, na ordem Dono, Admin, Membro, sem grupos vazios. */
export function groupByRole(members: readonly Member[]): MemberGroup[] {
  return ROLES.map((role) => ({
    role,
    members: members.filter((m) => m.role === role).sort(compareMembers),
  })).filter((group) => group.members.length > 0);
}

/** URL do WebSocket de presença: mesmo servidor da sinalização, caminho /ws/presence. */
export function buildPresenceUrl(baseUrl: string, token: string): string {
  const url = new URL('/ws/presence', baseUrl);
  url.searchParams.set('token', token);
  return url.toString();
}
