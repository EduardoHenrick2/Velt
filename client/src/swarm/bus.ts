// client/src/swarm/bus.ts
//
// Typed Event Bus for Velt's Client-Side Cognitive Swarm.
// Zero external runtime dependencies (only React for hook subscription).

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { StorageLike } from '../services/lobbyPrefs';

/** Canonical cognitive swarm agents operating in the Velt client. */
export type SwarmAgentId =
  | 'AgentUIOrchestrator'
  | 'AgentSocialGraph'
  | 'AgentServerHub'
  | 'AgentProfileEngine'
  | 'AgentQualityAdaptation'
  | 'AgentContextAwareness'
  | 'AgentInnovationLayer';

export type SwarmAgentName = SwarmAgentId | (string & {});

/** Typed topics flowing through the swarm bus. */
export type SwarmTopic =
  | 'user.context.updated'
  | 'ui.layout.requested'
  | 'social.graph.changed'
  | 'server.health.reported'
  | 'profile.settings.saved'
  | 'quality.adaptation.triggered'
  | 'innovation.idea.generated';

export const SWARM_TOPICS: readonly SwarmTopic[] = Object.freeze([
  'user.context.updated',
  'ui.layout.requested',
  'social.graph.changed',
  'server.health.reported',
  'profile.settings.saved',
  'quality.adaptation.triggered',
  'innovation.idea.generated',
]);

export interface SwarmEvent<TPayload = Record<string, unknown>> {
  id: string;
  seq: number;
  topic: SwarmTopic;
  agent: SwarmAgentName;
  summary: string;
  timestamp: number;
  payload?: TPayload;
}

export type SwarmEventHandler = (event: SwarmEvent) => void;

export interface SwarmBusOptions {
  maxLogSize?: number;
  now?: () => number;
}

export interface SwarmBus {
  publish<TPayload = Record<string, unknown>>(
    topic: SwarmTopic,
    agent: SwarmAgentName,
    summary: string,
    payload?: TPayload,
  ): SwarmEvent<TPayload>;
  subscribe(topic: SwarmTopic | '*', handler: SwarmEventHandler): () => void;
  getAuditLog(limit?: number): readonly SwarmEvent[];
  clear(): void;
  getVersion(): number;
  subscribeAudit(listener: () => void): () => void;
}

const DEFAULT_MAX_LOG_SIZE = 200;

/** Creates an isolated swarm event bus instance (also used for unit tests). */
export function createSwarmBus(options: SwarmBusOptions = {}): SwarmBus {
  const maxLogSize = Math.max(1, Math.floor(options.maxLogSize ?? DEFAULT_MAX_LOG_SIZE));
  const now = options.now ?? (() => Date.now());

  let seq = 0;
  let version = 0;
  let auditLog: SwarmEvent[] = [];
  const topicListeners = new Map<SwarmTopic | '*', Set<SwarmEventHandler>>();
  const auditListeners = new Set<() => void>();

  const notifyAudit = (): void => {
    for (const listener of [...auditListeners]) {
      try {
        listener();
      } catch {
        // Isolate subscriber failures so bus telemetry never breaks callers.
      }
    }
  };

  const emitToTopic = (key: SwarmTopic | '*', event: SwarmEvent): void => {
    const handlers = topicListeners.get(key);
    if (!handlers || handlers.size === 0) return;
    for (const handler of [...handlers]) {
      try {
        handler(event);
      } catch {
        // Isolate subscriber failures so one widget does not stall other agents.
      }
    }
  };

  return {
    publish<TPayload = Record<string, unknown>>(
      topic: SwarmTopic,
      agent: SwarmAgentName,
      summary: string,
      payload?: TPayload,
    ): SwarmEvent<TPayload> {
      seq += 1;
      version += 1;
      const timestamp = now();
      const event: SwarmEvent<TPayload> =
        payload === undefined
          ? { id: `swarm-${seq}-${timestamp}`, seq, topic, agent, summary, timestamp }
          : { id: `swarm-${seq}-${timestamp}`, seq, topic, agent, summary, timestamp, payload };

      auditLog.push(event as SwarmEvent);
      if (auditLog.length > maxLogSize) {
        auditLog = auditLog.slice(auditLog.length - maxLogSize);
      }

      emitToTopic(topic, event as SwarmEvent);
      emitToTopic('*', event as SwarmEvent);
      notifyAudit();
      return event;
    },

    subscribe(topic: SwarmTopic | '*', handler: SwarmEventHandler): () => void {
      let bucket = topicListeners.get(topic);
      if (!bucket) {
        bucket = new Set<SwarmEventHandler>();
        topicListeners.set(topic, bucket);
      }
      bucket.add(handler);
      return () => {
        bucket?.delete(handler);
        if (bucket && bucket.size === 0) {
          topicListeners.delete(topic);
        }
      };
    },

    getAuditLog(limit?: number): readonly SwarmEvent[] {
      if (limit === undefined) return [...auditLog];
      if (!Number.isFinite(limit) || limit <= 0) return [];
      return auditLog.slice(-Math.floor(limit));
    },

    clear(): void {
      if (auditLog.length === 0) return;
      auditLog = [];
      version += 1;
      notifyAudit();
    },

    getVersion(): number {
      return version;
    },

    subscribeAudit(listener: () => void): () => void {
      auditListeners.add(listener);
      return () => {
        auditListeners.delete(listener);
      };
    },
  };
}

