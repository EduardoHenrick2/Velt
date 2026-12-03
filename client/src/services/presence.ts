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

// ---------------------------------------------------------------------------
// Ocupação das salas de voz (protocol.md, "voice_state")
//
// Fonte ÚNICA de "quem está em qual sala de voz" para quem está fora da
// chamada: o hub de sinalização do servidor. Cada evento traz a lista
// COMPLETA da sala (não é delta). Dentro da chamada, a lista do próprio
// RoomView (user-joined/user-left) continua valendo para a malha P2P.
// ---------------------------------------------------------------------------

/** Uma conta dentro de uma sala de voz. */
export interface VoiceParticipant {
  userId: string;
  username: string;
}

/** voice_state: lista completa de uma sala de voz depois de uma mudança. */
export interface VoiceStateEvent {
  type: 'voice_state';
  serverId: string;
  channelId: string;
  participants: VoiceParticipant[];
  /** true no snapshot enviado ao conectar: não tocar som nem avisar. */
  snapshot: boolean;
}

/** Lê um voice_state. Null se a mensagem não for um voice_state bem formado. */
export function parseVoiceStateEvent(raw: string): VoiceStateEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const { type, serverId, channelId, participants, snapshot } = v;
  if (type !== 'voice_state') return null;
  if (typeof serverId !== 'string' || serverId === '' || typeof channelId !== 'string' || channelId === '') return null;
  if (!Array.isArray(participants)) return null;
  const list: VoiceParticipant[] = [];
  for (const item of participants as unknown[]) {
    if (typeof item !== 'object' || item === null) return null;
    const { userId, username } = item as Record<string, unknown>;
    if (typeof userId !== 'string' || userId === '' || typeof username !== 'string') return null;
    list.push({ userId, username });
  }
  return { type, serverId, channelId, participants: list, snapshot: snapshot === true };
}

/** serverId → channelId → participantes. Salas vazias não aparecem. */
export type VoiceOccupancy = Readonly<Record<string, Readonly<Record<string, readonly VoiceParticipant[]>>>>;

/** O que mudou numa sala: para avisos de "fulano entrou na chamada" (T5). */
export interface VoiceChange {
  serverId: string;
  channelId: string;
  /** Lista completa depois da mudança. */
  participants: readonly VoiceParticipant[];
  joined: readonly VoiceParticipant[];
  left: readonly VoiceParticipant[];
  /** Veio do snapshot da (re)conexão: não é uma mudança ao vivo. */
  snapshot: boolean;
}

const NO_PARTICIPANTS: readonly VoiceParticipant[] = Object.freeze([]);
const NO_ROOMS: Readonly<Record<string, readonly VoiceParticipant[]>> = Object.freeze({});

/**
 * Aplica um voice_state: substitui a lista da sala (ou a remove, se vazia).
 * Devolve um objeto novo só se algo mudou; o recebido não é alterado.
 */
export function applyVoiceState(state: VoiceOccupancy, event: VoiceStateEvent): VoiceOccupancy {
  const rooms = state[event.serverId] ?? NO_ROOMS;
  const before = rooms[event.channelId] ?? NO_PARTICIPANTS;
  if (sameParticipants(before, event.participants)) return state;

  const nextRooms: Record<string, readonly VoiceParticipant[]> = { ...rooms };
  if (event.participants.length === 0) delete nextRooms[event.channelId];
  else nextRooms[event.channelId] = Object.freeze([...event.participants]);

  const next: Record<string, Readonly<Record<string, readonly VoiceParticipant[]>>> = { ...state };
  if (Object.keys(nextRooms).length === 0) delete next[event.serverId];
  else next[event.serverId] = nextRooms;
  return next;
}

function sameParticipants(a: readonly VoiceParticipant[], b: readonly VoiceParticipant[]): boolean {
  return a.length === b.length && a.every((p, i) => p.userId === b[i]?.userId && p.username === b[i]?.username);
}

/** Quem entrou e quem saiu entre duas listas (por userId). */
export function diffParticipants(
  before: readonly VoiceParticipant[],
  after: readonly VoiceParticipant[],
): { joined: VoiceParticipant[]; left: VoiceParticipant[] } {
  const was = new Set(before.map((p) => p.userId));
  const is = new Set(after.map((p) => p.userId));
  return {
    joined: after.filter((p) => !was.has(p.userId)),
    left: before.filter((p) => !is.has(p.userId)),
  };
}

