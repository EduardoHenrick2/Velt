// client/src/swarm/socialAndServerAgents.ts
//
// Cognitive swarm agents for social intelligence and server hub orchestration:
// - AgentSocialGraph (Friend Pulse 7-day tracking, smart clustering, dynamic status)
// - AgentServerHub (pinned servers, drag/drop custom ordering, server health telemetry)

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StorageLike } from '../services/lobbyPrefs';
import type { Member, ServerSummary } from '../types/api';
import {
  readJsonStorage,
  safeBrowserStorage,
  type SwarmBus,
  useBusStorageSync,
  veltSwarmBus,
  writeJsonStorage,
} from './bus';

// ---------------------------------------------------------------------------
// AgentSocialGraph
// ---------------------------------------------------------------------------

export const FRIEND_PULSE_KEY = 'velt.pulse.v1';
export const PULSE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_EVENTS_PER_FRIEND = 200;

export type FriendGroup = 'Em Call' | 'Gamers' | 'Disponíveis' | 'Offline' | 'Pendentes';

export const FRIEND_GROUP_ORDER: readonly FriendGroup[] = Object.freeze([
  'Em Call',
  'Gamers',
  'Disponíveis',
  'Offline',
  'Pendentes',
]);

export type InteractionKind = 'dm' | 'call' | 'invite';

export interface PulseEvent {
  at: number;
  kind: InteractionKind;
}

export type PulseStore = Record<string, PulseEvent[]>;

export interface SocialFriendInput {
  id: string;
  username: string;
  status: 'online' | 'offline' | 'pending';
  activity?: string;
  inCall?: boolean;
  tags?: readonly string[];
  isGaming?: boolean;
}

export interface SocialFriendSummary extends SocialFriendInput {
  group: FriendGroup;
  pulseCount: number;
  formattedStatus: string;
  lastInteractionAt: number | null;
}

export interface FriendCluster {
  group: FriendGroup;
  friends: SocialFriendSummary[];
}

const VALID_KINDS: readonly InteractionKind[] = ['dm', 'call', 'invite'];
const GAMING_ACTIVITY_RE =
  /\b(jogando|game|gamer|valorant|cs2|csgo|lol|league|minecraft|dota|fortnite|apex|overwatch|gta|elden|steam)\b/i;
const IN_CALL_ACTIVITY_RE = /\b(em call|em chamada|na sala|voice|falando)\b/i;

/** Removes interaction events older than the 7-day rolling window relative to `now`. */
export function prunePulseStore(store: PulseStore, now: number = Date.now()): PulseStore {
  const cutoff = now - PULSE_WINDOW_MS;
  const next: PulseStore = {};
  for (const [friendId, events] of Object.entries(store)) {
    if (!friendId || !Array.isArray(events)) continue;
    const fresh = events
      .filter(
        (evt): evt is PulseEvent =>
          evt !== null &&
          typeof evt === 'object' &&
          typeof evt.at === 'number' &&
          Number.isFinite(evt.at) &&
          evt.at >= cutoff &&
          evt.at <= now + 60_000 &&
          typeof evt.kind === 'string' &&
          (VALID_KINDS as readonly string[]).includes(evt.kind),
      )
      .slice(-MAX_EVENTS_PER_FRIEND);
    if (fresh.length > 0) {
      next[friendId] = fresh;
    }
  }
  return next;
}

/** Loads Friend Pulse data from `velt.pulse.v1` and prunes stale >7d interactions. */
export function loadPulseStore(
  storage: StorageLike | null = safeBrowserStorage(),
  now: number = Date.now(),
): PulseStore {
  const parsed = readJsonStorage<unknown>(storage, FRIEND_PULSE_KEY);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return prunePulseStore(parsed as PulseStore, now);
}

/** Persists Friend Pulse store safely to localStorage. */
export function savePulseStore(storage: StorageLike | null, store: PulseStore): void {
  writeJsonStorage(storage, FRIEND_PULSE_KEY, store);
}

