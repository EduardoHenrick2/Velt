// client/src/swarm/serendipityEngine.ts
//
// Serendipity Engine (Feature 4):
// Pure complementary skill matching + Random Coffee event generator
// (AgentInnovationLayer + AgentSocialGraph), persisted in velt.serendipity.v1.

import { useCallback, useMemo, useRef, useState } from 'react';
import type { StorageLike } from '../services/lobbyPrefs';
import type { AuthUser } from '../types/api';
import {
  readJsonStorage,
  safeBrowserStorage,
  type SwarmBus,
  useBusStorageSync,
  veltSwarmBus,
  writeJsonStorage,
} from './bus';
import type { UserProfilePrefs } from './profileEngine';
import type { SocialFriendInput } from './socialAndServerAgents';

export const SERENDIPITY_STORAGE_KEY = 'velt.serendipity.v1';

export interface ComplementaryMatch {
  id: string;
  friendId: string;
  friendName: string;
  userTag: string;
  friendTag: string;
  suggestedGroupName: string;
  reason: string;
  icebreaker: string;
  status: 'online' | 'offline';
  score: number;
}

export interface RandomCoffeeParticipant {
  id: string;
  name: string;
  tag: string;
}

export interface RandomCoffeeEvent {
  id: string;
  title: 'Café Aleatório do Swarm';
  scheduledLabel: string;
  participants: RandomCoffeeParticipant[];
  icebreakers: string[];
  topic: string;
  createdAt: number;
}

export interface SerendipityState {
  dismissedMatchIds: string[];
  activeCoffee: RandomCoffeeEvent | null;
  shuffleNonce: number;
  lastShuffledAt: number | null;
}

export interface SerendipityOptions {
  storage?: StorageLike | null;
  bus?: SwarmBus;
}

export interface SerendipityResult {
  matches: ComplementaryMatch[];
  allMatchesCount: number;
  dismissedCount: number;
  randomCoffee: RandomCoffeeEvent;
  shuffleRandomCoffee: () => RandomCoffeeEvent;
  dismissMatch: (id: string) => void;
  restoreDismissedMatches: () => void;
}

interface PairingTemplate {
  groupName: string;
  reason: string;
  icebreaker: string;
}

const COMPLEMENTARY_PAIRINGS: Record<string, PairingTemplate> = {
  'dev::design': {
    groupName: 'Product & Craft Lab',
    reason: 'Engenharia e design visual juntos transformam ideias brutas em interfaces memoráveis.',
    icebreaker: 'Qual micro-interação ou fluxo de app você gostaria de redesenhar esta semana?',
  },
  'dev::streamer': {
    groupName: 'Build & Live Showcase',
    reason: 'Dev + Streamer é a dupla ideal para testar builds ao vivo e colher feedback em tempo real.',
    icebreaker: 'Se fizéssemos uma live mostrando um projeto do zero hoje, o que criaríamos?',
  },
  'dev::gamer': {
    groupName: 'Low-Latency Lab & Play',
    reason: 'Foco em performance de engenharia combinado com instinto competitivo de gameplay.',
    icebreaker: 'Qual ajuste de setup ou rede mais melhorou suas partidas ultimamente?',
  },
  'dev::estudos': {
    groupName: 'Clube de Código & Estudos',
    reason: 'Prática de arquitetura e pesquisa conceitual se aceleram em sessões curtas de troca.',
    icebreaker: 'Qual conceito técnico ou artigo você está explorando agora?',
  },
  'dev::músico': {
    groupName: 'Synth & Code Jam',
    reason: 'Lógica de programação e sensibilidade musical criam ótimas ferramentas e trilhas de foco.',
    icebreaker: 'Você prefere programar ouvindo lo-fi instrumental ou algo mais energético?',
  },
  'músico::gamer': {
    groupName: 'Soundtrack & Chill Squad',
    reason: 'Energia de squad somada a curadoria sonora para calls leves e partidas longas.',
    icebreaker: 'Qual trilha sonora de jogo você ouviria em loop fora da partida?',
  },
  'músico::streamer': {
    groupName: 'Estúdio Criativo P2P',
    reason: 'Identidade sonora e transmissão ao vivo elevam qualquer sala ou conteúdo compartilhado.',
    icebreaker: 'Que vibe musical combina mais com a abertura de uma transmissão sua?',
  },
  'músico::design': {
    groupName: 'Áudio & Estética Studio',
    reason: 'Ritmo musical e direção visual formam experiências imersivas únicas.',
    icebreaker: 'Se um álbum recente seu virasse paleta de cores, quais tons teria?',
  },
  'músico::estudos': {
    groupName: 'Foco & Lo-Fi Room',
    reason: 'Playlists calibradas reduzem distrações e mantêm o ritmo em blocos de estudo.',
    icebreaker: 'Qual BPM ou estilo instrumental te ajuda a entrar em flow mais rápido?',
  },
  'gamer::streamer': {
    groupName: 'Squad ao Vivo 1080p60',
    reason: 'Parceria natural para calls dinâmicas, jogadas cooperativas e highlights em alta qualidade.',
    icebreaker: 'Qual jogo está rendendo as melhores histórias em call nesta semana?',
  },
  'gamer::design': {
    groupName: 'HUD & Gameplay Lab',
    reason: 'Visão de jogador encontra olhar estético para HUDs, overlays e experiências interativas.',
    icebreaker: 'Qual jogo tem a interface mais limpa ou satisfatória que você já jogou?',
  },
  'estudos::streamer': {
    groupName: 'Study With Me Co-op',
    reason: 'Disciplina de estudo combinada com presença leve ajuda a manter constância diária.',
    icebreaker: 'Qual técnica de foco (Pomodoro, blocos longos ou notas) funciona melhor para você?',
  },
};