/** Shared client-wide cognitive swarm bus singleton. */
export const veltSwarmBus: SwarmBus = createSwarmBus();

/**
 * React hook returning a live, referentially stable snapshot of the swarm audit log.
 * Uses useSyncExternalStore so concurrent renders stay consistent without polling.
 */
export function useSwarmAuditLog(
  limit = 50,
  bus: SwarmBus = veltSwarmBus,
): readonly SwarmEvent[] {
  const cacheRef = useRef<{
    bus: SwarmBus;
    version: number;
    limit: number | undefined;
    snapshot: readonly SwarmEvent[];
  } | null>(null);

  const subscribe = useCallback(
    (onStoreChange: () => void) => bus.subscribeAudit(onStoreChange),
    [bus],
  );

  const getSnapshot = useCallback((): readonly SwarmEvent[] => {
    const version = bus.getVersion();
    const cached = cacheRef.current;
    if (cached && cached.bus === bus && cached.version === version && cached.limit === limit) {
      return cached.snapshot;
    }
    const snapshot = bus.getAuditLog(limit);
    cacheRef.current = { bus, version, limit, snapshot };
    return snapshot;
  }, [bus, limit]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Safe browser localStorage accessor. Checks `window` before `localStorage` so
 * Node.js test environments do not trigger experimental global localStorage warnings.
 */
export function safeBrowserStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Reads and parses JSON from storage safely; returns null on missing or corrupt data. */
export function readJsonStorage<T>(
  storage: StorageLike | null | undefined,
  key: string,
): T | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Serializes JSON to storage safely; ignores quota/security errors. */
export function writeJsonStorage(
  storage: StorageLike | null | undefined,
  key: string,
  value: unknown,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export interface BusStorageSyncConfig<T> {
  bus: SwarmBus;
  topic: SwarmTopic;
  storageKey: string;
  hasExplicitStorage: boolean;
  resolveStorage: () => StorageLike | null;
  loadFromStorage: (storage: StorageLike) => T;
  fromEvent?: (event: SwarmEvent) => T | null;
  shouldIgnoreEvent?: (event: SwarmEvent) => boolean;
  stateRef: { current: T };
  selfPublishingRef: { current: boolean };
  onSync: (next: T) => void;
}

/**
 * Shared hook keeping multiple mounted instances of a storage-backed swarm hook
 * synchronized via both `SwarmBus` events (same tab) and `storage` events (cross-tab).
 */
export function useBusStorageSync<T>(config: BusStorageSyncConfig<T>): void {
  const {
    bus,
    topic,
    storageKey,
    hasExplicitStorage,
    resolveStorage,
    stateRef,
    selfPublishingRef,
  } = config;

  const callbacksRef = useRef({
    loadFromStorage: config.loadFromStorage,
    fromEvent: config.fromEvent,
    shouldIgnoreEvent: config.shouldIgnoreEvent,
    onSync: config.onSync,
  });
  callbacksRef.current = {
    loadFromStorage: config.loadFromStorage,
    fromEvent: config.fromEvent,
    shouldIgnoreEvent: config.shouldIgnoreEvent,
    onSync: config.onSync,
  };

  useEffect(() => {
    const sync = (event?: SwarmEvent): void => {
      if (selfPublishingRef.current) return;
      if (event && callbacksRef.current.shouldIgnoreEvent?.(event)) return;
      const fromEventCandidate = event ? (callbacksRef.current.fromEvent?.(event) ?? null) : null;
      const storage = resolveStorage();
      const candidate =
        fromEventCandidate ?? (storage ? callbacksRef.current.loadFromStorage(storage) : null);
      if (candidate === null) return;
      if (JSON.stringify(candidate) === JSON.stringify(stateRef.current)) return;
      stateRef.current = candidate;
      callbacksRef.current.onSync(candidate);
    };

    if (resolveStorage()) {
      sync();
    }

    const offBus = bus.subscribe(topic, sync);
    const canListenWindow =
      !hasExplicitStorage &&
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function';
    if (!canListenWindow) return offBus;

    const onStorage = (ev: StorageEvent): void => {
      if (ev.key === storageKey || ev.key === null) {
        sync();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      offBus();
      window.removeEventListener('storage', onStorage);
    };
  }, [bus, hasExplicitStorage, resolveStorage, selfPublishingRef, stateRef, storageKey, topic]);
}