/** Returns the 7-day interaction count for a friend ID. */
export function getPulseCount(
  store: PulseStore,
  friendId: string,
  now: number = Date.now(),
): number {
  const events = store[friendId];
  if (!Array.isArray(events)) return 0;
  const cutoff = now - PULSE_WINDOW_MS;
  let count = 0;
  for (const evt of events) {
    if (evt.at >= cutoff) count += 1;
  }
  return count;
}

/** Pure helper adding an interaction to an in-memory PulseStore while pruning >7d history. */
export function recordPulseInteraction(
  store: PulseStore,
  friendId: string,
  kind: InteractionKind,
  now: number = Date.now(),
): PulseStore {
  const id = friendId.trim();
  if (!id) return prunePulseStore(store, now);
  const pruned = prunePulseStore(store, now);
  const existing = pruned[id] ?? [];
  const nextEvents = [...existing, { at: now, kind }].slice(-MAX_EVENTS_PER_FRIEND);
  return {
    ...pruned,
    [id]: nextEvents,
  };
}

/**
 * Records a DM, call, or invite interaction in `velt.pulse.v1` and notifies `veltSwarmBus`.
 */
export function recordInteraction(
  friendId: string,
  kind: InteractionKind,
  options?: { storage?: StorageLike | null; bus?: SwarmBus; now?: number },
): { store: PulseStore; pulseCount: number } {
  const now = options?.now ?? Date.now();
  const storage = options?.storage !== undefined ? options.storage : safeBrowserStorage();
  const bus = options?.bus ?? veltSwarmBus;

  const current = loadPulseStore(storage, now);
  const next = recordPulseInteraction(current, friendId, kind, now);
  savePulseStore(storage, next);
  const pulseCount = getPulseCount(next, friendId, now);

  bus.publish(
    'social.graph.changed',
    'AgentSocialGraph',
    `Interação (${kind}) registrada • ${pulseCount} em 7d`,
    { friendId, kind, pulseCount, pulse: next },
  );

  return { store: next, pulseCount };
}

/** Classifies a friend into one of Velt's 5 smart social groups. */
export function classifyFriendGroup(friend: SocialFriendInput): FriendGroup {
  if (friend.status === 'pending') return 'Pendentes';
  if (friend.status === 'offline') return 'Offline';
  const activity = friend.activity ?? '';
  if (friend.inCall || IN_CALL_ACTIVITY_RE.test(activity)) return 'Em Call';
  const hasGamerTag = friend.tags?.some((t) => t.trim().toLowerCase() === 'gamer') ?? false;
  if (friend.isGaming || hasGamerTag || GAMING_ACTIVITY_RE.test(activity)) return 'Gamers';
  return 'Disponíveis';
}

/** Formats a clear dynamic status string based on group, activity, and 7-day pulse. */
export function formatFriendStatus(friend: SocialFriendInput, pulseCount = 0): string {
  const group = classifyFriendGroup(friend);
  const customActivity = friend.activity?.trim();

  switch (group) {
    case 'Pendentes':
      return customActivity || 'Pedido pendente';
    case 'Offline':
      return pulseCount > 0
        ? `Offline • ${pulseCount} ${pulseCount === 1 ? 'interação' : 'interações'} (7d)`
        : 'Offline';
    case 'Em Call':
      return customActivity || 'Em call P2P agora';
    case 'Gamers':
      if (customActivity) return customActivity;
      return pulseCount > 0 ? `Em sessão gamer • ${pulseCount}× (7d)` : 'Em sessão gamer';
    case 'Disponíveis':
      if (pulseCount >= 3) {
        return `Online • ${pulseCount} interações esta semana`;
      }
      return customActivity || 'Online • Disponível';
  }
}

/** Converts a real `Member` from `client/src/types/api.ts` into a `SocialFriendInput`. */
export function friendFromMember(
  member: Member,
  options?: { inCall?: boolean; activity?: string; tags?: readonly string[]; isGaming?: boolean },
): SocialFriendInput {
  return {
    id: member.userId,
    username: member.username,
    status: member.status,
    inCall: options?.inCall,
    activity: options?.activity,
    tags: options?.tags,
    isGaming: options?.isGaming,
  };
}