const COMPLEMENTARY_TARGETS: Record<string, readonly string[]> = {
  dev: ['Design', 'Streamer', 'Gamer', 'Estudos', 'Músico'],
  backend: ['Design', 'Streamer', 'Gamer', 'Estudos'],
  rust: ['Design', 'Streamer', 'Gamer', 'Estudos'],
  design: ['Dev', 'Streamer', 'Músico', 'Gamer'],
  streamer: ['Dev', 'Gamer', 'Músico', 'Design'],
  gamer: ['Músico', 'Streamer', 'Dev', 'Design'],
  músico: ['Gamer', 'Streamer', 'Design', 'Estudos', 'Dev'],
  estudos: ['Dev', 'Músico', 'Streamer', 'Design'],
};

const COFFEE_TOPICS: readonly string[] = [
  'Bastidores de setups, ferramentas e atalhos favoritos',
  'Descobertas musicais, jogos e séries da semana',
  'Ideias rápidas de side-projects sem compromisso',
  'Café sem pauta: curiosidades e boas conversas em 15 min',
];

const COFFEE_SLOTS: readonly string[] = [
  'Agora • Pausa Rápida (15 min)',
  'Hoje • 16:30 (15 min)',
  'Hoje • 19:00 (15 min)',
  'Amanhã • 10:30 (15 min)',
];

const FALLBACK_COMPLEMENT_POOL: readonly string[] = ['Design', 'Streamer', 'Músico', 'Dev', 'Gamer'];

function normalizeTagKey(tag: string): string {
  const lower = tag.trim().toLowerCase();
  if (lower.includes('músic') || lower.includes('music')) return 'músico';
  if (lower.includes('backend') || lower.includes('rust') || lower.includes('dev') || lower.includes('code')) {
    return 'dev';
  }
  if (lower.includes('design') || lower.includes('ui') || lower.includes('ux')) return 'design';
  if (lower.includes('stream')) return 'streamer';
  if (lower.includes('game') || lower.includes('jog')) return 'gamer';
  if (lower.includes('estud')) return 'estudos';
  return lower;
}

