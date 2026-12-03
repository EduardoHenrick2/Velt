// client/src/swarm/communityCopilot.ts
//
// Community Co-Pilot Agent (Feature 2):
// Pure client-side NLP/heuristic curation & mediation (AgentInnovationLayer + AgentSocialGraph):
// - Friction/escalation detection with calm de-escalation guidance
// - Structured Thread TL;DR generation
// - Personalized Smart Onboarding strictly over real server channels and Context Rooms

import { useEffect, useMemo, useRef } from 'react';
import type { Channel } from '../types/api';
import { type SwarmBus, veltSwarmBus } from './bus';
import { type ContextRoom, type ContextRoomIconKey, detectTopicFromMessages } from './contextRooms';

export interface CopilotMessageInput {
  id: string;
  authorName: string;
  content: string;
  createdAt?: number | string;
}

export type FrictionSeverity = 'low' | 'medium';

export interface FrictionReport {
  detected: boolean;
  severity: FrictionSeverity;
  authors: string[];
  suggestion: string;
  flaggedMessageIds: string[];
}

export interface ThreadTldr {
  channelName: string;
  summaryLine: string;
  keyTopics: string[];
  participants: string[];
  messageCount: number;
  linksCount: number;
  questionCount: number;
  generatedAt: number;
}

export interface SmartOnboardingInput {
  username: string;
  tags: readonly string[];
  textChannels: readonly Channel[];
  voiceChannels: readonly Channel[];
  activeContextRooms: readonly ContextRoom[];
}

export interface OnboardingRecommendation {
  kind: 'text_channel' | 'voice_channel' | 'context_room';
  targetId: string;
  label: string;
  reason: string;
}

export interface SmartOnboardingCard {
  greeting: string;
  headline: string;
  summary: string;
  matchedTags: string[];
  recommendedTextChannel: Channel | null;
  recommendedVoiceChannel: Channel | null;
  recommendedContextRoom: ContextRoom | null;
  recommendations: OnboardingRecommendation[];
}

export interface CommunityCopilotInput {
  messages: readonly CopilotMessageInput[];
  channelName: string;
  username: string;
  tags: readonly string[];
  textChannels: readonly Channel[];
  voiceChannels: readonly Channel[];
  activeContextRooms: readonly ContextRoom[];
}

export interface CommunityCopilotResult {
  friction: FrictionReport;
  tldr: ThreadTldr | null;
  onboarding: SmartOnboardingCard;
}

const RECENT_FRICTION_WINDOW = 20;
const URL_RE = /https?:\/\/[^\s<>)"']+/gi;

const HOSTILE_TERMS: readonly string[] = [
  'idiota',
  'burro',
  'lixo',
  'inutil',
  'imbecil',
  'otario',
  'patetico',
  'ridiculo',
  'estupido',
  'cala a boca',
  'calaboca',
  'vai se ferrar',
  'nao sabe nada',
  'voce e horrivel',
  'para de falar',
  'merda',
  'porra',
  'caralho',
  'idiot',
  'moron',
  'stupid',
  'trash',
  'useless',
  'loser',
  'pathetic',
  'shut up',
  'stfu',
  'gtfo',
  'toxic',
  'hate you',
];

const CONFRONTATIONAL_RE =
  /\b(culpa sua|voce sempre|para com isso|chega disso|ninguem pediu|nobody asked|your fault|stop ruining|para de estragar)\b/i;