/** Clusters friends into ordered smart groups, sorted by 7-day pulse descending then username. */
export function clusterFriends(
  friends: readonly SocialFriendInput[],
  store: PulseStore = {},
  now: number = Date.now(),
): FriendCluster[] {
  const buckets = new Map<FriendGroup, SocialFriendSummary[]>(
    FRIEND_GROUP_ORDER.map((group) => [group, []]),
  );

  for (const friend of friends) {
    const group = classifyFriendGroup(friend);
    const events = store[friend.id] ?? [];
    const pulseCount = getPulseCount(store, friend.id, now);
    const lastInteractionAt = events.length > 0 ? events[events.length - 1].at : null;

    buckets.get(group)?.push({
      ...friend,
      group,
      pulseCount,
      formattedStatus: formatFriendStatus(friend, pulseCount),
      lastInteractionAt,
    });
  }

  return FRIEND_GROUP_ORDER.map((group) => {
    const list = buckets.get(group) ?? [];
    list.sort(
      (a, b) =>
        b.pulseCount - a.pulseCount ||
        a.username.localeCompare(b.username, undefined, { sensitivity: 'base' }),
    );
    return { group, friends: list };
  }).filter((cluster) => cluster.friends.length > 0);
}

export interface SocialGraphOptions {
  storage?: StorageLike | null;
  bus?: SwarmBus;
}

export interface SocialGraphResult {
  pulse: PulseStore;
  pulseCounts: Record<string, number>;
  getPulse: (friendId: string) => number;
  recordInteraction: (friendId: string, kind: InteractionKind) => number;
  clusters: FriendCluster[];
  classifyFriendGroup: typeof classifyFriendGroup;
  formatFriendStatus: typeof formatFriendStatus;
}

/** React hook managing Friend Pulse (7-day interactions) and smart social clustering. */
export function useSocialGraph(
  friends: readonly SocialFriendInput[] = [],
  options?: SocialGraphOptions,
): SocialGraphResult {
  const bus = options?.bus ?? veltSwarmBus;
  const resolveStorage = useCallback(
    (): StorageLike | null =>
      options?.storage !== undefined ? options.storage : safeBrowserStorage(),
    [options?.storage],
  );

  const [pulse, setPulse] = useState<PulseStore>(() => loadPulseStore(resolveStorage()));
  const pulseRef = useRef<PulseStore>(pulse);
  pulseRef.current = pulse;
  const selfPublishingRef = useRef(false);

  useBusStorageSync({
    bus,
    topic: 'social.graph.changed',
    storageKey: FRIEND_PULSE_KEY,
    hasExplicitStorage: options?.storage !== undefined,
    resolveStorage,
    loadFromStorage: loadPulseStore,
    fromEvent: (event) => {
      const payload = event.payload;
      if (!payload || typeof payload !== 'object') return null;
      if ('pulse' in payload && payload.pulse && typeof payload.pulse === 'object') {
        return prunePulseStore(payload.pulse as PulseStore);
      }
      const p = payload as { friendId?: unknown; kind?: unknown };
      if (
        typeof p.friendId === 'string' &&
        typeof p.kind === 'string' &&
        (VALID_KINDS as readonly string[]).includes(p.kind)
      ) {
        return recordPulseInteraction(
          pulseRef.current,
          p.friendId,
          p.kind as InteractionKind,
          event.timestamp,
        );
      }
      return null;
    },
    stateRef: pulseRef,
    selfPublishingRef,
    onSync: setPulse,
  });

  const pulseCounts = useMemo<Record<string, number>>(() => {
    const now = Date.now();
    const counts: Record<string, number> = {};
    for (const id of Object.keys(pulse)) {
      counts[id] = getPulseCount(pulse, id, now);
    }
    return counts;
  }, [pulse]);

  const getPulse = useCallback(
    (friendId: string): number => getPulseCount(pulseRef.current, friendId),
    [],
  );

  const handleRecordInteraction = useCallback(
    (friendId: string, kind: InteractionKind): number => {
      const now = Date.now();
      const next = recordPulseInteraction(pulseRef.current, friendId, kind, now);
      pulseRef.current = next;
      savePulseStore(resolveStorage(), next);
      setPulse(next);
      const count = getPulseCount(next, friendId, now);
      selfPublishingRef.current = true;
      try {
        bus.publish(
          'social.graph.changed',
          'AgentSocialGraph',
          `Interação (${kind}) registrada • ${count} em 7d`,
          { friendId, kind, pulseCount: count, pulse: next },
        );
      } finally {
        selfPublishingRef.current = false;
      }
      return count;
    },
    [bus, resolveStorage],
  );

  const clusters = useMemo(
    () => clusterFriends(friends, pulse),
    [friends, pulse],
  );

  return {
    pulse,
    pulseCounts,
    getPulse,
    recordInteraction: handleRecordInteraction,
    clusters,
    classifyFriendGroup,
    formatFriendStatus,
  };
}