/** Participantes de uma sala de voz (lista vazia estável se ninguém). */
export function selectVoiceParticipants(
  state: VoiceOccupancy,
  serverId: string | undefined,
  channelId: string | undefined,
): readonly VoiceParticipant[] {
  if (!serverId || !channelId) return NO_PARTICIPANTS;
  return state[serverId]?.[channelId] ?? NO_PARTICIPANTS;
}

/** Salas ocupadas de um servidor: channelId → participantes (objeto vazio estável se nenhuma). */
export function selectServerVoiceRooms(
  state: VoiceOccupancy,
  serverId: string | undefined,
): Readonly<Record<string, readonly VoiceParticipant[]>> {
  if (!serverId) return NO_ROOMS;
  return state[serverId] ?? NO_ROOMS;
}

export interface VoiceStore {
  /** Estado atual (imutável; muda de referência só quando algo muda). */
  getSnapshot(): VoiceOccupancy;
  /** Avisa a cada mudança de estado. Devolve a função para cancelar. */
  subscribe(listener: () => void): () => void;
  /** Avisa cada sala que mudou, com quem entrou e saiu. Devolve a função para cancelar. */
  onChange(listener: (change: VoiceChange) => void): () => void;
  /** Aplica um voice_state vindo do servidor. */
  apply(event: VoiceStateEvent): void;
  /** Esquece tudo (nova conexão de presença: o snapshot vem em seguida; ou logout). */
  reset(): void;
}

/** Store de ocupação das salas de voz, sem React (testável com node --test). */
export function createVoiceStore(): VoiceStore {
  let state: VoiceOccupancy = {};
  const listeners = new Set<() => void>();
  const changeListeners = new Set<(change: VoiceChange) => void>();

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onChange(listener) {
      changeListeners.add(listener);
      return () => changeListeners.delete(listener);
    },
    apply(event) {
      const before = selectVoiceParticipants(state, event.serverId, event.channelId);
      const next = applyVoiceState(state, event);
      if (next === state) return;
      state = next;
      const after = selectVoiceParticipants(state, event.serverId, event.channelId);
      const { joined, left } = diffParticipants(before, after);
      const change: VoiceChange = {
        serverId: event.serverId,
        channelId: event.channelId,
        participants: after,
        joined,
        left,
        snapshot: event.snapshot,
      };
      notify();
      for (const listener of [...changeListeners]) {
        try {
          listener(change);
        } catch (error) {
          console.error('[Velt] Presença: listener de voz falhou', error);
        }
      }
    },
    reset() {
      if (Object.keys(state).length === 0) return;
      state = {};
      notify();
    },
  };
}

/** Store única do app, alimentada pela conexão /ws/presence (usePresence). */
export const voiceStore: VoiceStore = createVoiceStore();

// ---------------------------------------------------------------------------
// Servidor editado ou excluído (protocol.md, "server_update")
// ---------------------------------------------------------------------------

export type ServerUpdateEvent =
  | { type: 'server_update'; serverId: string; action: 'updated'; name: string }
  | { type: 'server_update'; serverId: string; action: 'deleted' };

/** Lê um server_update. Null se a mensagem não for um server_update bem formado. */
export function parseServerUpdateEvent(raw: string): ServerUpdateEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { type, serverId, action, name } = value as Record<string, unknown>;
  if (type !== 'server_update' || typeof serverId !== 'string' || serverId === '') return null;
  if (action === 'deleted') return { type, serverId, action };
  if (action === 'updated' && typeof name === 'string' && name !== '') return { type, serverId, action, name };
  return null;
}

/** Lista com o servidor renomeado. Devolve a mesma lista se ele não estiver nela. */
export function renameServerInList<T extends { id: string; name: string }>(list: readonly T[], serverId: string, name: string): T[] {
  if (!list.some((s) => s.id === serverId && s.name !== name)) return list as T[];
  return list.map((s) => (s.id === serverId ? { ...s, name } : s));
}

/** Lista sem o servidor. Devolve a mesma lista se ele não estiver nela. */
export function removeServerFromList<T extends { id: string }>(list: readonly T[], serverId: string): T[] {
  if (!list.some((s) => s.id === serverId)) return list as T[];
  return list.filter((s) => s.id !== serverId);
}

/** URL do WebSocket de presença: mesmo servidor da sinalização, caminho /ws/presence. */
export function buildPresenceUrl(baseUrl: string, token: string): string {
  const url = new URL('/ws/presence', baseUrl);
  url.searchParams.set('token', token);
  return url.toString();
}
