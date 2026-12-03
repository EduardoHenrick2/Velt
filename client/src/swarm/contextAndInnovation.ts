// client/src/swarm/contextAndInnovation.ts
//
// Cognitive swarm agents for situational awareness, UI orchestration, P2P quality
// adaptation, local usage insights, and contextual innovation suggestions:
// - AgentContextAwareness
// - AgentQualityAdaptation
// - AgentInnovationLayer
// - AgentUIOrchestrator

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { videoBitrateForPeers } from '../services/bandwidthBudget';
import type { StorageLike } from '../services/lobbyPrefs';
import {
  readJsonStorage,
  safeBrowserStorage,
  type SwarmBus,
  useBusStorageSync,
  veltSwarmBus,
  writeJsonStorage,
} from './bus';
import type { AdaptiveQualityPreset, QualityPriority } from './profileEngine';

// ---------------------------------------------------------------------------
// AgentContextAwareness + AgentUIOrchestrator
// ---------------------------------------------------------------------------

export type TimePeriod = 'madrugada' | 'manhã' | 'tarde' | 'noite';

export interface ContextSnapshotInput {
  inCall: boolean;
  serverCount: number;
  onlineCount: number;
  hour?: number;
  isDesktop: boolean;
}

export interface ContextSnapshot {
  timePeriod: TimePeriod;
  modeLabel: string;
  greeting: string;
  suggestedFocus: string;
}

export interface UIOrchestrationHint {
  density: 'compact' | 'comfortable';
  focusPanel: 'call' | 'hub' | 'onboarding' | 'friends';
  showLowLatencyBadge: boolean;
  highlightQuickJoin: boolean;
}

function normalizeHour(hour?: number): number {
  const raw = typeof hour === 'number' && Number.isFinite(hour) ? Math.floor(hour) : new Date().getHours();
  return ((raw % 24) + 24) % 24;
}

function periodForHour(h: number): { timePeriod: TimePeriod; greeting: string } {
  if (h < 6) return { timePeriod: 'madrugada', greeting: 'Boa madrugada' };
  if (h < 12) return { timePeriod: 'manhã', greeting: 'Bom dia' };
  if (h < 18) return { timePeriod: 'tarde', greeting: 'Boa tarde' };
  return { timePeriod: 'noite', greeting: 'Boa noite' };
}

/** Computes contextual mode, time-of-day greeting, and suggested user focus. */
export function getContextSnapshot(input: ContextSnapshotInput): ContextSnapshot {
  const h = normalizeHour(input.hour);
  const { timePeriod, greeting } = periodForHour(h);
  const isLateNight = h >= 22 || h < 6;

  let modeLabel: string;
  if (input.inCall) {
    if (isLateNight) modeLabel = 'Modo Noturno • Baixa Latência';
    else modeLabel = input.isDesktop ? 'Sessão Gamer' : 'Em Chamada • Conexão direta';
  } else if (input.serverCount === 0) {
    modeLabel = 'Modo Foco';
  } else if (isLateNight) {
    modeLabel = 'Modo Noturno • Baixa Latência';
  } else if (input.onlineCount >= 3) {
    modeLabel = 'Sessão Gamer';
  } else if (input.onlineCount === 0 || (h >= 6 && h < 18)) {
    modeLabel = 'Modo Foco';
  } else {
    modeLabel = 'Pronto para Squad';
  }

  let suggestedFocus: string;
  if (input.serverCount === 0) {
    suggestedFocus = 'Crie seu primeiro servidor ou entre usando um convite.';
  } else if (input.inCall) {
    suggestedFocus = input.isDesktop
      ? 'Atalhos globais e captura 1080p60 prontos para sua sessão.'
      : 'Chamada em andamento com o áudio em primeiro lugar.'; // copy (T23): HomeOverview
  } else if (input.onlineCount > 0) {
    const noun = input.onlineCount === 1 ? 'pessoa online' : 'pessoas online';
    suggestedFocus = `${input.onlineCount} ${noun} agora — entre em uma sala de voz com 1 clique.`;
  } else {
    suggestedFocus = 'Revise os canais de texto ou teste o microfone antes da próxima call.';
  }

  return { timePeriod, modeLabel, greeting, suggestedFocus };
}