function displayTag(tag: string): string {
  const clean = tag.trim();
  if (!clean) return 'Comunidade';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function stableHash(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function inferTagsFromText(text: string): string[] {
  const lower = text.toLowerCase();
  const tags: string[] = [];
  if (/\b(dev|rust|react|code|backend|api|ts|go)\b/.test(lower)) tags.push('Dev');
  if (/\b(design|figma|ui|ux|arte)\b/.test(lower)) tags.push('Design');
  if (/\b(stream|live|twitch|obs)\b/.test(lower)) tags.push('Streamer');
  if (/\b(music|músic|spotify|lofi|som|guitar)\b/.test(lower)) tags.push('Músico');
  if (/\b(jog|game|valorant|cs2|lol|squad|fps)\b/.test(lower)) tags.push('Gamer');
  if (/\b(estud|livro|curso|facul|docs)\b/.test(lower)) tags.push('Estudos');
  return tags;
}

function resolveUserTags(
  profilePrefs: Pick<UserProfilePrefs, 'tags' | 'bio' | 'customStatus'>,
): string[] {
  const explicit = profilePrefs.tags.map((t) => t.trim()).filter(Boolean);
  if (explicit.length > 0) return explicit;
  const inferred = inferTagsFromText(`${profilePrefs.bio} ${profilePrefs.customStatus}`);
  return inferred.length > 0 ? inferred : ['Dev', 'Gamer'];
}

function resolveFriendTags(friend: SocialFriendInput, userTags: readonly string[]): string[] {
  const explicit = (friend.tags ?? []).map((t) => t.trim()).filter(Boolean);
  if (explicit.length > 0) return explicit;

  const fromActivity = inferTagsFromText(`${friend.activity ?? ''} ${friend.username}`);
  if (friend.isGaming && !fromActivity.includes('Gamer')) {
    fromActivity.unshift('Gamer');
  }
  if (fromActivity.length > 0) return fromActivity;

  // Deterministic affinity suggestion when online members carry no explicit tag metadata yet.
  const primaryKey = normalizeTagKey(userTags[0] ?? 'dev');
  const preferredPool = COMPLEMENTARY_TARGETS[primaryKey] ?? FALLBACK_COMPLEMENT_POOL;
  const idx = stableHash(friend.id || friend.username) % preferredPool.length;
  return [preferredPool[idx]];
}

function lookupPairing(tagA: string, tagB: string): PairingTemplate {
  const keyA = normalizeTagKey(tagA);
  const keyB = normalizeTagKey(tagB);
  const direct = COMPLEMENTARY_PAIRINGS[`${keyA}::${keyB}`];
  if (direct) return direct;
  const reverse = COMPLEMENTARY_PAIRINGS[`${keyB}::${keyA}`];
  if (reverse) return reverse;

  if (keyA !== keyB) {
    return {
      groupName: `${displayTag(tagA)} × ${displayTag(tagB)} Hub`,
      reason: `Perfis complementares (${displayTag(tagA)} e ${displayTag(tagB)}) geram conversas e ideias fora da bolha.`,
      icebreaker: `Como você conecta sua rotina de ${displayTag(tagB)} com o que curte fazer no Velt?`,
    };
  }

  return {
    groupName: `Duo ${displayTag(tagA)}`,
    reason: `Afinidade direta em ${displayTag(tagA)} para trocar referências rápidas ou abrir uma sala.`,
    icebreaker: `Qual novidade de ${displayTag(tagA)} mais chamou sua atenção essa semana?`,
  };
}

function complementaryPriorityBonus(tagA: string, tagB: string): number {
  const keyA = normalizeTagKey(tagA);
  const keyB = normalizeTagKey(tagB);
  if (keyA === keyB) return 0;
  const targets = COMPLEMENTARY_TARGETS[keyA] ?? [];
  const idx = targets.findIndex((t) => normalizeTagKey(t) === keyB);
  if (idx >= 0) return 45 + Math.max(0, 5 - idx);
  if (COMPLEMENTARY_PAIRINGS[`${keyA}::${keyB}`] || COMPLEMENTARY_PAIRINGS[`${keyB}::${keyA}`]) {
    return 45;
  }
  return 0;
}

/**
 * Generates complementary skill/interest matches between the current user and real friends.
 * Pending contacts and self are excluded; online friends and complementary skill pairs rank first.
 */
export function generateComplementaryMatches(
  currentUser: Pick<AuthUser, 'id' | 'username'> | null | undefined,
  profilePrefs: Pick<UserProfilePrefs, 'tags' | 'bio' | 'customStatus'>,
  friends: readonly SocialFriendInput[],
  options?: { dismissedIds?: readonly string[]; maxMatches?: number },
): ComplementaryMatch[] {
  const dismissedSet = new Set(options?.dismissedIds ?? []);
  const maxMatches = options?.maxMatches ?? 8;
  const userTags = resolveUserTags(profilePrefs);
  const results: ComplementaryMatch[] = [];

  for (const friend of friends) {
    if (!friend || !friend.id || friend.status === 'pending') continue;
    if (currentUser && friend.id === currentUser.id) continue;

    const matchId = `serendipity-${friend.id}`;
    if (dismissedSet.has(matchId)) continue;

    const friendTags = resolveFriendTags(friend, userTags);
    let bestPair: { userTag: string; friendTag: string; score: number; template: PairingTemplate } | null =
      null;

    for (const rawUTag of userTags) {
      for (const rawFTag of friendTags) {
        const uTag = displayTag(rawUTag);
        const fTag = displayTag(rawFTag);
        const compBonus = complementaryPriorityBonus(uTag, fTag);
        const distinct = normalizeTagKey(uTag) !== normalizeTagKey(fTag);
        let score = friend.status === 'online' ? 30 : 10;
        if (friend.inCall) score += 5;
        if (compBonus > 0) score += compBonus;
        else if (distinct) score += 25;
        else score += 8;

        if (!bestPair || score > bestPair.score) {
          bestPair = {
            userTag: uTag,
            friendTag: fTag,
            score,
            template: lookupPairing(uTag, fTag),
          };
        }
      }
    }

    if (!bestPair) continue;

    results.push({
      id: matchId,
      friendId: friend.id,
      friendName: friend.username,
      userTag: bestPair.userTag,
      friendTag: bestPair.friendTag,
      suggestedGroupName: bestPair.template.groupName,
      reason: bestPair.template.reason,
      icebreaker: bestPair.template.icebreaker,
      status: friend.status === 'online' ? 'online' : 'offline',
      score: bestPair.score,
    });
  }

  return results
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.friendName.localeCompare(b.friendName, undefined, { sensitivity: 'base' }),
    )
    .slice(0, maxMatches);
}

/** Builds a Random Coffee micro-event pairing 2-3 participants with rotating icebreakers. */
export function generateRandomCoffeeEvent(
  currentUser: Pick<AuthUser, 'id' | 'username'> | null | undefined,
  profilePrefs: Pick<UserProfilePrefs, 'tags' | 'bio' | 'customStatus'>,
  friends: readonly SocialFriendInput[],
  shuffleNonce = 0,
  now: number = Date.now(),
): RandomCoffeeEvent {
  const userTags = resolveUserTags(profilePrefs);
  const selfParticipant: RandomCoffeeParticipant = {
    id: currentUser?.id ?? 'self',
    name: currentUser?.username ?? 'Você',
    tag: displayTag(userTags[0] ?? 'Dev'),
  };

  const eligible = friends
    .filter((f) => f && f.id && f.status !== 'pending' && (!currentUser || f.id !== currentUser.id))
    .sort((a, b) => {
      const aOnline = a.status === 'online' ? 0 : 1;
      const bOnline = b.status === 'online' ? 0 : 1;
      return aOnline - bOnline || a.username.localeCompare(b.username, undefined, { sensitivity: 'base' });
    });

  const onlineFirst = eligible.filter((f) => f.status === 'online');
  const pool = onlineFirst.length > 0 ? onlineFirst : eligible;

  const pickedFriends: RandomCoffeeParticipant[] = [];
  if (pool.length > 0) {
    const pickCount = Math.min(2, pool.length);
    const startIdx = Math.abs(shuffleNonce) % pool.length;
    for (let i = 0; i < pickCount; i += 1) {
      const candidate = pool[(startIdx + i) % pool.length];
      const fTags = resolveFriendTags(candidate, userTags);
      pickedFriends.push({
        id: candidate.id,
        name: candidate.username,
        tag: displayTag(fTags[0] ?? 'Comunidade'),
      });
    }
  }

  const participants = [selfParticipant, ...pickedFriends];
  const topic = COFFEE_TOPICS[Math.abs(shuffleNonce) % COFFEE_TOPICS.length];
  const scheduledLabel = COFFEE_SLOTS[Math.abs(shuffleNonce) % COFFEE_SLOTS.length];

  const firstPartner = pickedFriends[0];
  const pairingIcebreaker = firstPartner
    ? lookupPairing(selfParticipant.tag, firstPartner.tag).icebreaker
    : 'Convide um amigo online para destravar uma pausa rápida de 15 min com perguntas de quebra-gelo!';

  const icebreakers = firstPartner
    ? [
        pairingIcebreaker,
        `O que ${firstPartner.name} e ${selfParticipant.name} fariam juntos em um projeto relâmpago de 1 hora?`,
        'Qual ferramenta, jogo ou música descobriu esta semana e recomendaria sem pensar?',
      ]
    : [
        pairingIcebreaker,
        'Adicione tags como Dev, Gamer ou Músico no perfil para gerar duplas complementares.',
        'Qual projeto ou partida você quer tirar do papel hoje?',
      ];

  return {
    id: `coffee-${now}-${shuffleNonce}`,
    title: 'Café Aleatório do Swarm',
    scheduledLabel,
    participants,
    icebreakers,
    topic,
    createdAt: now,
  };
}

function sanitizeRandomCoffee(raw: unknown): RandomCoffeeEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== 'string' || !rec.id.trim()) return null;
  if (!Array.isArray(rec.participants) || rec.participants.length === 0) return null;

  const participants: RandomCoffeeParticipant[] = [];
  for (const item of rec.participants) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    if (typeof p.id === 'string' && typeof p.name === 'string' && typeof p.tag === 'string') {
      participants.push({ id: p.id, name: p.name, tag: p.tag });
    }
  }
  if (participants.length === 0) return null;

  const icebreakers = Array.isArray(rec.icebreakers)
    ? rec.icebreakers.filter((q): q is string => typeof q === 'string' && q.trim().length > 0).slice(0, 5)
    : [];

  return {
    id: rec.id,
    title: 'Café Aleatório do Swarm',
    scheduledLabel:
      typeof rec.scheduledLabel === 'string' && rec.scheduledLabel.trim()
        ? rec.scheduledLabel
        : COFFEE_SLOTS[0],
    participants,
    icebreakers: icebreakers.length > 0 ? icebreakers : [COFFEE_TOPICS[0]],
    topic:
      typeof rec.topic === 'string' && rec.topic.trim() ? rec.topic : COFFEE_TOPICS[0],
    createdAt:
      typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt)
        ? rec.createdAt
        : Date.now(),
  };
}

