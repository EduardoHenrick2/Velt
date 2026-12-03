// client/src/swarm/contextRooms.ts
//
// Dynamic Context Rooms (Feature 1):
// Pure topic extraction + ephemeral room lifecycle (AgentContextAwareness + AgentServerHub),
// persisted in localStorage (velt.contextRooms.v1) with 10-minute inactivity auto-archive.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StorageLike } from '../services/lobbyPrefs';
import type { Member } from '../types/api';
import {
  readJsonStorage,
  safeBrowserStorage,
  type SwarmBus,
  useBusStorageSync,
  veltSwarmBus,
  writeJsonStorage,
} from './bus';

export const CONTEXT_ROOMS_KEY = 'velt.contextRooms.v1';
export const CONTEXT_ROOM_TTL_MS = 10 * 60 * 1000;

export type ContextRoomIconKey =
  | 'code'
  | 'utensils'
  | 'gamepad'
  | 'music'
  | 'sparkles'
  | 'book';

export type ContextRoomStatus = 'active' | 'archived';

export interface ContextRoom {
  id: string;
  serverId: string;
  topic: string;
  title: string;
  iconKey: ContextRoomIconKey;
  keywords: string[];
  interestedUserIds: string[];
  activeParticipantIds: string[];
  pinnedNotes: string[];
  createdAt: number;
  lastActivityAt: number;
  expiresAt: number;
  status: ContextRoomStatus;
}

export interface TopicMessageInput {
  content: string;
  authorName?: string;
}

export interface DetectedTopic {
  topic: string;
  title: string;
  iconKey: ContextRoomIconKey;
  keywords: string[];
  pinnedNotes: string[];
  confidence: number;
}

export interface SpawnContextRoomInput {
  serverId?: string;
  topic?: string;
  title?: string;
  iconKey?: ContextRoomIconKey;
  keywords?: string[];
  messages?: TopicMessageInput[];
  interestedUserIds?: string[];
  activeParticipantIds?: string[];
  creatorUserId?: string;
  pinnedNotes?: string[];
  now?: number;
}

export interface ContextRoomsOptions {
  storage?: StorageLike | null;
  bus?: SwarmBus;
}

export interface ContextRoomsResult {
  activeRooms: ContextRoom[];
  archivedRooms: ContextRoom[];
  allRooms: ContextRoom[];
  archivedCount: number;
  spawnContextRoom: (input?: SpawnContextRoomInput) => ContextRoom;
  morphRoomTopic: (
    roomId: string,
    newMessagesOrTopic: string | TopicMessageInput[] | Partial<DetectedTopic>,
    now?: number,
  ) => ContextRoom | null;
  touchRoomActivity: (roomId: string, now?: number) => ContextRoom | null;
  joinContextRoom: (roomId: string, userId: string, now?: number) => ContextRoom | null;
  leaveContextRoom: (roomId: string, userId: string) => ContextRoom | null;
  archiveExpiredRooms: (now?: number) => ContextRoom[];
  archiveRoom: (roomId: string) => ContextRoom | null;
  addPinnedNote: (roomId: string, note: string, now?: number) => ContextRoom | null;
  suggestTopicFromMessages: (messages: TopicMessageInput[]) => DetectedTopic;
}

interface TopicRule {
  topic: string;
  title: string;
  iconKey: ContextRoomIconKey;
  terms: readonly string[];
}