/** Derives UI density and panel priority hints for AgentUIOrchestrator. */
export function getUIOrchestrationHint(input: ContextSnapshotInput): UIOrchestrationHint {
  const focusPanel: UIOrchestrationHint['focusPanel'] = input.inCall
    ? 'call'
    : input.serverCount === 0
      ? 'onboarding'
      : input.onlineCount > 0
        ? 'hub'
        : 'friends';

  return {
    density: input.isDesktop || input.inCall ? 'compact' : 'comfortable',
    focusPanel,
    showLowLatencyBadge: input.inCall || input.onlineCount > 0,
    highlightQuickJoin: !input.inCall && input.serverCount > 0 && input.onlineCount > 0,
  };
}

/** React hook combining AgentContextAwareness and AgentUIOrchestrator with bus telemetry. */
export function useContextAwareness(
  input: ContextSnapshotInput,
  bus: SwarmBus = veltSwarmBus,
): ContextSnapshot & { layoutHint: UIOrchestrationHint } {
  const { inCall, serverCount, onlineCount, hour, isDesktop } = input;

  const snapshot = useMemo(
    () => getContextSnapshot({ inCall, serverCount, onlineCount, hour, isDesktop }),
    [inCall, serverCount, onlineCount, hour, isDesktop],
  );

  const layoutHint = useMemo(
    () => getUIOrchestrationHint({ inCall, serverCount, onlineCount, hour, isDesktop }),
    [inCall, serverCount, onlineCount, hour, isDesktop],
  );

  const lastPublishedRef = useRef<string | null>(null);
  useEffect(() => {
    const key = `${snapshot.timePeriod}|${snapshot.modeLabel}|${layoutHint.focusPanel}|${layoutHint.density}`;
    if (lastPublishedRef.current === key) return;
    lastPublishedRef.current = key;

    bus.publish('user.context.updated', 'AgentContextAwareness', snapshot.modeLabel, {
      timePeriod: snapshot.timePeriod,
      inCall,
      onlineCount,
      serverCount,
      isDesktop,
    });
    bus.publish(
      'ui.layout.requested',
      'AgentUIOrchestrator',
      `Foco sugerido: ${layoutHint.focusPanel} (${layoutHint.density})`,
      { ...layoutHint },
    );
  }, [
    bus,
    inCall,
    isDesktop,
    layoutHint,
    onlineCount,
    serverCount,
    snapshot.modeLabel,
    snapshot.timePeriod,
  ]);

  return { ...snapshot, layoutHint };
}

// ---------------------------------------------------------------------------
// AgentQualityAdaptation
// ---------------------------------------------------------------------------

export interface QualityRecommendationInput {
  adaptiveQuality: AdaptiveQualityPreset;
  qualityPriority: QualityPriority;
  dataSaver: boolean;
  peerCount: number;
  rttMs?: number;
}

export interface QualityRecommendation {
  resolutionLabel: string;
  maxBitrateMbps: number;
  reason: string;
  modeBadge: string;
}

const PRESET_MAX_MBPS: Record<AdaptiveQualityPreset, number> = {
  auto: 8,
  '1080p': 8,
  '720p': 4,
  '480p': 1.5,
};

function resolutionForBitrate(
  mbps: number,
  preset: AdaptiveQualityPreset,
  severeRtt: boolean,
): string {
  if (severeRtt || mbps <= 1.6 || preset === '480p') return '480p30';
  if (preset === '720p') return mbps >= 2.5 ? '720p60' : '720p30';
  if (mbps >= 7) return '1080p60';
  if (mbps >= 4) return '1080p30';
  if (mbps >= 2.4) return '720p60';
  return '720p30';
}

/**
 * Recommends per-peer video resolution & bitrate aligned with Velt's P2P mesh budget
 * (`bandwidthBudget.ts`: 8 / 4.5 / 2.5 Mbps) while honoring dataSaver, priority, and RTT.
 */