// ---------------------------------------------------------------------------
// AgentServerHub
// ---------------------------------------------------------------------------

export const SERVER_ORDER_KEY = 'velt.servers.order.v1';

export type ServerHealthStatus = 'healthy' | 'degraded' | 'offline';

export interface ServerOrderPrefs {
  pinnedIds: string[];
  orderIds: string[];
}

export interface ServerHealthReport {
  health: ServerHealthStatus;
  healthScore: number;
  label: string;
}

const DEFAULT_SERVER_ORDER_PREFS: ServerOrderPrefs = {
  pinnedIds: [],
  orderIds: [],
};

function sanitizeUniqueIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

/** Loads pinned server IDs and custom order from `velt.servers.order.v1`. */
export function loadServerOrderPrefs(
  storage: StorageLike | null = safeBrowserStorage(),
): ServerOrderPrefs {
  const parsed = readJsonStorage<unknown>(storage, SERVER_ORDER_KEY);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ...DEFAULT_SERVER_ORDER_PREFS, pinnedIds: [], orderIds: [] };
  }
  const rec = parsed as Record<string, unknown>;
  return {
    pinnedIds: sanitizeUniqueIds(rec.pinnedIds),
    orderIds: sanitizeUniqueIds(rec.orderIds),
  };
}

/** Persists pinned server IDs and custom order safely to localStorage. */
export function saveServerOrderPrefs(
  storage: StorageLike | null,
  prefs: ServerOrderPrefs,
): void {
  writeJsonStorage(storage, SERVER_ORDER_KEY, {
    pinnedIds: sanitizeUniqueIds(prefs.pinnedIds),
    orderIds: sanitizeUniqueIds(prefs.orderIds),
  });
}