const TOPIC_RULES: readonly TopicRule[] = [
  {
    topic: 'React Hooks',
    title: 'React Hooks',
    iconKey: 'code',
    terms: [
      'react',
      'hooks',
      'hook',
      'useeffect',
      'usestate',
      'usememo',
      'usecallback',
      'useref',
      'jsx',
      'tsx',
      'zustand',
      'vite',
      'componente',
      'component',
      'frontend',
    ],
  },
  {
    topic: 'Rust & Systems',
    title: 'Rust & Systems',
    iconKey: 'code',
    terms: [
      'rust',
      'cargo',
      'tauri',
      'tokio',
      'crate',
      'borrow',
      'lifetime',
      'systems',
      'struct',
      'impl',
      'golang',
      'docker',
      'linux',
      'websocket',
      'kernel',
      'backend',
      'mutex',
      'webrtc',
    ],
  },
  {
    topic: 'Planejamento Jantar',
    title: 'Planejamento Jantar',
    iconKey: 'utensils',
    terms: [
      'jantar',
      'janta',
      'almoco',
      'almoço',
      'pizza',
      'sushi',
      'hamburguer',
      'burger',
      'comida',
      'restaurante',
      'receita',
      'cozinhar',
      'delivery',
      'ifood',
      'churrasco',
      'lanche',
      'dinner',
      'food',
    ],
  },
  {
    topic: 'Jogatina / Squad',
    title: 'Jogatina / Squad',
    iconKey: 'gamepad',
    terms: [
      'valorant',
      'cs2',
      'csgo',
      'lol',
      'league',
      'minecraft',
      'fortnite',
      'apex',
      'elden',
      'ranked',
      'squad',
      'duo',
      'trio',
      'partida',
      'lobby',
      'fps',
      'jogo',
      'jogar',
      'jogatina',
      'steam',
      'clutch',
      'queue',
    ],
  },
  {
    topic: 'Música & Chill',
    title: 'Música & Chill',
    iconKey: 'music',
    terms: [
      'musica',
      'música',
      'spotify',
      'playlist',
      'lofi',
      'lo-fi',
      'album',
      'álbum',
      'som',
      'tocar',
      'violao',
      'violão',
      'guitarra',
      'piano',
      'bateria',
      'beat',
      'chill',
      'track',
      'synth',
      'mix',
    ],
  },
  {
    topic: 'Design & UI',
    title: 'Design & UI',
    iconKey: 'sparkles',
    terms: [
      'design',
      'figma',
      'ui',
      'ux',
      'wireframe',
      'tipografia',
      'paleta',
      'layout',
      'css',
      'animacao',
      'animação',
      'framer',
      'prototipo',
      'protótipo',
      'icone',
      'ícone',
      'tailwind',
      'ciano',
    ],
  },
  {
    topic: 'Estudos & Leitura',
    title: 'Estudos & Leitura',
    iconKey: 'book',
    terms: [
      'estudo',
      'estudar',
      'estudos',
      'prova',
      'faculdade',
      'curso',
      'livro',
      'artigo',
      'leitura',
      'resumo',
      'pesquisa',
      'algoritmo',
      'documentacao',
      'documentação',
      'docs',
      'paper',
    ],
  },
];

const STOPWORDS = new Set([
  'para',
  'com',
  'isso',
  'aqui',
  'que',
  'uma',
  'mais',
  'como',
  'muito',
  'voce',
  'você',
  'esta',
  'está',
  'este',
  'esse',
  'essa',
  'pelo',
  'pela',
  'sobre',
  'onde',
  'pode',
  'vamos',
  'galera',
  'gente',
  'todo',
  'tudo',
  'toda',
  'quando',
  'porque',
  'entao',
  'então',
  'agora',
  'hoje',
  'amanha',
  'amanhã',
  'tambem',
  'também',
  'ainda',
  'mesmo',
  'fazer',
  'bora',
  'cara',
  'mano',
  'coisa',
  'coisas',
  'this',
  'that',
  'with',
  'from',
  'have',
  'just',
  'about',
  'then',
  'what',
  'when',
  'where',
  'there',
  'their',
  'they',
  'will',
  'your',
  'https',
  'http',
]);

const VALID_ICON_KEYS: readonly ContextRoomIconKey[] = [
  'code',
  'utensils',
  'gamepad',
  'music',
  'sparkles',
  'book',
];