export function computeQualityRecommendation(
  input: QualityRecommendationInput,
): QualityRecommendation {
  const peers = Math.max(0, Math.floor(Number.isFinite(input.peerCount) ? input.peerCount : 0));
  const meshBudgetMbps = videoBitrateForPeers(peers) / 1_000_000;
  const rttMs =
    typeof input.rttMs === 'number' && Number.isFinite(input.rttMs) && input.rttMs >= 0
      ? Math.round(input.rttMs)
      : undefined;

  if (input.dataSaver) {
    const maxBitrateMbps = peers >= 4 ? 1.2 : 1.5;
    return {
      resolutionLabel: '480p30',
      maxBitrateMbps,
      reason: 'Economia de dados ativada: reduzindo vídeo para manter a voz clara e leve.',
      modeBadge: 'Economia de Dados',
    };
  }

  let capMbps =
    input.adaptiveQuality === 'auto'
      ? meshBudgetMbps
      : Math.min(meshBudgetMbps, PRESET_MAX_MBPS[input.adaptiveQuality]);

  if (input.adaptiveQuality === 'auto' && input.qualityPriority === 'stability') {
    capMbps = Math.min(capMbps, peers <= 1 ? 6 : 3.5);
  }

  const severeThreshold = input.qualityPriority === 'stability' ? 140 : 200;
  const moderateThreshold = input.qualityPriority === 'stability' ? 90 : 120;
  const severeRtt = rttMs !== undefined && rttMs >= severeThreshold;
  const moderateRtt = !severeRtt && rttMs !== undefined && rttMs >= moderateThreshold;

  if (severeRtt) {
    capMbps = Math.min(capMbps, 1.5);
  } else if (moderateRtt) {
    capMbps = Math.min(capMbps, 3);
  }

  const maxBitrateMbps = Number(capMbps.toFixed(1));
  const resolutionLabel = resolutionForBitrate(maxBitrateMbps, input.adaptiveQuality, severeRtt);

  let modeBadge: string;
  let reason: string;

  if (severeRtt) {
    modeBadge = 'Estabilidade';
    reason = `Latência elevada (${rttMs} ms): vídeo reduzido para ${resolutionLabel} para proteger o áudio.`;
  } else if (moderateRtt) {
    modeBadge = 'Estabilidade';
    reason = `Latência moderada (${rttMs} ms): adaptando para ${resolutionLabel} (${maxBitrateMbps} Mbps).`;
  } else if (input.adaptiveQuality !== 'auto') {
    modeBadge = `Manual ${input.adaptiveQuality}`;
    reason =
      peers >= 2 && PRESET_MAX_MBPS[input.adaptiveQuality] > meshBudgetMbps
        ? `Qualidade ${input.adaptiveQuality} limitada a ${maxBitrateMbps} Mbps porque há ${peers} pessoas na chamada.`
        : `Qualidade fixada em ${resolutionLabel} (${maxBitrateMbps} Mbps por pessoa).`;
  } else if (input.qualityPriority === 'stability') {
    modeBadge = 'Estabilidade';
    reason = `Prioridade de estabilidade: margem extra reservada (${maxBitrateMbps} Mbps por pessoa).`;
  } else if (peers >= 4) {
    modeBadge = 'Chamada em grupo'; // copy (T23): HomeOverview
    reason = `${peers} pessoas na chamada: até ${maxBitrateMbps} Mbps por pessoa para sua internet dar conta.`;
  } else if (peers >= 2) {
    modeBadge = 'Adaptativo';
    reason = `${peers} pessoas na chamada: equilibrado em ${resolutionLabel} (${maxBitrateMbps} Mbps por pessoa).`;
  } else {
    modeBadge = 'Ultra 1080p60';
    reason = 'Conversa a dois com conexão direta: qualidade máxima 1080p60 a 8 Mbps.';
  }

  return { resolutionLabel, maxBitrateMbps, reason, modeBadge };
}

/** React hook publishing quality adaptation changes to the swarm bus. */
export function useQualityAdaptation(
  input: QualityRecommendationInput,
  bus: SwarmBus = veltSwarmBus,
): QualityRecommendation {
  const { adaptiveQuality, qualityPriority, dataSaver, peerCount, rttMs } = input;
  const recommendation = useMemo(
    () =>
      computeQualityRecommendation({
        adaptiveQuality,
        qualityPriority,
        dataSaver,
        peerCount,
        rttMs,
      }),
    [adaptiveQuality, qualityPriority, dataSaver, peerCount, rttMs],
  );

  const lastKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = `${recommendation.resolutionLabel}|${recommendation.maxBitrateMbps}|${recommendation.modeBadge}`;
    if (lastKeyRef.current === key) return;
    lastKeyRef.current = key;
    bus.publish('quality.adaptation.triggered', 'AgentQualityAdaptation', recommendation.reason, {
      ...recommendation,
      peerCount,
      rttMs,
    });
  }, [bus, peerCount, recommendation, rttMs]);

  return recommendation;
}