function sanitizeSerendipityState(raw: unknown): SerendipityState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      dismissedMatchIds: [],
      activeCoffee: null,
      shuffleNonce: 0,
      lastShuffledAt: null,
    };
  }
  const rec = raw as Record<string, unknown>;
  const dismissedMatchIds = Array.isArray(rec.dismissedMatchIds)
    ? [...new Set(rec.dismissedMatchIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
        .slice(0, 100)
    : [];

  const shuffleNonce =
    typeof rec.shuffleNonce === 'number' && Number.isFinite(rec.shuffleNonce) && rec.shuffleNonce >= 0
      ? Math.floor(rec.shuffleNonce)
      : 0;
  const lastShuffledAt =
    typeof rec.lastShuffledAt === 'number' && Number.isFinite(rec.lastShuffledAt)
      ? rec.lastShuffledAt
      : null;

  return {
    dismissedMatchIds,
    activeCoffee: sanitizeRandomCoffee(rec.activeCoffee),
    shuffleNonce,
    lastShuffledAt,
  };
}

/** Loads persisted Serendipity Engine state from `velt.serendipity.v1`. */
export function loadSerendipityState(
  storage: StorageLike | null = safeBrowserStorage(),
): SerendipityState {
  const parsed = readJsonStorage<unknown>(storage, SERENDIPITY_STORAGE_KEY);
  return sanitizeSerendipityState(parsed);
}

/** Saves Serendipity Engine state safely to localStorage. */
export function saveSerendipityState(
  storage: StorageLike | null,
  state: SerendipityState,
): void {
  writeJsonStorage(storage, SERENDIPITY_STORAGE_KEY, state);
}

/**
 * React hook orchestrating Complementary Matches and Random Coffee events (`velt.serendipity.v1`),
 * synced across FriendsView and HomeOverview via `useBusStorageSync`.
 */
export function useSerendipityEngine(
  currentUser: Pick<AuthUser, 'id' | 'username'> | null | undefined,
  profilePrefs: Pick<UserProfilePrefs, 'tags' | 'bio' | 'customStatus'>,
  friends: readonly SocialFriendInput[],
  options?: SerendipityOptions,
): SerendipityResult {
  const bus = options?.bus ?? veltSwarmBus;
  const resolveStorage = useCallback(
    (): StorageLike | null =>
      options?.storage !== undefined ? options.storage : safeBrowserStorage(),
    [options?.storage],
  );

  const [state, setState] = useState<SerendipityState>(() =>
    loadSerendipityState(resolveStorage()),
  );
  const stateRef = useRef<SerendipityState>(state);
  stateRef.current = state;
  const selfPublishingRef = useRef(false);

  useBusStorageSync({
    bus,
    topic: 'innovation.idea.generated',
    storageKey: SERENDIPITY_STORAGE_KEY,
    hasExplicitStorage: options?.storage !== undefined,
    resolveStorage,
    loadFromStorage: loadSerendipityState,
    shouldIgnoreEvent: (event) =>
      !(event.payload && typeof event.payload === 'object' && 'serendipity' in event.payload),
    fromEvent: (event) => {
      const payload = event.payload;
      if (!payload || typeof payload !== 'object' || !('serendipity' in payload)) return null;
      return sanitizeSerendipityState((payload as { serendipity?: unknown }).serendipity);
    },
    stateRef,
    selfPublishingRef,
    onSync: setState,
  });

  const commitState = useCallback(
    (next: SerendipityState, summary: string, extraPayload: Record<string, unknown>): void => {
      stateRef.current = next;
      saveSerendipityState(resolveStorage(), next);
      setState(next);
      selfPublishingRef.current = true;
      try {
        bus.publish('innovation.idea.generated', 'AgentSocialGraph', summary, {
          ...extraPayload,
          serendipity: next,
        });
      } finally {
        selfPublishingRef.current = false;
      }
    },
    [bus, resolveStorage],
  );

  const allMatches = useMemo(
    () => generateComplementaryMatches(currentUser, profilePrefs, friends),
    [currentUser, friends, profilePrefs],
  );

  const matches = useMemo(() => {
    const dismissed = new Set(state.dismissedMatchIds);
    return allMatches.filter((m) => !dismissed.has(m.id));
  }, [allMatches, state.dismissedMatchIds]);

  const dismissedCount = Math.max(0, allMatches.length - matches.length);

  const randomCoffee = useMemo(() => {
    const saved = state.activeCoffee;
    const eligibleIds = new Set(
      friends
        .filter((f) => f.status !== 'pending' && (!currentUser || f.id !== currentUser.id))
        .map((f) => f.id),
    );
    // Use persisted coffee event if all non-self participants still exist (or no friends exist yet).
    if (saved) {
      const remoteParticipants = saved.participants.filter(
        (p) => p.id !== (currentUser?.id ?? 'self'),
      );
      const stillValid =
        remoteParticipants.length > 0 && remoteParticipants.every((p) => eligibleIds.has(p.id));
      if (stillValid || (eligibleIds.size === 0 && remoteParticipants.length === 0)) {
        return saved;
      }
    }
    return generateRandomCoffeeEvent(
      currentUser,
      profilePrefs,
      friends,
      state.shuffleNonce,
    );
  }, [currentUser, friends, profilePrefs, state.activeCoffee, state.shuffleNonce]);

  const shuffleRandomCoffee = useCallback((): RandomCoffeeEvent => {
    const nextNonce = stateRef.current.shuffleNonce + 1;
    const now = Date.now();
    const nextCoffee = generateRandomCoffeeEvent(
      currentUser,
      profilePrefs,
      friends,
      nextNonce,
      now,
    );
    const nextState: SerendipityState = {
      ...stateRef.current,
      activeCoffee: nextCoffee,
      shuffleNonce: nextNonce,
      lastShuffledAt: now,
    };
    commitState(nextState, 'Novo Café Aleatório do Swarm sorteado', {
      action: 'shuffle_coffee',
      coffeeId: nextCoffee.id,
    });
    return nextCoffee;
  }, [commitState, currentUser, friends, profilePrefs]);

  const dismissMatch = useCallback(
    (id: string): void => {
      const cleanId = id.trim();
      if (!cleanId || stateRef.current.dismissedMatchIds.includes(cleanId)) return;
      const nextState: SerendipityState = {
        ...stateRef.current,
        dismissedMatchIds: [...stateRef.current.dismissedMatchIds, cleanId].slice(-100),
      };
      commitState(nextState, 'Sugestão de serendipidade dispensada', {
        action: 'dismiss_match',
        matchId: cleanId,
      });
    },
    [commitState],
  );

  const restoreDismissedMatches = useCallback((): void => {
    if (stateRef.current.dismissedMatchIds.length === 0) return;
    const nextState: SerendipityState = {
      ...stateRef.current,
      dismissedMatchIds: [],
    };
    commitState(nextState, 'Sugestões de serendipidade restauradas', {
      action: 'restore_matches',
    });
  }, [commitState]);

  return {
    matches,
    allMatchesCount: allMatches.length,
    dismissedCount,
    randomCoffee,
    shuffleRandomCoffee,
    dismissMatch,
    restoreDismissedMatches,
  };
}
