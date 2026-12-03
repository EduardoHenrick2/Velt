// client/src/swarm/index.ts
//
// Barrel export for Velt's Client-Side Cognitive Swarm engine + agent registry.

export {
  SWARM_TOPICS,
  createSwarmBus,
  readJsonStorage,
  safeBrowserStorage,
  useBusStorageSync,
  useSwarmAuditLog,
  veltSwarmBus,
  writeJsonStorage,
} from './bus';
export type {
  BusStorageSyncConfig,
  SwarmAgentId,
  SwarmAgentName,
  SwarmBus,
  SwarmBusOptions,
  SwarmEvent,
  SwarmEventHandler,
  SwarmTopic,
} from './bus';

export {
  AVATAR_ALLOWED_MIME_TYPES,
  DEFAULT_PROFILE_PREFS,
  MAX_AVATAR_BYTES,
  PRESENCE_MODES,
  PROFILE_PREFS_KEY,
  PROFILE_TAG_PRESETS,
  evaluateContentShield,
  getPresenceStatusMeta,
  isQuietHoursActive,
  isVisibleToPeer,
  loadProfilePrefs,
  mergeProfilePrefs,
  readFileAsDataUri,
  sanitizeAvatarUrl,
  sanitizeProfilePrefs,
  saveProfilePrefs,
  useProfileEngine,
  validateAvatarFile,
} from './profileEngine';
export type {
  AdaptiveQualityPreset,
  AvatarMimeType,
  AvatarValidationResult,
  ContentShieldEvaluation,
  ContentShieldPrefs,
  FriendRequestPolicy,
  PresenceMode,
  PresenceStatusMeta,
  ProfileEngineOptions,
  ProfileEngineResult,
  ProfileIntegrationPrefs,
  ProfileNotificationPrefs,
  ProfilePrivacyPrefs,
  ProfileTagPreset,
  QualityPriority,
  UserProfilePatch,
  UserProfilePrefs,
} from './profileEngine';

export {
  DEFAULT_USAGE_INSIGHTS,
  INNOVATION_STORAGE_KEY,
  USAGE_INSIGHTS_KEY,
  applyInnovationVote,
  computeQualityRecommendation,
  generateInnovationIdeas,
  getContextSnapshot,
  getUIOrchestrationHint,
  loadInnovationVotes,
  loadUsageInsights,
  localDateKey,
  recordCallMinute,
  recordCallSessionStart,
  saveInnovationVotes,
  saveUsageInsights,
  useContextAwareness,
  useInnovationFeed,
  useQualityAdaptation,
  useUsageInsights,
} from './contextAndInnovation';
export type {
  ContextSnapshot,
  ContextSnapshotInput,
  InnovationFeedInput,
  InnovationFeedOptions,
  InnovationFeedResult,
  InnovationIdea,
  InnovationVoteMap,
  InnovationVoteState,
  QualityRecommendation,
  QualityRecommendationInput,
  TimePeriod,
  UIOrchestrationHint,
  UsageInsights,
  UsageInsightsOptions,
  UsageInsightsResult,
} from './contextAndInnovation';

export {
  FRIEND_GROUP_ORDER,
  FRIEND_PULSE_KEY,
  PULSE_WINDOW_MS,
  SERVER_ORDER_KEY,
  classifyFriendGroup,
  clusterFriends,
  computeServerHealth,
  formatFriendStatus,
  friendFromMember,
  getPulseCount,
  loadPulseStore,
  loadServerOrderPrefs,
  prunePulseStore,
  recordInteraction,
  recordPulseInteraction,
  reorderServerIds,
  savePulseStore,
  saveServerOrderPrefs,
  sortServersWithPrefs,
  togglePinnedServerId,
  useServerHubAgent,
  useSocialGraph,
} from './socialAndServerAgents';
export type {
  FriendCluster,
  FriendGroup,
  InteractionKind,
  PulseEvent,
  PulseStore,
  ServerHealthReport,
  ServerHealthStatus,
  ServerHubAgentResult,
  ServerHubOptions,
  ServerOrderPrefs,
  SocialFriendInput,
  SocialFriendSummary,
  SocialGraphOptions,
  SocialGraphResult,
} from './socialAndServerAgents';

export {
  CONTEXT_ROOMS_KEY,
  CONTEXT_ROOM_TTL_MS,
  archiveExpiredContextRooms,
  createContextRoom,
  detectTopicFromMessages,
  extractPinnedNotes,
  isRoomMatchingTags,
  loadContextRooms,
  morphContextRoomTopic,
  sanitizeContextRoom,
  saveContextRooms,
  useContextRooms,
} from './contextRooms';
export type {
  ContextRoom,
  ContextRoomIconKey,
  ContextRoomStatus,
  ContextRoomsOptions,
  ContextRoomsResult,
  DetectedTopic,
  SpawnContextRoomInput,
  TopicMessageInput,
} from './contextRooms';