// ---------------------------------------------------------------------------
// Usage Insights (AgentContextAwareness)
// ---------------------------------------------------------------------------

export const USAGE_INSIGHTS_KEY = 'velt.insights.v1';

export interface UsageInsights {
  dateKey: string;
  todayCallMinutes: number;
  totalCallMinutes: number;
  sessionsToday: number;
  peakHour: number | null;
  hourlyMinutes: Record<string, number>;
  lastUpdatedAt: number | null;
}

export function localDateKey(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export const DEFAULT_USAGE_INSIGHTS: Readonly<UsageInsights> = Object.freeze({
  dateKey: '1970-01-01',
  todayCallMinutes: 0,
  totalCallMinutes: 0,
  sessionsToday: 0,
  peakHour: null,
  hourlyMinutes: Object.freeze({}) as Record<string, number>,
  lastUpdatedAt: null,
});

function createFreshInsights(now: Date): UsageInsights {
  return {
    dateKey: localDateKey(now),
    todayCallMinutes: 0,
    totalCallMinutes: 0,
    sessionsToday: 0,
    peakHour: null,
    hourlyMinutes: {},
    lastUpdatedAt: null,
  };
}

function sanitizeHourlyMinutes(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const hourNum = Number(k);
    if (!Number.isInteger(hourNum) || hourNum < 0 || hourNum > 23) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) continue;
    clean[String(hourNum)] = Math.floor(v);
  }
  return clean;
}

function computePeakHour(
  hourlyMinutes: Record<string, number>,
  fallbackHour: number | null,
): number | null {
  let bestHour: number | null = null;
  let bestMinutes = -1;
  for (const [key, minutes] of Object.entries(hourlyMinutes)) {
    const h = Number(key);
    if (minutes > bestMinutes) {
      bestMinutes = minutes;
      bestHour = h;
    }
  }
  return bestMinutes > 0 ? bestHour : fallbackHour;
}

/** Loads usage insights and performs day rollover cleanly when the local date changes. */
export function loadUsageInsights(
  storage: StorageLike | null = safeBrowserStorage(),
  now: Date = new Date(),
): UsageInsights {
  const today = localDateKey(now);
  const parsed = readJsonStorage<unknown>(storage, USAGE_INSIGHTS_KEY);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return createFreshInsights(now);
  }
  const rec = parsed as Record<string, unknown>;
  const totalCallMinutes =
    typeof rec.totalCallMinutes === 'number' && Number.isFinite(rec.totalCallMinutes) && rec.totalCallMinutes >= 0
      ? Math.floor(rec.totalCallMinutes)
      : 0;
  const lastUpdatedAt =
    typeof rec.lastUpdatedAt === 'number' && Number.isFinite(rec.lastUpdatedAt)
      ? rec.lastUpdatedAt
      : null;

  // Daily counters reset cleanly at midnight while preserving cumulative total.
  if (rec.dateKey !== today) {
    return {
      dateKey: today,
      todayCallMinutes: 0,
      totalCallMinutes,
      sessionsToday: 0,
      peakHour: null,
      hourlyMinutes: {},
      lastUpdatedAt,
    };
  }

  const hourlyMinutes = sanitizeHourlyMinutes(rec.hourlyMinutes);
  const savedPeak =
    typeof rec.peakHour === 'number' && Number.isInteger(rec.peakHour) && rec.peakHour >= 0 && rec.peakHour <= 23
      ? rec.peakHour
      : null;

  return {
    dateKey: today,
    todayCallMinutes:
      typeof rec.todayCallMinutes === 'number' && Number.isFinite(rec.todayCallMinutes) && rec.todayCallMinutes >= 0
        ? Math.floor(rec.todayCallMinutes)
        : 0,
    totalCallMinutes,
    sessionsToday:
      typeof rec.sessionsToday === 'number' && Number.isFinite(rec.sessionsToday) && rec.sessionsToday >= 0
        ? Math.floor(rec.sessionsToday)
        : 0,
    peakHour: computePeakHour(hourlyMinutes, savedPeak),
    hourlyMinutes,
    lastUpdatedAt,
  };
}