/** Moves `fromId` to the position currently occupied by `toId` without mutating input. */
export function reorderServerIds(
  currentIds: readonly string[],
  fromId: string,
  toId: string,
): string[] {
  if (fromId === toId) return [...currentIds];
  const fromIdx = currentIds.indexOf(fromId);
  const toIdx = currentIds.indexOf(toId);
  if (fromIdx < 0 || toIdx < 0) return [...currentIds];
  const next = [...currentIds];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

/** Toggles a server ID in the pinned list immutably. */
export function togglePinnedServerId(
  pinnedIds: readonly string[],
  serverId: string,
): string[] {
  const id = serverId.trim();
  if (!id) return [...pinnedIds];
  return pinnedIds.includes(id)
    ? pinnedIds.filter((item) => item !== id)
    : [...pinnedIds, id];
}

/** Orders servers with pinned servers first, then custom `orderIds`, then original order. */
export function sortServersWithPrefs<T extends Pick<ServerSummary, 'id'>>(
  servers: readonly T[],
  prefs: ServerOrderPrefs,
): T[] {
  const pinnedSet = new Set(prefs.pinnedIds);
  const orderIndex = new Map<string, number>();
  prefs.orderIds.forEach((id, idx) => orderIndex.set(id, idx));

  const originalIndex = new Map<string, number>();
  servers.forEach((srv, idx) => originalIndex.set(srv.id, idx));

  return [...servers].sort((a, b) => {
    const aPinned = pinnedSet.has(a.id) ? 0 : 1;
    const bPinned = pinnedSet.has(b.id) ? 0 : 1;
    if (aPinned !== bPinned) return aPinned - bPinned;

    const aOrder = orderIndex.get(a.id);
    const bOrder = orderIndex.get(b.id);
    if (aOrder !== undefined && bOrder !== undefined && aOrder !== bOrder) {
      return aOrder - bOrder;
    }
    if (aOrder !== undefined && bOrder === undefined) return -1;
    if (aOrder === undefined && bOrder !== undefined) return 1;

    return (originalIndex.get(a.id) ?? 0) - (originalIndex.get(b.id) ?? 0);
  });
}

/** Computes server hub health status and 0-100 health score from connection telemetry. */
export function computeServerHealth(input: {
  presenceConnected: boolean;
  callServerId: string | null;
  serverCount?: number;
  rttMs?: number;
}): ServerHealthReport {
  const serverCount = input.serverCount ?? 0;
  const rttMs =
    typeof input.rttMs === 'number' && Number.isFinite(input.rttMs) && input.rttMs >= 0
      ? input.rttMs
      : undefined;

  if (!input.presenceConnected) {
    if (input.callServerId !== null) {
      return {
        health: 'degraded',
        healthScore: 55,
        label: 'Presença reconectando (chamada P2P ativa)',
      };
    }
    return {
      health: 'offline',
      healthScore: 0,
      label: 'Presença desconectada',
    };
  }

  if (rttMs !== undefined && rttMs >= 180) {
    return {
      health: 'degraded',
      healthScore: 68,
      label: `Latência elevada (${Math.round(rttMs)} ms)`,
    };
  }

  const baseScore = input.callServerId !== null ? 100 : serverCount > 0 ? 95 : 88;
  const rttPenalty = rttMs !== undefined && rttMs >= 100 ? 7 : 0;
  return {
    health: 'healthy',
    healthScore: Math.max(70, Math.min(100, baseScore - rttPenalty)),
    label: input.callServerId !== null ? 'Sinalização e P2P saudáveis' : 'Conectado em tempo real',
  };
}

export interface ServerHubOptions {
  storage?: StorageLike | null;
  bus?: SwarmBus;
  rttMs?: number;
}

export interface ServerHubAgentResult<T extends Pick<ServerSummary, 'id'> = ServerSummary> {
  orderedServers: T[];
  pinnedIds: string[];
  isPinned: (serverId: string) => boolean;
  togglePinServer: (serverId: string) => void;
  reorderServers: (fromId: string, toId: string) => void;
  resetServerOrder: () => void;
  health: ServerHealthStatus;
  healthScore: number;
  healthLabel: string;
}

/**
 * React hook orchestrating pinned servers, custom drag/drop server ordering (`velt.servers.order.v1`),
 * and server hub health telemetry published to `veltSwarmBus`.
 */
export function useServerHubAgent<T extends Pick<ServerSummary, 'id'> = ServerSummary>(
  servers: readonly T[],
  callServerId: string | null,
  presenceConnected: boolean,
  options?: ServerHubOptions,
): ServerHubAgentResult<T> {
  const bus = options?.bus ?? veltSwarmBus;
  const rttMs = options?.rttMs;
  const resolveStorage = useCallback(
    (): StorageLike | null =>
      options?.storage !== undefined ? options.storage : safeBrowserStorage(),
    [options?.storage],
  );

  const [orderPrefs, setOrderPrefs] = useState<ServerOrderPrefs>(() =>
    loadServerOrderPrefs(resolveStorage()),
  );
  const prefsRef = useRef<ServerOrderPrefs>(orderPrefs);
  prefsRef.current = orderPrefs;
  const selfPublishingRef = useRef(false);

  useBusStorageSync({
    bus,
    topic: 'ui.layout.requested',
    storageKey: SERVER_ORDER_KEY,
    hasExplicitStorage: options?.storage !== undefined,
    resolveStorage,
    loadFromStorage: loadServerOrderPrefs,
    shouldIgnoreEvent: (event) => event.agent !== 'AgentServerHub',
    fromEvent: (event) => {
      const payload = event.payload;
      if (!payload || typeof payload !== 'object' || !('orderPrefs' in payload)) return null;
      const raw = (payload as { orderPrefs?: unknown }).orderPrefs;
      if (!raw || typeof raw !== 'object') return null;
      const rec = raw as Record<string, unknown>;
      return {
        pinnedIds: sanitizeUniqueIds(rec.pinnedIds),
        orderIds: sanitizeUniqueIds(rec.orderIds),
      };
    },
    stateRef: prefsRef,
    selfPublishingRef,
    onSync: setOrderPrefs,
  });

  const orderedServers = useMemo(
    () => sortServersWithPrefs(servers, orderPrefs),
    [servers, orderPrefs],
  );
  const orderedRef = useRef<T[]>(orderedServers);
  orderedRef.current = orderedServers;

  const healthReport = useMemo(
    () =>
      computeServerHealth({
        presenceConnected,
        callServerId,
        serverCount: servers.length,
        rttMs,
      }),
    [presenceConnected, callServerId, servers.length, rttMs],
  );

  const lastHealthKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = `${healthReport.health}|${healthReport.healthScore}|${callServerId ?? ''}`;
    if (lastHealthKeyRef.current === key) return;
    lastHealthKeyRef.current = key;
    bus.publish('server.health.reported', 'AgentServerHub', healthReport.label, {
      health: healthReport.health,
      healthScore: healthReport.healthScore,
      callServerId,
      serverCount: servers.length,
    });
  }, [bus, callServerId, healthReport, servers.length]);

  const isPinned = useCallback(
    (serverId: string): boolean => orderPrefs.pinnedIds.includes(serverId),
    [orderPrefs.pinnedIds],
  );

  const commitOrderPrefs = useCallback(
    (
      next: ServerOrderPrefs,
      summary: string,
      payload: Record<string, unknown>,
    ): void => {
      prefsRef.current = next;
      saveServerOrderPrefs(resolveStorage(), next);
      setOrderPrefs(next);
      selfPublishingRef.current = true;
      try {
        bus.publish('ui.layout.requested', 'AgentServerHub', summary, {
          ...payload,
          orderPrefs: next,
        });
      } finally {
        selfPublishingRef.current = false;
      }
    },
    [bus, resolveStorage],
  );

  const togglePinServer = useCallback(
    (serverId: string): void => {
      const current = prefsRef.current;
      const nextPinned = togglePinnedServerId(current.pinnedIds, serverId);
      const next: ServerOrderPrefs = { ...current, pinnedIds: nextPinned };
      const pinned = nextPinned.includes(serverId);
      commitOrderPrefs(
        next,
        pinned ? 'Servidor fixado no topo' : 'Servidor desafixado',
        { serverId, pinned },
      );
    },
    [commitOrderPrefs],
  );

  const reorderServers = useCallback(
    (fromId: string, toId: string): void => {
      const currentIds = orderedRef.current.map((s) => s.id);
      const nextOrderIds = reorderServerIds(currentIds, fromId, toId);
      const next: ServerOrderPrefs = {
        ...prefsRef.current,
        orderIds: nextOrderIds,
      };
      commitOrderPrefs(next, 'Ordem dos servidores atualizada', {
        fromId,
        toId,
        orderIds: nextOrderIds,
      });
    },
    [commitOrderPrefs],
  );

  const resetServerOrder = useCallback((): void => {
    const next: ServerOrderPrefs = { pinnedIds: [], orderIds: [] };
    commitOrderPrefs(next, 'Ordem dos servidores restaurada', {});
  }, [commitOrderPrefs]);

  return {
    orderedServers,
    pinnedIds: orderPrefs.pinnedIds,
    isPinned,
    togglePinServer,
    reorderServers,
    resetServerOrder,
    health: healthReport.health,
    healthScore: healthReport.healthScore,
    healthLabel: healthReport.label,
  };
}