const INTENSE_PUNCTUATION_RE = /!{2,}|\?!|!\?|\?{3,}/;

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const HOSTILE_REGEXES = HOSTILE_TERMS.map((term) => new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i'));

function hasExcessiveAllCaps(content: string): boolean {
  const letters = content.match(/[A-Za-zÀ-ÿ]/g);
  if (!letters || letters.length < 8) return false;
  const upperCount = letters.filter(
    (ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase(),
  ).length;
  return upperCount / letters.length >= 0.72;
}

/**
 * Analyzes recent messages for interpersonal friction (hostile PT/EN terms,
 * confrontational phrasing, or excessive ALL CAPS + intense punctuation across >= 2 authors).
 */
export function detectConversationFriction(
  messages: readonly CopilotMessageInput[],
): FrictionReport {
  const recent = messages.slice(-RECENT_FRICTION_WINDOW);
  if (recent.length === 0) {
    return {
      detected: false,
      severity: 'low',
      authors: [],
      suggestion: '',
      flaggedMessageIds: [],
    };
  }

  const flaggedAuthorSet = new Set<string>();
  const hostileAuthorSet = new Set<string>();
  const flaggedMessageIds: string[] = [];
  let hostileHits = 0;
  let capsEscalationHits = 0;

  for (const msg of recent) {
    const rawContent = msg.content?.trim() ?? '';
    if (!rawContent) continue;
    const norm = normalizeText(rawContent);
    const author = msg.authorName?.trim() || 'Participante';

    const isHostile = HOSTILE_REGEXES.some((re) => re.test(norm));
    const isConfrontational = CONFRONTATIONAL_RE.test(norm);
    const isCapsShouting = hasExcessiveAllCaps(rawContent) && INTENSE_PUNCTUATION_RE.test(rawContent);

    if (isHostile || isConfrontational || isCapsShouting) {
      if (isHostile) {
        hostileHits += 1;
        hostileAuthorSet.add(author);
      }
      if (isCapsShouting || isConfrontational) {
        capsEscalationHits += 1;
      }
      flaggedAuthorSet.add(author);
      flaggedMessageIds.push(msg.id);
    }
  }

  const authors = [...flaggedAuthorSet];
  // Require either hostile language OR escalated caps/confrontation across >= 2 distinct authors
  // so excited single-author caps ("FUNCIONOU!!") never trigger a false alarm.
  const multiAuthorEscalation = authors.length >= 2 && (hostileHits >= 1 || capsEscalationHits >= 2);
  const singleAuthorHostility = hostileHits >= 1;

  if (!multiAuthorEscalation && !singleAuthorHostility) {
    return {
      detected: false,
      severity: 'low',
      authors: [],
      suggestion: '',
      flaggedMessageIds: [],
    };
  }

  const severity: FrictionSeverity =
    hostileAuthorSet.size >= 2 || (authors.length >= 2 && hostileHits + capsEscalationHits >= 3)
      ? 'medium'
      : 'low';

  const authorsLabel =
    authors.length >= 2
      ? `${authors.slice(0, 2).join(' e ')}${authors.length > 2 ? ` (+${authors.length - 2})` : ''}`
      : authors[0];

  const suggestion =
    severity === 'medium'
      ? `Clima tenso entre ${authorsLabel}. Vale fazer uma pausa rápida, resumir os pontos objetivos ou alinhar em voz sem pressa.`
      : `Tom elevado detectado (${authorsLabel}). Que tal manter o foco no tópico e confirmar a intenção antes de responder?`;

  return {
    detected: true,
    severity,
    authors,
    suggestion,
    flaggedMessageIds,
  };
}

/**
 * Creates a concise structured TL;DR summary for a text channel thread.
 * Returns `null` when fewer than 3 messages are available.
 */
export function generateThreadTldr(
  messages: readonly CopilotMessageInput[],
  channelName: string,
  now: number = Date.now(),
): ThreadTldr | null {
  const valid = messages.filter(
    (m) => m && typeof m.content === 'string' && m.content.trim().length > 0,
  );
  if (valid.length < 3) return null;

  const participantCounts = new Map<string, number>();
  let linksCount = 0;
  let questionCount = 0;

  for (const msg of valid) {
    const author = msg.authorName?.trim() || 'Membro';
    participantCounts.set(author, (participantCounts.get(author) ?? 0) + 1);

    const urls = msg.content.match(URL_RE);
    if (urls) linksCount += urls.length;
    if (msg.content.includes('?')) questionCount += 1;
  }

  const participants = [...participantCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name]) => name);

  const detected = detectTopicFromMessages(
    valid.map((m) => ({ content: m.content, authorName: m.authorName })),
  );

  const keyTopicsSet = new Set<string>();
  if (detected.topic && detected.topic !== 'Conversa Geral') {
    keyTopicsSet.add(detected.topic);
  }
  for (const kw of detected.keywords) {
    if (keyTopicsSet.size >= 4) break;
    const clean = kw.trim();
    if (clean && !keyTopicsSet.has(clean)) {
      keyTopicsSet.add(clean);
    }
  }
  const keyTopics = keyTopicsSet.size > 0 ? [...keyTopicsSet] : ['Conversa Geral'];

  const cleanChannel = channelName.replace(/^#/, '').trim() || 'geral';
  const peopleLabel =
    participants.length <= 2
      ? participants.join(' e ')
      : `${participants.slice(0, 2).join(', ')} e +${participants.length - 2}`;

  const extras: string[] = [];
  if (linksCount > 0) extras.push(`${linksCount} ${linksCount === 1 ? 'link' : 'links'}`);
  if (questionCount > 0) {
    extras.push(`${questionCount} ${questionCount === 1 ? 'pergunta' : 'perguntas'}`);
  }
  const extraSuffix = extras.length > 0 ? ` • ${extras.join(' • ')}` : '';

  const summaryLine = `Em #${cleanChannel}, ${peopleLabel} (${valid.length} msgs) falaram sobre ${keyTopics
    .slice(0, 3)
    .join(', ')}${extraSuffix}.`;

  return {
    channelName: cleanChannel,
    summaryLine,
    keyTopics,
    participants,
    messageCount: valid.length,
    linksCount,
    questionCount,
    generatedAt: now,
  };
}

interface TagAffinityProfile {
  channelTerms: readonly string[];
  voiceTerms: readonly string[];
  roomIcons: readonly ContextRoomIconKey[];
}

const TAG_AFFINITIES: Array<{ match: RegExp; profile: TagAffinityProfile }> = [
  {
    match: /(dev|rust|code|program|backend|frontend|tech|eng)/i,
    profile: {
      channelTerms: ['dev', 'code', 'rust', 'tech', 'prog', 'api', 'eng', 'bugs', 'git', 'build'],
      voiceTerms: ['dev', 'code', 'pair', 'daily', 'standup', 'lab'],
      roomIcons: ['code'],
    },
  },
  {
    match: /(gamer|game|fps|squad|play)/i,
    profile: {
      channelTerms: ['game', 'jogo', 'jogos', 'squad', 'rank', 'fps', 'lfg', 'lobby', 'clips'],
      voiceTerms: ['squad', 'game', 'arena', 'lobby', 'ranked', 'call', 'voz'],
      roomIcons: ['gamepad'],
    },
  },
  {
    match: /(music|som|audio|produtor)/i,
    profile: {
      channelTerms: ['music', 'musica', 'som', 'audio', 'lofi', 'playlist', 'jam'],
      voiceTerms: ['jam', 'music', 'musica', 'chill', 'lofi', 'som'],
      roomIcons: ['music'],
    },
  },
  {
    match: /(stream|design|ui|ux|criador|arte)/i,
    profile: {
      channelTerms: ['design', 'ui', 'ux', 'stream', 'live', 'clips', 'media', 'arte'],
      voiceTerms: ['live', 'stream', 'studio', 'design', 'palco'],
      roomIcons: ['sparkles'],
    },
  },
  {
    match: /(estud|facul|pesquisa|leitura)/i,
    profile: {
      channelTerms: ['estudo', 'estudos', 'docs', 'duvida', 'duvidas', 'links', 'pesquisa'],
      voiceTerms: ['estudo', 'estudos', 'foco', 'pomodoro', 'study'],
      roomIcons: ['book'],
    },
  },
];

function scoreChannelByTerms(channel: Channel, terms: readonly string[]): number {
  const name = normalizeText(channel.name);
  let score = 0;
  for (const term of terms) {
    if (name.includes(term)) score += 3;
  }
  if (name === 'geral' || name === 'general') score += 1;
  return score;
}

function scoreRoomForTags(room: ContextRoom, profiles: readonly TagAffinityProfile[], tags: readonly string[]): number {
  let score = room.activeParticipantIds.length;
  const hay = normalizeText(`${room.topic} ${room.title} ${room.keywords.join(' ')}`);
  for (const profile of profiles) {
    if (profile.roomIcons.includes(room.iconKey)) score += 5;
    for (const term of profile.channelTerms) {
      if (hay.includes(term)) score += 2;
    }
  }
  for (const tag of tags) {
    if (hay.includes(normalizeText(tag))) score += 4;
  }
  return score;
}

/**
 * Builds a personalized onboarding card from real server channels and active Context Rooms.
 * Never fabricates placeholder or non-existent channels.
 */
export function generateSmartOnboarding(input: SmartOnboardingInput): SmartOnboardingCard {
  const cleanName = input.username.trim() || 'você';
  const cleanTags = input.tags.map((t) => t.trim()).filter(Boolean);
  const profiles: TagAffinityProfile[] = [];
  const matchedTags: string[] = [];

  for (const tag of cleanTags) {
    const normTag = normalizeText(tag);
    const entry = TAG_AFFINITIES.find((item) => item.match.test(normTag));
    if (entry) {
      profiles.push(entry.profile);
      matchedTags.push(tag);
    }
  }

  const allTextTerms = profiles.flatMap((p) => p.channelTerms);
  const allVoiceTerms = profiles.flatMap((p) => p.voiceTerms);

  let recommendedTextChannel: Channel | null = null;
  if (input.textChannels.length > 0) {
    recommendedTextChannel = [...input.textChannels].sort(
      (a, b) =>
        scoreChannelByTerms(b, allTextTerms) - scoreChannelByTerms(a, allTextTerms) ||
        a.position - b.position,
    )[0];
  }

  let recommendedVoiceChannel: Channel | null = null;
  if (input.voiceChannels.length > 0) {
    recommendedVoiceChannel = [...input.voiceChannels].sort(
      (a, b) =>
        scoreChannelByTerms(b, allVoiceTerms) - scoreChannelByTerms(a, allVoiceTerms) ||
        a.position - b.position,
    )[0];
  }

  const activeRooms = input.activeContextRooms.filter((r) => r.status === 'active');
  let recommendedContextRoom: ContextRoom | null = null;
  if (activeRooms.length > 0) {
    recommendedContextRoom = [...activeRooms].sort(
      (a, b) =>
        scoreRoomForTags(b, profiles, cleanTags) - scoreRoomForTags(a, profiles, cleanTags) ||
        b.lastActivityAt - a.lastActivityAt,
    )[0];
  }

  const tagBasis = matchedTags.length > 0 ? matchedTags : cleanTags;
  const tagLabel = tagBasis.slice(0, 2).join(' & ');

  const recommendations: OnboardingRecommendation[] = [];
  if (recommendedContextRoom) {
    recommendations.push({
      kind: 'context_room',
      targetId: recommendedContextRoom.id,
      label: recommendedContextRoom.title,
      reason: tagLabel
        ? `Sala viva alinhada ao seu perfil (${tagLabel}).`
        : 'Conversa acontecendo agora com resumo automático.',
    });
  }
  if (recommendedTextChannel) {
    recommendations.push({
      kind: 'text_channel',
      targetId: recommendedTextChannel.id,
      label: `#${recommendedTextChannel.name}`,
      reason: tagLabel
        ? `Canal de texto recomendado para suas tags (${tagLabel}).`
        : 'Canal principal para acompanhar mensagens e links do servidor.',
    });
  }
  if (recommendedVoiceChannel) {
    recommendations.push({
      kind: 'voice_channel',
      targetId: recommendedVoiceChannel.id,
      label: recommendedVoiceChannel.name,
      reason: tagLabel
        ? `Sala de voz ideal para entrar rápido (${tagLabel}).`
        : 'Sala de voz pronta para conversar agora.', // copy (T23): visível em TextChannelView
    });
  }

  const greeting = `Bem-vindo, ${cleanName}!`;
  const headline = tagLabel
    ? `Rota sugerida para ${tagLabel}`
    : 'Guia rápido dos canais reais do servidor';

  const parts: string[] = [];
  if (recommendedTextChannel) parts.push(`#${recommendedTextChannel.name}`);
  if (recommendedVoiceChannel) parts.push(`voz ${recommendedVoiceChannel.name}`);
  if (recommendedContextRoom) parts.push(`sala "${recommendedContextRoom.title}"`);

  const summary =
    parts.length > 0
      ? `Comece por ${parts.join(', ')} — seleção feita apenas com canais e salas ativas deste servidor.`
      : 'Este servidor ainda não possui canais listados; crie um canal ou sala de contexto quando quiser começar.';

  return {
    greeting,
    headline,
    summary,
    matchedTags: tagBasis,
    recommendedTextChannel,
    recommendedVoiceChannel,
    recommendedContextRoom,
    recommendations,
  };
}

/** React hook combining friction detection, Thread TL;DR, and Smart Onboarding with bus telemetry. */
export function useCommunityCopilot(
  input: CommunityCopilotInput,
  bus: SwarmBus = veltSwarmBus,
): CommunityCopilotResult {
  const {
    messages,
    channelName,
    username,
    tags,
    textChannels,
    voiceChannels,
    activeContextRooms,
  } = input;

  const friction = useMemo(() => detectConversationFriction(messages), [messages]);
  const tldr = useMemo(() => generateThreadTldr(messages, channelName), [messages, channelName]);
  const onboarding = useMemo(
    () =>
      generateSmartOnboarding({
        username,
        tags,
        textChannels,
        voiceChannels,
        activeContextRooms,
      }),
    [activeContextRooms, tags, textChannels, username, voiceChannels],
  );

  const lastFrictionKeyRef = useRef<string>('');
  useEffect(() => {
    if (!friction.detected) {
      lastFrictionKeyRef.current = '';
      return;
    }
    const key = `${channelName}|${friction.severity}|${friction.authors.join(',')}`;
    if (lastFrictionKeyRef.current === key) return;
    lastFrictionKeyRef.current = key;
    bus.publish(
      'innovation.idea.generated',
      'AgentInnovationLayer',
      `Co-Pilot sugeriu mediação em #${channelName}`,
      {
        kind: 'copilot_friction',
        channelName,
        severity: friction.severity,
        authors: friction.authors,
      },
    );
  }, [bus, channelName, friction]);

  return { friction, tldr, onboarding };
}