/** Persists usage insights safely to localStorage. */
export function saveUsageInsights(
  storage: StorageLike | null,
  insights: UsageInsights,
): void {
  writeJsonStorage(storage, USAGE_INSIGHTS_KEY, insights);
}

function alignForDate(insights: UsageInsights, now: Date): UsageInsights {
  const today = localDateKey(now);
  if (insights.dateKey === today) return insights;
  return {
    dateKey: today,
    todayCallMinutes: 0,
    totalCallMinutes: insights.totalCallMinutes,
    sessionsToday: 0,
    peakHour: null,
    hourlyMinutes: {},
    lastUpdatedAt: insights.lastUpdatedAt,
  };
}

/** Pure helper recording a new call session start at `now`. */
export function recordCallSessionStart(
  insights: UsageInsights,
  now: Date = new Date(),
): UsageInsights {
  const current = alignForDate(insights, now);
  const hour = now.getHours();
  return {
    ...current,
    sessionsToday: current.sessionsToday + 1,
    peakHour: current.peakHour ?? hour,
    lastUpdatedAt: now.getTime(),
  };
}

/** Pure helper adding call minutes and recalculating today's peak hour. */
export function recordCallMinute(
  insights: UsageInsights,
  now: Date = new Date(),
  minutes = 1,
): UsageInsights {
  const inc = Math.max(1, Math.floor(minutes));
  const current = alignForDate(insights, now);
  const hourKey = String(now.getHours());
  const nextHourly = {
    ...current.hourlyMinutes,
    [hourKey]: (current.hourlyMinutes[hourKey] ?? 0) + inc,
  };
  return {
    ...current,
    todayCallMinutes: current.todayCallMinutes + inc,
    totalCallMinutes: current.totalCallMinutes + inc,
    peakHour: computePeakHour(nextHourly, now.getHours()),
    hourlyMinutes: nextHourly,
    lastUpdatedAt: now.getTime(),
  };
}

export interface UsageInsightsOptions {
  storage?: StorageLike | null;
  bus?: SwarmBus;
}

export interface UsageInsightsResult extends UsageInsights {
  peakHourLabel: string;
  resetInsights: () => void;
}