const VALID_STATUSES: readonly ContextRoomStatus[] = ['active', 'archived'];
const MAX_STORED_ROOMS = 40;
const URL_RE = /https?:\/\/[^\s<>)"']+/gi;
const FENCED_CODE_RE = /```(?:\w+)?\s*([\s\S]{3,120}?)```/g;
const INLINE_CODE_RE = /`([^`\n]{3,80})`/g;

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function capitalizeWord(word: string): string {
  if (!word) return word;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function sanitizeStringArray(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, maxLen);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

/** Extracts unique URLs and code snippets from messages to serve as room pinned notes. */
export function extractPinnedNotes(messages: readonly TopicMessageInput[]): string[] {
  const seen = new Set<string>();
  const notes: string[] = [];
  const pushNote = (raw: string): void => {
    const clean = raw.trim().slice(0, 140);
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    notes.push(clean);
  };

  for (const msg of messages) {
    if (!msg?.content) continue;
    URL_RE.lastIndex = 0;
    let urlMatch: RegExpExecArray | null;
    while ((urlMatch = URL_RE.exec(msg.content)) !== null) {
      const trimmedUrl = urlMatch[0].replace(/[.,;:!?)\]}>]+$/, '');
      pushNote(trimmedUrl);
      if (notes.length >= 8) return notes;
    }

    FENCED_CODE_RE.lastIndex = 0;
    let fencedMatch: RegExpExecArray | null;
    while ((fencedMatch = FENCED_CODE_RE.exec(msg.content)) !== null) {
      pushNote(fencedMatch[1].replace(/\s+/g, ' ').trim());
      if (notes.length >= 8) return notes;
    }

    const strippedFenced = msg.content.replace(FENCED_CODE_RE, ' ');
    INLINE_CODE_RE.lastIndex = 0;
    let inlineMatch: RegExpExecArray | null;
    while ((inlineMatch = INLINE_CODE_RE.exec(strippedFenced)) !== null) {
      pushNote(inlineMatch[1]);
      if (notes.length >= 8) return notes;
    }
  }

  return notes;
}

/**
 * Extracts a contextual topic, iconKey, frequent keywords, and pinned URL/code notes
 * from a list of chat messages.
 */
export function detectTopicFromMessages(messages: readonly TopicMessageInput[]): DetectedTopic {
  const validMessages = messages.filter(
    (m) => m && typeof m.content === 'string' && m.content.trim().length > 0,
  );
  const pinnedNotes = extractPinnedNotes(validMessages);

  if (validMessages.length === 0) {
    return {
      topic: 'Conversa Geral',
      title: 'Conversa Geral',
      iconKey: 'sparkles',
      keywords: [],
      pinnedNotes: [],
      confidence: 0,
    };
  }

  const combinedRaw = validMessages.map((m) => m.content).join(' ');
  const combinedNorm = normalizeForMatch(combinedRaw);

  let bestRule: TopicRule | null = null;
  let bestScore = 0;
  let bestMatchedTerms: string[] = [];

  for (const rule of TOPIC_RULES) {
    let score = 0;
    const matched: string[] = [];
    for (const term of rule.terms) {
      const normTerm = normalizeForMatch(term);
      const re = new RegExp(`\\b${escapeRegExp(normTerm)}\\b`, 'g');
      const hits = combinedNorm.match(re);
      if (hits && hits.length > 0) {
        score += 2 + hits.length;
        if (!matched.includes(term)) matched.push(term);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestRule = rule;
      bestMatchedTerms = matched;
    }
  }

  // Extract frequent meaningful tokens for secondary keywords or custom fallback topics.
  const withoutUrls = combinedNorm.replace(/https?:\/\/\S+/g, ' ');
  const tokenMatches = withoutUrls.match(/[a-z0-9]{4,24}/g) ?? [];
  const freq = new Map<string, number>();
  for (const tok of tokenMatches) {
    if (STOPWORDS.has(tok) || /^\d+$/.test(tok)) continue;
    freq.set(tok, (freq.get(tok) ?? 0) + 1);
  }
  const topTokens = [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([word]) => word);

  if (bestRule && bestScore >= 3) {
    const mergedKeywords = sanitizeStringArray([...bestMatchedTerms, ...topTokens], 6, 28);
    return {
      topic: bestRule.topic,
      title: bestRule.title,
      iconKey: bestRule.iconKey,
      keywords: mergedKeywords,
      pinnedNotes,
      confidence: Math.min(1, Number((bestScore / 10).toFixed(2))),
    };
  }

  const customKeywords = topTokens.slice(0, 5);
  if (customKeywords.length > 0) {
    const label = customKeywords.slice(0, 2).map(capitalizeWord).join(' & ');
    return {
      topic: label,
      title: label,
      iconKey: bestRule ? bestRule.iconKey : 'sparkles',
      keywords: customKeywords,
      pinnedNotes,
      confidence: 0.45,
    };
  }

  return {
    topic: 'Conversa Geral',
    title: 'Conversa Geral',
    iconKey: 'sparkles',
    keywords: [],
    pinnedNotes,
    confidence: 0.2,
  };
}

/** Normalizes an untrusted ContextRoom entry, applying expiration rules relative to `now`. */
export function sanitizeContextRoom(raw: unknown, now: number = Date.now()): ContextRoom | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === 'string' ? rec.id.trim() : '';
  const serverId = typeof rec.serverId === 'string' ? rec.serverId.trim() : '';
  const topic = typeof rec.topic === 'string' ? rec.topic.trim().slice(0, 80) : '';
  const title = typeof rec.title === 'string' ? rec.title.trim().slice(0, 80) : topic;
  if (!id || !serverId || !topic) return null;

  const iconKey =
    typeof rec.iconKey === 'string' && (VALID_ICON_KEYS as readonly string[]).includes(rec.iconKey)
      ? (rec.iconKey as ContextRoomIconKey)
      : 'sparkles';

  const createdAt =
    typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : now;
  const lastActivityAt =
    typeof rec.lastActivityAt === 'number' && Number.isFinite(rec.lastActivityAt)
      ? rec.lastActivityAt
      : createdAt;
  const expiresAt =
    typeof rec.expiresAt === 'number' && Number.isFinite(rec.expiresAt)
      ? rec.expiresAt
      : lastActivityAt + CONTEXT_ROOM_TTL_MS;

  const rawStatus =
    typeof rec.status === 'string' && (VALID_STATUSES as readonly string[]).includes(rec.status)
      ? (rec.status as ContextRoomStatus)
      : 'active';
  const status: ContextRoomStatus =
    rawStatus === 'active' && now >= expiresAt ? 'archived' : rawStatus;

  return {
    id,
    serverId,
    topic,
    title: title || topic,
    iconKey,
    keywords: sanitizeStringArray(rec.keywords, 8, 32),
    interestedUserIds: sanitizeStringArray(rec.interestedUserIds, 50, 128),
    activeParticipantIds: sanitizeStringArray(rec.activeParticipantIds, 50, 128),
    pinnedNotes: sanitizeStringArray(rec.pinnedNotes, 12, 160),
    createdAt,
    lastActivityAt,
    expiresAt,
    status,
  };
}

function sanitizeContextRoomList(raw: unknown, now: number = Date.now()): ContextRoom[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ContextRoom[] = [];
  for (const item of raw) {
    const room = sanitizeContextRoom(item, now);
    if (!room || seen.has(room.id)) continue;
    seen.add(room.id);
    out.push(room);
  }
  return out.slice(-MAX_STORED_ROOMS);
}

/** Loads persisted Context Rooms from `velt.contextRooms.v1` and auto-archives expired rooms. */
export function loadContextRooms(
  storage: StorageLike | null = safeBrowserStorage(),
  now: number = Date.now(),
): ContextRoom[] {
  const parsed = readJsonStorage<unknown>(storage, CONTEXT_ROOMS_KEY);
  return sanitizeContextRoomList(parsed, now);
}

/** Saves Context Rooms safely to localStorage. */
export function saveContextRooms(
  storage: StorageLike | null,
  rooms: readonly ContextRoom[],
): void {
  writeJsonStorage(storage, CONTEXT_ROOMS_KEY, rooms.slice(-MAX_STORED_ROOMS));
}

/** Returns true when any user profile tag aligns with the room's icon or keywords. */
export function isRoomMatchingTags(
  room: Pick<ContextRoom, 'iconKey' | 'keywords' | 'topic'>,
  profileTags: readonly string[],
): boolean {
  if (profileTags.length === 0) return false;
  const normTags = profileTags.map(normalizeForMatch);
  const normKeywords = [...room.keywords, room.topic].map(normalizeForMatch);
  for (const tag of normTags) {
    if (!tag) continue;
    if ((tag.includes('dev') || tag.includes('rust')) && room.iconKey === 'code') return true;
    if (tag.includes('gamer') && room.iconKey === 'gamepad') return true;
    if (tag.includes('music') && room.iconKey === 'music') return true;
    if (tag.includes('estud') && room.iconKey === 'book') return true;
    if ((tag.includes('stream') || tag.includes('design')) && room.iconKey === 'sparkles') {
      return true;
    }
    if (normKeywords.some((kw) => kw.includes(tag) || tag.includes(kw))) return true;
  }
  return false;
}

/** Pure helper creating a new ephemeral ContextRoom with 10-minute inactivity TTL. */
export function createContextRoom(
  input: SpawnContextRoomInput = {},
  members: readonly Member[] = [],
  profileTags: readonly string[] = [],
): ContextRoom {
  const now = input.now ?? Date.now();
  const serverId = (input.serverId ?? 'global').trim() || 'global';
  const detected =
    input.messages && input.messages.length > 0
      ? detectTopicFromMessages(input.messages)
      : detectTopicFromMessages(
          input.topic || input.title
            ? [{ content: `${input.topic ?? ''} ${input.title ?? ''}`.trim() }]
            : [],
        );

  const topic = (input.topic?.trim() || detected.topic).slice(0, 80);
  const title = (input.title?.trim() || input.topic?.trim() || detected.title).slice(0, 80);
  const iconKey = input.iconKey ?? detected.iconKey;
  const keywords = sanitizeStringArray(
    input.keywords && input.keywords.length > 0 ? input.keywords : detected.keywords,
    8,
    32,
  );
  const pinnedNotes = sanitizeStringArray(
    [...(detected.pinnedNotes ?? []), ...(input.pinnedNotes ?? [])],
    12,
    160,
  );

  const creatorId = input.creatorUserId?.trim();
  const baseInterested = input.interestedUserIds
    ? [...input.interestedUserIds]
    : members.map((m) => m.userId);
  if (creatorId) {
    baseInterested.unshift(creatorId);
  } else if (baseInterested.length === 0 && isRoomMatchingTags({ iconKey, keywords, topic }, profileTags)) {
    // Keep interestedUserIds empty when no member IDs or creatorUserId were supplied.
  }

  const baseActive = [...(input.activeParticipantIds ?? [])];
  if (creatorId && !baseActive.includes(creatorId)) {
    baseActive.push(creatorId);
  }

  const rand = Math.random().toString(36).slice(2, 7);
  return {
    id: `ctx-${now}-${rand}`,
    serverId,
    topic,
    title,
    iconKey,
    keywords,
    interestedUserIds: sanitizeStringArray(baseInterested, 50, 128),
    activeParticipantIds: sanitizeStringArray(baseActive, 50, 128),
    pinnedNotes,
    createdAt: now,
    lastActivityAt: now,
    expiresAt: now + CONTEXT_ROOM_TTL_MS,
    status: 'active',
  };
}

/** Pure helper morphing an existing room's topic, title, iconKey, and pinned notes dynamically. */
export function morphContextRoomTopic(
  room: ContextRoom,
  newMessagesOrTopic: string | TopicMessageInput[] | Partial<DetectedTopic>,
  now: number = Date.now(),
): ContextRoom {
  let nextTopic = room.topic;
  let nextTitle = room.title;
  let nextIcon = room.iconKey;
  let nextKeywords = room.keywords;
  let extraNotes: string[] = [];

  if (Array.isArray(newMessagesOrTopic)) {
    if (newMessagesOrTopic.length > 0) {
      const detected = detectTopicFromMessages(newMessagesOrTopic);
      nextTopic = detected.topic;
      nextTitle = detected.title;
      nextIcon = detected.iconKey;
      nextKeywords = detected.keywords;
      extraNotes = detected.pinnedNotes;
    }
  } else if (typeof newMessagesOrTopic === 'string') {
    const raw = newMessagesOrTopic.trim().slice(0, 80);
    if (raw) {
      const detected = detectTopicFromMessages([{ content: raw }]);
      const matchedRule = TOPIC_RULES.find((r) => r.topic === detected.topic);
      nextTopic = matchedRule ? matchedRule.topic : raw;
      nextTitle = matchedRule && raw.length > 28 ? matchedRule.title : raw;
      nextIcon = detected.iconKey;
      nextKeywords = detected.keywords.length > 0 ? detected.keywords : [raw.toLowerCase()];
      extraNotes = detected.pinnedNotes;
    }
  } else if (newMessagesOrTopic && typeof newMessagesOrTopic === 'object') {
    if (newMessagesOrTopic.topic?.trim()) nextTopic = newMessagesOrTopic.topic.trim().slice(0, 80);
    if (newMessagesOrTopic.title?.trim()) nextTitle = newMessagesOrTopic.title.trim().slice(0, 80);
    else if (newMessagesOrTopic.topic?.trim()) nextTitle = nextTopic;
    if (newMessagesOrTopic.iconKey) nextIcon = newMessagesOrTopic.iconKey;
    if (newMessagesOrTopic.keywords) {
      nextKeywords = sanitizeStringArray(newMessagesOrTopic.keywords, 8, 32);
    }
    if (newMessagesOrTopic.pinnedNotes) {
      extraNotes = newMessagesOrTopic.pinnedNotes;
    }
  }

  return {
    ...room,
    topic: nextTopic,
    title: nextTitle,
    iconKey: nextIcon,
    keywords: nextKeywords,
    pinnedNotes: sanitizeStringArray([...room.pinnedNotes, ...extraNotes], 12, 160),
    lastActivityAt: now,
    expiresAt: now + CONTEXT_ROOM_TTL_MS,
    status: 'active',
  };
}

/** Pure helper marking active rooms whose TTL has elapsed as `archived`. */
export function archiveExpiredContextRooms(
  rooms: readonly ContextRoom[],
  now: number = Date.now(),
): { rooms: ContextRoom[]; changed: boolean } {
  let changed = false;
  const next = rooms.map((room) => {
    if (room.status === 'active' && now >= room.expiresAt) {
      changed = true;
      return { ...room, status: 'archived' as const };
    }
    return room;
  });
  return { rooms: next, changed };
}

/**
 * React hook managing Dynamic Context Rooms (`velt.contextRooms.v1`),
 * synced across components via `useBusStorageSync` on `ui.layout.requested`.
 */
export function useContextRooms(
  serverId: string | null,
  members: readonly Member[] = [],
  profileTags: readonly string[] = [],
  options?: ContextRoomsOptions,
): ContextRoomsResult {
  const bus = options?.bus ?? veltSwarmBus;
  const resolveStorage = useCallback(
    (): StorageLike | null =>
      options?.storage !== undefined ? options.storage : safeBrowserStorage(),
    [options?.storage],
  );

  const [rooms, setRooms] = useState<ContextRoom[]>(() =>
    loadContextRooms(resolveStorage(), Date.now()),
  );
  const roomsRef = useRef<ContextRoom[]>(rooms);
  roomsRef.current = rooms;
  const selfPublishingRef = useRef(false);

  useBusStorageSync({
    bus,
    topic: 'ui.layout.requested',
    storageKey: CONTEXT_ROOMS_KEY,
    hasExplicitStorage: options?.storage !== undefined,
    resolveStorage,
    loadFromStorage: (storage) => loadContextRooms(storage, Date.now()),
    shouldIgnoreEvent: (event) =>
      event.agent !== 'AgentContextAwareness' ||
      !(event.payload && typeof event.payload === 'object' && 'contextRooms' in event.payload),
    fromEvent: (event) => {
      const payload = event.payload;
      if (!payload || typeof payload !== 'object' || !('contextRooms' in payload)) return null;
      return sanitizeContextRoomList(
        (payload as { contextRooms?: unknown }).contextRooms,
        event.timestamp,
      );
    },
    stateRef: roomsRef,
    selfPublishingRef,
    onSync: setRooms,
  });

  const commitRooms = useCallback(
    (
      nextRooms: ContextRoom[],
      summary: string,
      payload: Record<string, unknown>,
      emitHealth = false,
    ): void => {
      const trimmed = nextRooms.slice(-MAX_STORED_ROOMS);
      roomsRef.current = trimmed;
      saveContextRooms(resolveStorage(), trimmed);
      setRooms(trimmed);
      selfPublishingRef.current = true;
      try {
        bus.publish('ui.layout.requested', 'AgentContextAwareness', summary, {
          ...payload,
          contextRooms: trimmed,
        });
        if (emitHealth) {
          const activeCount = trimmed.filter(
            (r) => r.status === 'active' && (serverId === null || r.serverId === serverId),
          ).length;
          bus.publish('server.health.reported', 'AgentServerHub', summary, {
            serverId,
            activeContextRooms: activeCount,
          });
        }
      } finally {
        selfPublishingRef.current = false;
      }
    },
    [bus, resolveStorage, serverId],
  );

  const archiveExpiredRooms = useCallback(
    (now: number = Date.now()): ContextRoom[] => {
      const { rooms: next, changed } = archiveExpiredContextRooms(roomsRef.current, now);
      if (changed) {
        commitRooms(next, 'Salas de contexto inativas arquivadas após 10 min', {
          action: 'archive_expired',
          now,
        }, true);
      }
      return next;
    },
    [commitRooms],
  );

  // Periodically check TTL so idle rooms auto-archive cleanly at 10 minutes.
  const hasActiveRooms = useMemo(
    () => rooms.some((r) => r.status === 'active'),
    [rooms],
  );
  useEffect(() => {
    if (!hasActiveRooms) return;
    const timer = setInterval(() => {
      archiveExpiredRooms(Date.now());
    }, 15_000);
    return () => clearInterval(timer);
  }, [archiveExpiredRooms, hasActiveRooms]);

  const spawnContextRoom = useCallback(
    (input: SpawnContextRoomInput = {}): ContextRoom => {
      const now = input.now ?? Date.now();
      const { rooms: cleaned } = archiveExpiredContextRooms(roomsRef.current, now);
      const created = createContextRoom(
        {
          ...input,
          serverId: input.serverId ?? serverId ?? 'global',
          now,
        },
        members,
        profileTags,
      );
      const next = [...cleaned, created];
      commitRooms(
        next,
        `Sala de contexto "${created.title}" criada`,
        { action: 'spawn', roomId: created.id, serverId: created.serverId },
        true,
      );
      return created;
    },
    [commitRooms, members, profileTags, serverId],
  );

  const updateRoomById = useCallback(
    (
      roomId: string,
      updater: (room: ContextRoom) => ContextRoom,
      summary: (updated: ContextRoom) => string,
      payload: (updated: ContextRoom) => Record<string, unknown>,
      emitHealth = false,
    ): ContextRoom | null => {
      const idx = roomsRef.current.findIndex((r) => r.id === roomId);
      if (idx < 0) return null;
      const updated = updater(roomsRef.current[idx]);
      const next = [...roomsRef.current];
      next[idx] = updated;
      commitRooms(next, summary(updated), payload(updated), emitHealth);
      return updated;
    },
    [commitRooms],
  );

  const morphRoomTopic = useCallback(
    (
      roomId: string,
      newMessagesOrTopic: string | TopicMessageInput[] | Partial<DetectedTopic>,
      now: number = Date.now(),
    ): ContextRoom | null =>
      updateRoomById(
        roomId,
        (room) => morphContextRoomTopic(room, newMessagesOrTopic, now),
        (morphed) => `Sala adaptada para "${morphed.title}"`,
        (morphed) => ({
          action: 'morph',
          roomId,
          topic: morphed.topic,
          iconKey: morphed.iconKey,
        }),
      ),
    [updateRoomById],
  );

  const touchRoomActivity = useCallback(
    (roomId: string, now: number = Date.now()): ContextRoom | null =>
      updateRoomById(
        roomId,
        (room) => ({
          ...room,
          lastActivityAt: now,
          expiresAt: now + CONTEXT_ROOM_TTL_MS,
          status: 'active',
        }),
        () => 'Atividade registrada na sala de contexto',
        () => ({ action: 'touch', roomId, now }),
      ),
    [updateRoomById],
  );

  const joinContextRoom = useCallback(
    (roomId: string, userId: string, now: number = Date.now()): ContextRoom | null => {
      const cleanUserId = userId.trim();
      if (!cleanUserId) return null;
      return updateRoomById(
        roomId,
        (room) => ({
          ...room,
          interestedUserIds: sanitizeStringArray([...room.interestedUserIds, cleanUserId], 50, 128),
          activeParticipantIds: sanitizeStringArray(
            [...room.activeParticipantIds, cleanUserId],
            50,
            128,
          ),
          lastActivityAt: now,
          expiresAt: now + CONTEXT_ROOM_TTL_MS,
          status: 'active',
        }),
        (joined) => `Participante entrou na sala "${joined.title}"`,
        () => ({ action: 'join', roomId, userId: cleanUserId }),
      );
    },
    [updateRoomById],
  );

  const leaveContextRoom = useCallback(
    (roomId: string, userId: string): ContextRoom | null => {
      const cleanUserId = userId.trim();
      if (!cleanUserId) return null;
      return updateRoomById(
        roomId,
        (room) => ({
          ...room,
          activeParticipantIds: room.activeParticipantIds.filter((id) => id !== cleanUserId),
        }),
        () => 'Participante saiu da sala de contexto',
        () => ({ action: 'leave', roomId, userId: cleanUserId }),
      );
    },
    [updateRoomById],
  );

  const archiveRoom = useCallback(
    (roomId: string): ContextRoom | null =>
      updateRoomById(
        roomId,
        (room) => ({ ...room, status: 'archived' }),
        (archived) => `Sala "${archived.title}" arquivada`,
        () => ({ action: 'archive', roomId }),
        true,
      ),
    [updateRoomById],
  );

  const addPinnedNote = useCallback(
    (roomId: string, note: string, now: number = Date.now()): ContextRoom | null => {
      const cleanNote = note.trim().slice(0, 160);
      if (!cleanNote) return null;
      return updateRoomById(
        roomId,
        (room) => ({
          ...room,
          pinnedNotes: sanitizeStringArray([...room.pinnedNotes, cleanNote], 12, 160),
          lastActivityAt: now,
          expiresAt: now + CONTEXT_ROOM_TTL_MS,
          status: 'active',
        }),
        () => 'Nota fixada na sala de contexto',
        () => ({ action: 'pin_note', roomId }),
      );
    },
    [updateRoomById],
  );

  const suggestTopicFromMessages = useCallback(
    (messages: TopicMessageInput[]): DetectedTopic => detectTopicFromMessages(messages),
    [],
  );

  const scopedRooms = useMemo(
    () => (serverId ? rooms.filter((r) => r.serverId === serverId) : rooms),
    [rooms, serverId],
  );

  const activeRooms = useMemo(
    () =>
      scopedRooms
        .filter((r) => r.status === 'active')
        .sort((a, b) => b.lastActivityAt - a.lastActivityAt),
    [scopedRooms],
  );

  const archivedRooms = useMemo(
    () =>
      scopedRooms
        .filter((r) => r.status === 'archived')
        .sort((a, b) => b.lastActivityAt - a.lastActivityAt),
    [scopedRooms],
  );

  return {
    activeRooms,
    archivedRooms,
    allRooms: scopedRooms,
    archivedCount: archivedRooms.length,
    spawnContextRoom,
    morphRoomTopic,
    touchRoomActivity,
    joinContextRoom,
    leaveContextRoom,
    archiveExpiredRooms,
    archiveRoom,
    addPinnedNote,
    suggestTopicFromMessages,
  };
}