export {
  detectConversationFriction,
  generateSmartOnboarding,
  generateThreadTldr,
  useCommunityCopilot,
} from './communityCopilot';
export type {
  CommunityCopilotInput,
  CommunityCopilotResult,
  CopilotMessageInput,
  FrictionReport,
  FrictionSeverity,
  OnboardingRecommendation,
  SmartOnboardingCard,
  SmartOnboardingInput,
  ThreadTldr,
} from './communityCopilot';

export {
  SERENDIPITY_STORAGE_KEY,
  generateComplementaryMatches,
  generateRandomCoffeeEvent,
  loadSerendipityState,
  saveSerendipityState,
  useSerendipityEngine,
} from './serendipityEngine';
export type {
  ComplementaryMatch,
  RandomCoffeeEvent,
  RandomCoffeeParticipant,
  SerendipityOptions,
  SerendipityResult,
  SerendipityState,
} from './serendipityEngine';

import type { SwarmAgentId, SwarmTopic } from './bus';

export interface SwarmAgentDescriptor {
  id: SwarmAgentId;
  name: string;
  role: string;
  responsibilities: readonly string[];
  topics: readonly SwarmTopic[];
  storageKeys: readonly string[];
}

/** Metadata registry describing all 7 cognitive swarm agents in Velt. */
export const SWARM_AGENTS_REGISTRY: readonly SwarmAgentDescriptor[] = Object.freeze([
  {
    id: 'AgentUIOrchestrator',
    name: 'UI Orchestrator',
    role: 'Coordenação adaptativa de layout e foco visual',
    responsibilities: [
      'Orquestra pistas de densidade, foco e navegação entre Hub, Amigos, Texto e Call',
      'Emite eventos ui.layout.requested conforme contexto da sessão',
    ],
    topics: ['ui.layout.requested'],
    storageKeys: [],
  },
  {
    id: 'AgentSocialGraph',
    name: 'Social Graph & Friend Pulse',
    role: 'Agrupamento inteligente de amigos e pulso de interações',
    responsibilities: [
      'Classifica amigos em Em Call, Gamers, Disponíveis, Offline e Pendentes',
      'Registra interações dos últimos 7 dias (DM, call, convite) e ordena por afinidade',
    ],
    topics: ['social.graph.changed'],
    storageKeys: ['velt.pulse.v1'],
  },
  {
    id: 'AgentServerHub',
    name: 'Server Hub Intelligence',
    role: 'Organização de servidores, fixação e telemetria de saúde',
    responsibilities: [
      'Persiste servidores fixados e ordem customizada por drag-and-drop',
      'Calcula status de saúde (healthy/degraded/offline) e healthScore (0-100)',
    ],
    topics: ['server.health.reported', 'ui.layout.requested'],
    storageKeys: ['velt.servers.order.v1'],
  },
  {
    id: 'AgentProfileEngine',
    name: 'Profile & Preferences Engine',
    role: 'Persistência resiliente de perfil, áudio, privacidade e integrações',
    responsibilities: [
      'Valida e persiste bio, status, tags, qualidade, privacidade, notificações e integrações',
      'Publica profile.settings.saved no barramento do enxame',
    ],
    topics: ['profile.settings.saved'],
    storageKeys: ['velt.profile.v1'],
  },
  {
    id: 'AgentQualityAdaptation',
    name: 'P2P Quality Adaptation',
    role: 'Orçamento dinâmico de vídeo WebRTC em malha P2P',
    responsibilities: [
      'Alinha bitrate por peer (8 / 4.5 / 2.5 Mbps) com economia de dados, prioridade e RTT',
      'Recomenda resolução e badge de modo em tempo real',
    ],
    topics: ['quality.adaptation.triggered'],
    storageKeys: [],
  },
  {
    id: 'AgentContextAwareness',
    name: 'Context & Usage Insights',
    role: 'Percepção temporal de sessão e métricas locais de uso',
    responsibilities: [
      'Detecta período do dia, saudação e modo sugerido (Noturno, Foco, Sessão Gamer)',
      'Contabiliza minutos diários em chamada e horário de pico localmente',
    ],
    topics: ['user.context.updated'],
    storageKeys: ['velt.insights.v1'],
  },
  {
    id: 'AgentInnovationLayer',
    name: 'Contextual Innovation Layer',
    role: 'Recomendações contextuais votáveis para melhorar a experiência',
    responsibilities: [
      'Gera sugestões contextuais sobre áudio, servidores, canais e Push-to-Talk',
      'Persiste votos (up/down/dismissed) e publica innovation.idea.generated',
    ],
    topics: ['innovation.idea.generated'],
    storageKeys: ['velt.innovation.v1'],
  },
]);