/** Tracks today's call minutes & session peak hour locally in `velt.insights.v1`. */
export function useUsageInsights(
  inCall: boolean,
  options?: UsageInsightsOptions,
): UsageInsightsResult {
  const bus = options?.bus ?? veltSwarmBus;
  const resolveStorage = useCallback(
    (): StorageLike | null =>
      options?.storage !== undefined ? options.storage : safeBrowserStorage(),
    [options?.storage],
  );

  const [insights, setInsights] = useState<UsageInsights>(() =>
    loadUsageInsights(resolveStorage()),
  );
  const insightsRef = useRef<UsageInsights>(insights);
  insightsRef.current = insights;
  const selfPublishingRef = useRef(false);
  const wasInCallRef = useRef(false);

  useBusStorageSync({
    bus,
    topic: 'user.context.updated',
    storageKey: USAGE_INSIGHTS_KEY,
    hasExplicitStorage: options?.storage !== undefined,
    resolveStorage,
    loadFromStorage: loadUsageInsights,
    fromEvent: (event) => {
      const payload = event.payload;
      if (!payload || typeof payload !== 'object' || !('insights' in payload)) return null;
      return (payload as { insights?: UsageInsights }).insights ?? null;
    },
    stateRef: insightsRef,
    selfPublishingRef,
    onSync: setInsights,
  });

  useEffect(() => {
    if (inCall && !wasInCallRef.current) {
      wasInCallRef.current = true;
      const next = recordCallSessionStart(insightsRef.current, new Date());
      insightsRef.current = next;
      saveUsageInsights(resolveStorage(), next);
      setInsights(next);
      selfPublishingRef.current = true;
      try {
        bus.publish('user.context.updated', 'AgentContextAwareness', 'Sessão de chamada iniciada', {
          insights: next,
        });
      } finally {
        selfPublishingRef.current = false;
      }
    } else if (!inCall && wasInCallRef.current) {
      wasInCallRef.current = false;
    }
  }, [bus, inCall, resolveStorage]);

  useEffect(() => {
    if (!inCall) return;
    const timer = setInterval(() => {
      const next = recordCallMinute(insightsRef.current, new Date(), 1);
      insightsRef.current = next;
      saveUsageInsights(resolveStorage(), next);
      setInsights(next);
      selfPublishingRef.current = true;
      try {
        bus.publish('user.context.updated', 'AgentContextAwareness', 'Minuto em chamada registrado', {
          insights: next,
        });
      } finally {
        selfPublishingRef.current = false;
      }
    }, 60_000);
    return () => clearInterval(timer);
  }, [bus, inCall, resolveStorage]);

  const resetInsights = useCallback(() => {
    const fresh = createFreshInsights(new Date());
    insightsRef.current = fresh;
    saveUsageInsights(resolveStorage(), fresh);
    setInsights(fresh);
    selfPublishingRef.current = true;
    try {
      bus.publish('user.context.updated', 'AgentContextAwareness', 'Métricas de uso zeradas', {
        insights: fresh,
      });
    } finally {
      selfPublishingRef.current = false;
    }
  }, [bus, resolveStorage]);

  const peakHourLabel =
    insights.peakHour === null
      ? 'Sem registro'
      : `${String(insights.peakHour).padStart(2, '0')}h`;

  return { ...insights, peakHourLabel, resetInsights };
}

// ---------------------------------------------------------------------------
// AgentInnovationLayer
// ---------------------------------------------------------------------------

export const INNOVATION_STORAGE_KEY = 'velt.innovation.v1';

export type InnovationVoteState = 'up' | 'down' | 'dismissed';

export type InnovationVoteMap = Record<string, InnovationVoteState>;

export interface InnovationFeedInput {
  hasAudioTested: boolean;
  serverCount: number;
  textChannelCount: number;
  isDesktop: boolean;
  pttMode: string;
}

export interface InnovationIdea {
  id: string;
  title: string;
  description: string;
  category: 'audio' | 'performance' | 'social' | 'desktop' | 'workflow';
  impactLabel: string;
  actionLabel?: string;
  vote: InnovationVoteState | null;
}

const VALID_VOTES: readonly InnovationVoteState[] = ['up', 'down', 'dismissed'];

/** Loads persisted innovation suggestion votes from `velt.innovation.v1`. */
export function loadInnovationVotes(
  storage: StorageLike | null = safeBrowserStorage(),
): InnovationVoteMap {
  const parsed = readJsonStorage<unknown>(storage, INNOVATION_STORAGE_KEY);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const clean: InnovationVoteMap = {};
  for (const [id, vote] of Object.entries(parsed as Record<string, unknown>)) {
    if (
      id.trim().length > 0 &&
      typeof vote === 'string' &&
      (VALID_VOTES as readonly string[]).includes(vote)
    ) {
      clean[id] = vote as InnovationVoteState;
    }
  }
  return clean;
}

/** Saves innovation vote map safely to localStorage. */
export function saveInnovationVotes(
  storage: StorageLike | null,
  votes: InnovationVoteMap,
): void {
  writeJsonStorage(storage, INNOVATION_STORAGE_KEY, votes);
}

/** Generates contextual, useful suggestions with persisted vote state attached. */
export function generateInnovationIdeas(
  input: InnovationFeedInput,
  votes: InnovationVoteMap = {},
): InnovationIdea[] {
  const rawIdeas: Array<Omit<InnovationIdea, 'vote'>> = [];

  if (!input.hasAudioTested) {
    rawIdeas.push({
      id: 'audio-calibration',
      title: 'Calibrar microfone e retorno antes da call',
      description:
        'Execute o teste rápido de áudio para garantir nível ideal sem cortes ou saturação para sua squad.',
      category: 'audio',
      impactLabel: 'Áudio nítido',
      actionLabel: 'Testar áudio',
    });
  }

  if (input.serverCount === 0) {
    rawIdeas.push({
      id: 'create-first-hub',
      title: 'Criar seu primeiro servidor',
      description:
        'Reúna salas de voz de baixa latência e canais de texto em um espaço dedicado para seus amigos.',
      category: 'social',
      impactLabel: 'Onboarding',
      actionLabel: 'Criar servidor',
    });
  } else if (input.textChannelCount === 0) {
    rawIdeas.push({
      id: 'organize-text-channels',
      title: 'Adicionar canais de texto ao servidor',
      description:
        'Mantenha links, combinados de partidas e avisos organizados fora do chat da chamada.',
      category: 'workflow',
      impactLabel: 'Organização',
    });
  }

  if (input.isDesktop && input.pttMode !== 'ptt') {
    rawIdeas.push({
      id: 'desktop-push-to-talk',
      title: 'Ativar Push-to-Talk para jogos competitivos',
      description:
        'No app desktop, o Push-to-Talk evita vazar som de teclado mecânico durante partidas intensas.',
      category: 'desktop',
      impactLabel: 'Menos ruído',
      actionLabel: 'Configurar PTT',
    });
  } else if (!input.isDesktop) {
    rawIdeas.push({
      id: 'desktop-global-shortcuts',
      title: 'Experimentar o Velt Desktop para atalhos globais',
      description:
        'Use Ctrl+Shift+M e Ctrl+Shift+C mesmo com jogos em tela cheia e consumo abaixo de 50 MB de RAM.',
      category: 'desktop',
      impactLabel: 'Atalhos globais',
    });
  }

  rawIdeas.push({
    id: 'adaptive-1080p60-stream',
    title: 'Compartilhamento 1080p60 com orçamento adaptativo',
    description:
      'O agente de qualidade escala até 8 Mbps no 1×1 e ajusta automaticamente em grupos maiores.',
    category: 'performance',
    impactLabel: '1080p60 direto',
  });

  rawIdeas.push({
    id: 'profile-quiet-hours',
    title: 'Personalizar tags e Horário Silencioso no perfil',
    description:
      'Defina tags como Gamer ou Dev e silencie notificações fora do seu horário de descanso.',
    category: 'social',
    impactLabel: 'Bem-estar',
  });

  return rawIdeas.map((idea) => ({
    ...idea,
    vote: votes[idea.id] ?? null,
  }));
}

/** Pure helper applying a vote/dismissal, persisting to storage, and notifying the swarm bus. */
export function applyInnovationVote(
  votes: InnovationVoteMap,
  ideaId: string,
  vote: InnovationVoteState | null,
  options?: { storage?: StorageLike | null; bus?: SwarmBus },
): InnovationVoteMap {
  const next: InnovationVoteMap = { ...votes };
  if (vote === null) {
    delete next[ideaId];
  } else {
    next[ideaId] = vote;
  }
  const storage = options?.storage !== undefined ? options.storage : safeBrowserStorage();
  saveInnovationVotes(storage, next);

  const bus = options?.bus ?? veltSwarmBus;
  const actionLabel =
    vote === 'dismissed'
      ? `Sugestão "${ideaId}" dispensada`
      : vote === null
        ? `Voto removido em "${ideaId}"`
        : `Sugestão "${ideaId}" avaliada (${vote})`;
  bus.publish('innovation.idea.generated', 'AgentInnovationLayer', actionLabel, {
    ideaId,
    vote,
    votes: next,
  });

  return next;
}

export interface InnovationFeedOptions {
  storage?: StorageLike | null;
  bus?: SwarmBus;
}

export interface InnovationFeedResult {
  ideas: InnovationIdea[];
  allIdeas: InnovationIdea[];
  dismissedCount: number;
  voteIdea: (ideaId: string, vote: InnovationVoteState) => void;
  dismissIdea: (ideaId: string) => void;
  clearVote: (ideaId: string) => void;
  resetDismissed: () => void;
}

/** React hook generating contextual, votable & dismissible suggestions published to `veltSwarmBus`. */
export function useInnovationFeed(
  input: InnovationFeedInput,
  options?: InnovationFeedOptions,
): InnovationFeedResult {
  const bus = options?.bus ?? veltSwarmBus;
  const resolveStorage = useCallback(
    (): StorageLike | null =>
      options?.storage !== undefined ? options.storage : safeBrowserStorage(),
    [options?.storage],
  );

  const [votes, setVotes] = useState<InnovationVoteMap>(() =>
    loadInnovationVotes(resolveStorage()),
  );
  const votesRef = useRef<InnovationVoteMap>(votes);
  votesRef.current = votes;
  const selfPublishingRef = useRef(false);

  useBusStorageSync({
    bus,
    topic: 'innovation.idea.generated',
    storageKey: INNOVATION_STORAGE_KEY,
    hasExplicitStorage: options?.storage !== undefined,
    resolveStorage,
    loadFromStorage: loadInnovationVotes,
    fromEvent: (event) => {
      const payload = event.payload;
      if (!payload || typeof payload !== 'object' || !('votes' in payload)) return null;
      const raw = (payload as { votes?: unknown }).votes;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
      const clean: InnovationVoteMap = {};
      for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v === 'string' && (VALID_VOTES as readonly string[]).includes(v)) {
          clean[id] = v as InnovationVoteState;
        }
      }
      return clean;
    },
    stateRef: votesRef,
    selfPublishingRef,
    onSync: setVotes,
  });

  const { hasAudioTested, serverCount, textChannelCount, isDesktop, pttMode } = input;

  const allIdeas = useMemo(
    () =>
      generateInnovationIdeas(
        { hasAudioTested, serverCount, textChannelCount, isDesktop, pttMode },
        votes,
      ),
    [hasAudioTested, serverCount, textChannelCount, isDesktop, pttMode, votes],
  );

  const ideas = useMemo(
    () => allIdeas.filter((idea) => idea.vote !== 'dismissed'),
    [allIdeas],
  );

  const dismissedCount = allIdeas.length - ideas.length;

  const lastSignatureRef = useRef<string | null>(null);
  useEffect(() => {
    const signature = ideas.map((i) => i.id).join(',');
    if (lastSignatureRef.current === signature) return;
    lastSignatureRef.current = signature;
    selfPublishingRef.current = true;
    try {
      bus.publish(
        'innovation.idea.generated',
        'AgentInnovationLayer',
        `${ideas.length} ${ideas.length === 1 ? 'sugestão contextual ativa' : 'sugestões contextuais ativas'}`,
        { ideaIds: ideas.map((i) => i.id) },
      );
    } finally {
      selfPublishingRef.current = false;
    }
  }, [bus, ideas]);

  const setVote = useCallback(
    (ideaId: string, vote: InnovationVoteState | null): void => {
      selfPublishingRef.current = true;
      try {
        const next = applyInnovationVote(votesRef.current, ideaId, vote, {
          storage: resolveStorage(),
          bus,
        });
        votesRef.current = next;
        setVotes(next);
      } finally {
        selfPublishingRef.current = false;
      }
    },
    [bus, resolveStorage],
  );

  const voteIdea = useCallback(
    (ideaId: string, vote: InnovationVoteState): void => setVote(ideaId, vote),
    [setVote],
  );

  const dismissIdea = useCallback(
    (ideaId: string): void => setVote(ideaId, 'dismissed'),
    [setVote],
  );

  const clearVote = useCallback(
    (ideaId: string): void => setVote(ideaId, null),
    [setVote],
  );

  const resetDismissed = useCallback((): void => {
    const next: InnovationVoteMap = {};
    for (const [id, vote] of Object.entries(votesRef.current)) {
      if (vote !== 'dismissed') next[id] = vote;
    }
    saveInnovationVotes(resolveStorage(), next);
    votesRef.current = next;
    setVotes(next);
    selfPublishingRef.current = true;
    try {
      bus.publish(
        'innovation.idea.generated',
        'AgentInnovationLayer',
        'Sugestões dispensadas restauradas',
        { votes: next },
      );
    } finally {
      selfPublishingRef.current = false;
    }
  }, [bus, resolveStorage]);

  return {
    ideas,
    allIdeas,
    dismissedCount,
    voteIdea,
    dismissIdea,
    clearVote,
    resetDismissed,
  };
}
