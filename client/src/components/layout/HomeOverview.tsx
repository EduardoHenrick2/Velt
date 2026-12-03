// client/src/components/layout/HomeOverview.tsx
//
// Tela "Início" — Dashboard Dinâmico Inteligente (Cyber Ciano):
// Bento layout 12 colunas integrado aos agentes cognitivos do enxame Velt:
// - Header contextual com modo dinâmico (AgentContextAwareness) e menu "+ Criar"
// - Widget "Hoje no Velt": salas de voz ao vivo (RoomCard) + canais de texto rápidos
// - Widget "Sua Rede em Tempo Real": grafo SVG interativo (AgentSocialGraph + AgentServerHub)
// - Widget "Insights Pessoais & Qualidade": telemetria local + adaptação P2P
// - Widget "Agent Innovation Feed": sugestões contextuais acionáveis com feedback 👍 / 👎 / ✕
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  AudioLines,
  BellOff,
  BookOpen,
  Check,
  ChevronDown,
  Clock,
  Code2,
  Coffee,
  Cpu,
  Eye,
  EyeOff,
  Gamepad2,
  Hash,
  Headphones,
  Info,
  Monitor,
  Music,
  Network,
  Plus,
  Radio,
  RotateCcw,
  Server,
  Settings,
  Shuffle,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Ticket,
  UserPlus,
  Users,
  Utensils,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { activeTemporaryRooms, LABELS } from '../../copy/labels';
import { EMPTY_STATES } from '../../copy/emptyStates';
import { initialsFor } from '../../lib/avatar';
import { contextRoomAction } from '../../lib/hubSections';
import { occupantsFor, toRoomPreviews } from '../../lib/voiceOccupancy';
import type { SelfInCall, VoiceStateMap } from '../../lib/voiceOccupancy';
import { cn } from '../../lib/utils';
import {
  friendFromMember,
  getPresenceStatusMeta,
  useContextAwareness,
  useContextRooms,
  useInnovationFeed,
  useProfileEngine,
  useQualityAdaptation,
  useSerendipityEngine,
  useServerHubAgent,
  useSocialGraph,
  useUsageInsights,
} from '../../swarm';
import type {
  ContextRoomIconKey,
  InnovationIdea,
  PresenceMode,
  UsageInsightsResult,
} from '../../swarm';
import type { AuthUser, Channel, Member, ServerSummary } from '../../types/api';
import { Tooltip } from '../ui/Tooltip';
import { RoomCard } from './RoomCard';
import { serverInitials } from './ServerSidebar';

export interface HomeOverviewProps {
  selectedServer: ServerSummary | null;
  servers: ServerSummary[];
  channels: Channel[];
  members: Member[];
  callChannelId: string | null;
  /** Ocupação das salas de voz do servidor selecionado (voice_state). */
  voiceState?: VoiceStateMap;
  /** Você na chamada (corrige o atraso do voice_state na sua sala). */
  self?: SelfInCall | null;
  micOn: boolean;
  camOn: boolean;
  canInvite: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onSelectChannel: (channel: Channel) => void;
  onSelectServer: (serverId: string) => void;
  onCreateServer: () => void;
  onInvite?: () => void;
  onOpenFriends?: () => void;
  /** Props opcionais adicionadas para integração completa com o enxame cognitivo. */
  user?: AuthUser;
  presenceConnected?: boolean;
  callServerId?: string | null;
  isDesktop?: boolean;
  pttMode?: string;
  hasAudioTested?: boolean;
  usageInsights?: UsageInsightsResult;
  onOpenAudioTest?: () => void;
  onOpenSettings?: () => void;
}

const EMPTY_VOICE_STATE: VoiceStateMap = new Map();

interface NetworkGraphNode {
  id: string;
  kind: 'voice' | 'server' | 'friend' | 'cta';
  label: string;
  shortLabel: string;
  subtitle: string;
  active: boolean;
  pulseCount?: number;
  x: number;
  y: number;
  onActivate: () => void;
}

function formatMinutesLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, '0')}m`;
}

function formatCountdownMmSs(expiresAt: number, now: number): string {
  const remainingSec = Math.max(0, Math.floor((expiresAt - now) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function contextRoomIcon(iconKey: ContextRoomIconKey) {
  switch (iconKey) {
    case 'code':
      return Code2;
    case 'utensils':
      return Utensils;
    case 'gamepad':
      return Gamepad2;
    case 'music':
      return Music;
    case 'book':
      return BookOpen;
    case 'sparkles':
      return Sparkles;
  }
}

const PRESENCE_BADGE_STYLES: Record<
  PresenceMode,
  { pill: string; dot: string; Icon: typeof Radio }
> = {
  online: {
    pill: 'border-velt-success/35 bg-velt-success/10 text-velt-success',
    dot: 'bg-velt-success',
    Icon: Radio,
  },
  focused: {
    pill: 'border-amber-400/35 bg-amber-400/10 text-amber-300',
    dot: 'bg-amber-400',
    Icon: BellOff,
  },
  ghost_selective: {
    pill: 'border-purple-400/35 bg-purple-500/10 text-purple-300',
    dot: 'bg-purple-400',
    Icon: Eye,
  },
  invisible: {
    pill: 'border-[#33475b] bg-[#111c29] text-velt-text-secondary',
    dot: 'bg-[#64748b]',
    Icon: EyeOff,
  },
};

const IDEA_CATEGORY_LABEL: Record<InnovationIdea['category'], string> = {
  audio: 'Áudio',
  performance: 'Performance',
  social: 'Social',
  desktop: 'Desktop',
  workflow: 'Fluxo',
};

export function HomeOverview({
  selectedServer,
  servers,
  channels,
  members,
  callChannelId,
  voiceState = EMPTY_VOICE_STATE,
  self = null,
  micOn,
  camOn,
  canInvite,
  onToggleMic,
  onToggleCam,
  onSelectChannel,
  onSelectServer,
  onCreateServer,
  onInvite,
  onOpenFriends,
  user,
  presenceConnected = true,
  callServerId = null,
  isDesktop = false,
  pttMode = 'normal',
  hasAudioTested = false,
  usageInsights: externalUsageInsights,
  onOpenAudioTest,
  onOpenSettings,
}: HomeOverviewProps) {
  const navigate = useNavigate();
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [localAudioTested, setLocalAudioTested] = useState(hasAudioTested);
  const createMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (hasAudioTested) setLocalAudioTested(true);
  }, [hasAudioTested]);

  useEffect(() => {
    if (!createMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!createMenuRef.current?.contains(event.target as Node)) {
        setCreateMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCreateMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [createMenuOpen]);

  const voiceChannels = useMemo(() => channels.filter((c) => c.type === 'voice'), [channels]);
  const textChannels = useMemo(() => channels.filter((c) => c.type === 'text'), [channels]);
  const inCall = callChannelId !== null;
  const effectiveAudioTested = hasAudioTested || localAudioTested;

  const otherMembers = useMemo(
    () => (user ? members.filter((m) => m.userId !== user.id) : members),
    [members, user],
  );

  // Agentes cognitivos do enxame Velt
  const { profile } = useProfileEngine();
  const context = useContextAwareness({
    inCall,
    serverCount: servers.length,
    onlineCount: otherMembers.length,
    isDesktop,
  });

  const fallbackInsights = useUsageInsights(inCall && !externalUsageInsights);
  const insights = externalUsageInsights ?? fallbackInsights;

  const quality = useQualityAdaptation({
    adaptiveQuality: profile.adaptiveQuality,
    qualityPriority: profile.qualityPriority,
    dataSaver: profile.dataSaver,
    peerCount: Math.max(1, otherMembers.length),
  });

  const serverHub = useServerHubAgent(servers, callServerId, presenceConnected);

  const socialInputs = useMemo(
    () =>
      otherMembers.map((m) =>
        friendFromMember(m, {
          activity: voiceChannels[0] ? `Disponível • ${voiceChannels[0].name}` : 'Online agora',
        }),
      ),
    [otherMembers, voiceChannels],
  );
  const socialGraph = useSocialGraph(socialInputs);
  const presenceMeta = getPresenceStatusMeta(profile.presenceMode);
  const presenceStyle = PRESENCE_BADGE_STYLES[profile.presenceMode];
  const PresenceIcon = presenceStyle.Icon;

  const contextRooms = useContextRooms(selectedServer?.id ?? null, members, profile.tags);
  const scopedActiveContextRooms = useMemo(
    () => (selectedServer ? contextRooms.activeRooms : []),
    [selectedServer, contextRooms.activeRooms],
  );
  const [clockNow, setClockNow] = useState(() => Date.now());
  useEffect(() => {
    if (scopedActiveContextRooms.length === 0) return;
    setClockNow(Date.now());
    const id = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [scopedActiveContextRooms.length]);

  const serendipity = useSerendipityEngine(user, profile, socialInputs);

  const innovationFeed = useInnovationFeed({
    hasAudioTested: effectiveAudioTested,
    serverCount: servers.length,
    textChannelCount: textChannels.length,
    isDesktop,
    pttMode,
  });

  const triggerAudioTest = () => {
    setLocalAudioTested(true);
    if (onOpenAudioTest) {
      onOpenAudioTest();
    } else if (onOpenSettings) {
      onOpenSettings();
    }
  };

  const handleIdeaAction = (idea: InnovationIdea) => {
    switch (idea.id) {
      case 'audio-calibration':
        triggerAudioTest();
        break;
      case 'create-first-hub':
        onCreateServer();
        break;
      case 'desktop-push-to-talk':
      case 'desktop-global-shortcuts':
      case 'profile-quiet-hours':
      case 'adaptive-1080p60-stream':
        onOpenSettings?.();
        break;
      case 'organize-text-channels':
        if (selectedServer) onSelectServer(selectedServer.id);
        else onCreateServer();
        break;
      default:
        onOpenSettings?.();
        break;
    }
  };

  // Montagem determinística dos nós ao redor do usuário no grafo SVG "Sua Rede em Tempo Real".
  const networkNodes = useMemo<NetworkGraphNode[]>(() => {
    const raw: Array<Omit<NetworkGraphNode, 'x' | 'y'>> = [];

    for (const vc of voiceChannels.slice(0, 2)) {
      const live = vc.id === callChannelId;
      raw.push({
        id: `voice-${vc.id}`,
        kind: 'voice',
        label: vc.name,
        shortLabel: vc.name.slice(0, 12),
        subtitle: live ? LABELS.liveCallSubtitle : 'Sala de voz • 1 clique para entrar',
        active: live,
        onActivate: () => onSelectChannel(vc),
      });
    }

    for (const srv of serverHub.orderedServers.slice(0, 3)) {
      const isSelected = srv.id === selectedServer?.id;
      const isCallSrv = srv.id === callServerId;
      raw.push({
        id: `server-${srv.id}`,
        kind: 'server',
        label: srv.name,
        shortLabel: serverInitials(srv.name),
        subtitle: isCallSrv
          ? 'Hub em chamada ativa'
          : isSelected
            ? 'Hub ativo selecionado'
            : 'Abrir Hub do servidor',
        active: isSelected || isCallSrv,
        onActivate: () => onSelectServer(srv.id),
      });
    }

    const topFriends = socialGraph.clusters
      .flatMap((c) => c.friends)
      .slice(0, 3);

    for (const fr of topFriends) {
      raw.push({
        id: `friend-${fr.id}`,
        kind: 'friend',
        label: fr.username,
        shortLabel: initialsFor(fr.username),
        subtitle: `${fr.formattedStatus} • Abrir Amigos`,
        active: fr.group === 'Em Call' || fr.pulseCount > 0,
        pulseCount: fr.pulseCount,
        onActivate: () => {
          socialGraph.recordInteraction(fr.id, 'dm');
          onOpenFriends?.();
        },
      });
    }

    if (raw.length === 0) {
      raw.push(
        {
          id: 'cta-server',
          kind: 'cta',
          label: 'Criar Hub',
          shortLabel: '+HUB',
          subtitle: LABELS.createFirstServer,
          active: true,
          onActivate: onCreateServer,
        },
        {
          id: 'cta-friends',
          kind: 'cta',
          label: 'Amigos',
          shortLabel: 'DM',
          subtitle: 'Conectar amigos no Social Hub',
          active: false,
          onActivate: () => onOpenFriends?.(),
        },
      );
    }

    const cx = 320;
    const cy = 152;
    const rx = 205;
    const ry = 100;
    const total = raw.length;

    return raw.map((item, idx) => {
      const angle = -Math.PI / 2 + (idx * Math.PI * 2) / total;
      return {
        ...item,
        x: Math.round(cx + rx * Math.cos(angle)),
        y: Math.round(cy + ry * Math.sin(angle)),
      };
    });
  }, [
    voiceChannels,
    callChannelId,
    serverHub.orderedServers,
    selectedServer?.id,
    callServerId,
    socialGraph,
    onSelectChannel,
    onSelectServer,
    onOpenFriends,
    onCreateServer,
  ]);

  const activeNode =
    networkNodes.find((n) => n.id === hoveredNodeId) ?? networkNodes[0] ?? null;

  const centerLabel = user?.username ?? 'Você';

  const healthDotClass =
    serverHub.health === 'healthy'
      ? 'bg-velt-success'
      : serverHub.health === 'degraded'
        ? 'bg-velt-warning'
        : 'bg-velt-error';

  return (
    <main className="h-full overflow-y-auto p-4 sm:p-5 velt-scroll">
      <div className="mx-auto flex max-w-7xl flex-col gap-5">
        {/* Header Contextual + Modo Cognitivo + Menu + Criar */}
        <header className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-[#162535] bg-[#0a1119]/90 p-4 sm:p-5">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-2xl font-bold tracking-tight text-velt-text-primary">
                {context.greeting}
                {user ? `, ${user.username}` : ''}
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-velt-accent/30 bg-velt-accent/10 px-2.5 py-0.5 text-xs font-semibold text-velt-accent">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                <span>{context.modeLabel}</span>
              </span>
              <span
                title={presenceMeta.description}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                  presenceStyle.pill,
                )}
              >
                <span className={cn('h-2 w-2 rounded-full', presenceStyle.dot)} aria-hidden="true" />
                <PresenceIcon className="h-3 w-3" aria-hidden="true" />
                <span>{presenceMeta.label}</span>
                {profile.presenceMode === 'ghost_selective' && (
                  <span className="font-mono text-[10px] opacity-85">
                    ({profile.ghostVisibleFriendIds.length} VIP)
                  </span>
                )}
              </span>
              {inCall && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-velt-live px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[#090e15]">
                  <Radio className="h-3 w-3" aria-hidden="true" />
                  <span>Em Chamada</span>
                </span>
              )}
            </div>

            <p className="text-xs text-velt-text-secondary">
              {context.suggestedFocus}
              {selectedServer ? ` • Hub ativo: ${selectedServer.name}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canInvite && onInvite && (
              <button
                type="button"
                onClick={onInvite}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#22384f] bg-[#0f1b28] px-3 py-2 text-xs font-medium text-velt-text-primary transition hover:border-velt-accent/50 hover:bg-white/5"
              >
                <UserPlus className="h-3.5 w-3.5 text-velt-accent" aria-hidden="true" />
                <span>Convidar</span>
              </button>
            )}

            <Link
              to="/entrar"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#22384f] bg-[#0f1b28] px-3 py-2 text-xs font-medium text-velt-text-primary transition hover:border-velt-accent/50 hover:bg-white/5"
            >
              <Ticket className="h-3.5 w-3.5 text-velt-accent" aria-hidden="true" />
              <span>Entrar com convite</span>
            </Link>

            {/* Menu contextual + Criar */}
            <div ref={createMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setCreateMenuOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={createMenuOpen}
                className="inline-flex items-center gap-1.5 rounded-xl bg-velt-accent px-3.5 py-2 text-xs font-bold text-[#041016] transition hover:brightness-110"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Criar</span>
                <ChevronDown
                  className={cn('h-3.5 w-3.5 transition-transform', createMenuOpen && 'rotate-180')}
                  aria-hidden="true"
                />
              </button>

              {createMenuOpen && (
                <div
                  role="menu"
                  aria-label="Ações rápidas de criação"
                  className="velt-glass absolute right-0 top-[calc(100%+8px)] z-40 w-60 rounded-2xl border border-[#1d3145] p-1.5 shadow-2xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      onCreateServer();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-velt-text-primary transition hover:bg-velt-accent/12 hover:text-velt-accent"
                  >
                    <Server className="h-4 w-4 shrink-0 text-velt-accent" aria-hidden="true" />
                    <div>
                      <div className="font-semibold">Criar Servidor</div>
                      <div className="text-[11px] text-velt-text-secondary">Novo hub de voz e texto</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      triggerAudioTest();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-velt-text-primary transition hover:bg-velt-accent/12 hover:text-velt-accent"
                  >
                    <AudioLines className="h-4 w-4 shrink-0 text-velt-accent" aria-hidden="true" />
                    <div>
                      <div className="font-semibold">Testar Áudio</div>
                      <div className="text-[11px] text-velt-text-secondary">Calibrar mic e retorno</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      navigate('/entrar');
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-velt-text-primary transition hover:bg-velt-accent/12 hover:text-velt-accent"
                  >
                    <Ticket className="h-4 w-4 shrink-0 text-velt-accent" aria-hidden="true" />
                    <div>
                      <div className="font-semibold">Entrar com Convite</div>
                      <div className="text-[11px] text-velt-text-secondary">Colar código ou link</div>
                    </div>
                  </button>

                  {onOpenFriends && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setCreateMenuOpen(false);
                        onOpenFriends();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-velt-text-primary transition hover:bg-velt-accent/12 hover:text-velt-accent"
                    >
                      <Users className="h-4 w-4 shrink-0 text-velt-accent" aria-hidden="true" />
                      <div>
                        <div className="font-semibold">Ir para Amigos</div>
                        <div className="text-[11px] text-velt-text-secondary">Social Hub &amp; Mapa Vivo</div>
                      </div>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Grid Bento 12 Colunas */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Coluna Esquerda (8 cols): Hoje no Velt + Sua Rede em Tempo Real */}
          <div className="flex flex-col gap-5 lg:col-span-8">
            {/* Widget 1: Hoje no Velt */}
            <section
              aria-label="Hoje no Velt"
              className="space-y-4 rounded-2xl border border-[#172636] bg-velt-bg-secondary p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-velt-accent/12 text-velt-accent">
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-velt-text-primary">Hoje no Velt</h2>
                    <p className="text-xs text-velt-text-secondary">
                      {selectedServer
                        ? `${selectedServer.name} • ${voiceChannels.length} ${
                            voiceChannels.length === 1 ? 'sala de voz' : 'salas de voz'
                          } • ${textChannels.length} ${
                            textChannels.length === 1 ? 'canal de texto' : 'canais de texto'
                          }`
                        : 'Nenhum hub selecionado — comece criando ou entrando em um servidor'}
                    </p>
                  </div>
                </div>

                {selectedServer && (
                  <button
                    type="button"
                    onClick={() => onSelectServer(selectedServer.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#22384f] bg-[#0f1b28] px-3 py-1.5 text-xs font-medium text-velt-accent transition hover:border-velt-accent/50 hover:bg-white/5"
                  >
                    <span>Abrir Hub</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {!selectedServer ? (
                <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-[#24394e] bg-[#09111a] p-6 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-velt-accent/12 text-velt-accent">
                    <Headphones className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-velt-text-primary">
                      {LABELS.readyForFirstCall}
                    </h3>
                    <p className="max-w-md text-xs text-velt-text-secondary">
                      Crie seu próprio servidor com salas de voz de alta qualidade ou entre diretamente usando
                      um convite recebido.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={onCreateServer}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-velt-accent px-4 py-2 text-xs font-bold text-[#041016] transition hover:brightness-110"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>Criar servidor</span>
                    </button>
                    <Link
                      to="/entrar"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#22384f] bg-[#0f1b28] px-4 py-2 text-xs font-medium text-velt-text-primary transition hover:border-velt-accent/50"
                    >
                      <Ticket className="h-4 w-4 text-velt-accent" aria-hidden="true" />
                      <span>Tenho um convite</span>
                    </Link>
                  </div>
                </div>
              ) : (
                <>
                  {/* Salas de Voz */}
                  {voiceChannels.length > 0 ? (
                    <div data-tour="voice-rooms" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {voiceChannels.map((ch, idx) => {
                        const isLive = ch.id === callChannelId;
                        const participants = toRoomPreviews(occupantsFor(voiceState, ch.id, self), members);

                        return (
                          <RoomCard
                            key={ch.id}
                            index={idx + 1}
                            channelName={ch.name}
                            serverName={selectedServer.name}
                            isLive={isLive}
                            participants={participants}
                            micOn={micOn}
                            camOn={camOn}
                            onToggleMic={onToggleMic}
                            onToggleCam={onToggleCam}
                            onEnter={() => onSelectChannel(ch)}
                          />
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-[#192839] bg-[#09111a] px-4 py-3 text-xs text-velt-text-secondary">
                      <p className="font-semibold text-velt-text-primary">{EMPTY_STATES.noVoiceChannels.title}</p>
                      <p className="mt-0.5">{EMPTY_STATES.noVoiceChannels.body}</p>
                    </div>
                  )}

                  {/* Salas temporárias ativas no servidor selecionado (seção some com 0 ativas, T13) */}
                  {scopedActiveContextRooms.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between">
                        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                          <Sparkles className="h-3.5 w-3.5 text-velt-accent" aria-hidden="true" />
                          <span>{LABELS.temporaryRooms}</span>
                        </h3>
                        <span className="font-mono text-[11px] text-velt-accent">
                          {activeTemporaryRooms(scopedActiveContextRooms.length)}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {scopedActiveContextRooms.slice(0, 4).map((room) => {
                          const RoomIcon = contextRoomIcon(room.iconKey);
                          const ttlLabel = formatCountdownMmSs(room.expiresAt, clockNow);
                          return (
                            <div
                              key={room.id}
                              className="flex items-center justify-between gap-3 rounded-xl border border-velt-accent/25 bg-[#091521] p-3"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-velt-accent/15 text-velt-accent">
                                  <RoomIcon className="h-4 w-4" aria-hidden="true" />
                                </span>
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-semibold text-velt-text-primary">
                                    {room.title}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-velt-text-secondary">
                                    <span className="font-mono text-velt-accent">{ttlLabel}</span>
                                    {room.keywords[0] && (
                                      <span className="truncate">• #{room.keywords[0]}</span>
                                    )}
                                  </div>
                                </div>
                              </div>
                              {/* T14: sem "Entrar" aqui; o único CTA de entrada é o do RoomCard acima.
                                  "Participar" só marca você no tópico (sem chamada), como no hub. */}
                              {user && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (contextRoomAction(room.activeParticipantIds, user.id) === 'join') {
                                      contextRooms.joinContextRoom(room.id, user.id);
                                    } else {
                                      contextRooms.leaveContextRoom(room.id, user.id);
                                    }
                                  }}
                                  aria-pressed={room.activeParticipantIds.includes(user.id)}
                                  className={cn(
                                    'inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition',
                                    room.activeParticipantIds.includes(user.id)
                                      ? 'border-velt-accent/60 bg-velt-accent/15 text-velt-accent'
                                      : 'border-[#203448] bg-[#0f1b28] text-[#9db2c7] hover:border-velt-accent/40 hover:text-velt-text-primary',
                                  )}
                                >
                                  {room.activeParticipantIds.includes(user.id) ? LABELS.joinedTopic : LABELS.joinTopic}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Canais de Texto em alta / Acesso Rápido */}
                  {textChannels.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                          Canais de Texto Rápidos
                        </h3>
                        <span className="font-mono text-[11px] text-velt-accent">
                          {textChannels.length} {textChannels.length === 1 ? 'canal' : 'canais'}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {textChannels.slice(0, 4).map((ch) => (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => onSelectChannel(ch)}
                            className="group flex items-center justify-between gap-3 rounded-xl border border-[#172433] bg-[#09111a] p-3 text-left transition hover:border-velt-accent/45 hover:bg-[#0d1824]"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#132233] text-velt-accent">
                                <Hash className="h-4 w-4" aria-hidden="true" />
                              </span>
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-velt-text-primary">
                                  {ch.name}
                                </div>
                                <div className="truncate text-[11px] text-velt-text-secondary">
                                  Abrir chat em tempo real
                                </div>
                              </div>
                            </div>
                            <ArrowRight
                              className="h-3.5 w-3.5 shrink-0 text-velt-text-secondary transition-colors group-hover:text-velt-accent"
                              aria-hidden="true"
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>

            {/* Widget 2: Sua Rede em Tempo Real (Grafo SVG Interativo) */}
            <section
              aria-label="Sua Rede em Tempo Real"
              className="flex flex-col gap-3 rounded-2xl border border-[#172636] bg-velt-bg-secondary p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-velt-accent/12 text-velt-accent">
                    <Network className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-velt-text-primary">
                      Sua Rede em Tempo Real
                    </h2>
                    <p className="text-xs text-velt-text-secondary">
                      Conexões ativas com salas de voz, servidores e amigos
                    </p>
                  </div>
                </div>

                <div className="inline-flex items-center gap-2 rounded-full border border-[#1a2b3d] bg-[#09111a] px-2.5 py-1 text-[11px] font-medium text-velt-text-secondary">
                  <span className={cn('h-2 w-2 rounded-full', healthDotClass)} aria-hidden="true" />
                  <span>Saúde {serverHub.healthScore}%</span>
                </div>
              </div>

              <div className="relative overflow-hidden rounded-2xl border border-[#162535] bg-[#070d14]">
                <svg
                  viewBox="0 0 640 304"
                  role="img"
                  aria-label="Mapa interativo de sua rede no Velt conectando você a salas, servidores e amigos"
                  className="h-auto w-full select-none"
                >
                  <defs>
                    <radialGradient id="velt-net-glow" cx="50%" cy="50%" r="55%">
                      <stop offset="0%" stopColor="#06d6f0" stopOpacity="0.18" />
                      <stop offset="65%" stopColor="#06d6f0" stopOpacity="0.03" />
                      <stop offset="100%" stopColor="#070d14" stopOpacity="0" />
                    </radialGradient>
                  </defs>

                  <rect width="640" height="304" fill="url(#velt-net-glow)" />
                  <circle
                    cx="320"
                    cy="152"
                    r="62"
                    fill="none"
                    stroke="#142333"
                    strokeDasharray="4 4"
                    strokeWidth="1"
                  />
                  <circle
                    cx="320"
                    cy="152"
                    r="116"
                    fill="none"
                    stroke="#111e2d"
                    strokeWidth="1"
                  />

                  {/* Linhas animadas Cyber Ciano */}
                  {networkNodes.map((node) => {
                    const isHovered = node.id === hoveredNodeId;
                    const strokeColor =
                      node.kind === 'voice' && node.active
                        ? '#f97316'
                        : node.active || isHovered
                          ? '#06d6f0'
                          : '#1f3952';

                    return (
                      <line
                        key={`edge-${node.id}`}
                        x1={320}
                        y1={152}
                        x2={node.x}
                        y2={node.y}
                        stroke={strokeColor}
                        strokeWidth={isHovered || node.active ? 2.2 : 1.4}
                        strokeDasharray={node.active ? '6 4' : '3 5'}
                        strokeOpacity={isHovered || node.active ? 0.95 : 0.7}
                      />
                    );
                  })}

                  {/* Nó central: Você */}
                  <g transform="translate(320, 152)">
                    <circle
                      r="34"
                      fill="#06d6f0"
                      fillOpacity="0.12"
                      stroke="#06d6f0"
                      strokeOpacity="0.45"
                      strokeWidth="1.5"
                    />
                    <circle
                      r="25"
                      fill="#0c1724"
                      stroke="#06d6f0"
                      strokeWidth="2.2"
                    />
                    <text
                      textAnchor="middle"
                      y="4"
                      fill="#e6f1f8"
                      fontSize="12"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {initialsFor(centerLabel)}
                    </text>
                    <text
                      textAnchor="middle"
                      y="46"
                      fill="#9db2c7"
                      fontSize="11"
                      fontWeight="600"
                    >
                      Você
                    </text>
                  </g>

                  {/* Nós satélite clicáveis */}
                  {networkNodes.map((node) => {
                    const isHovered = node.id === hoveredNodeId;
                    const stroke =
                      node.kind === 'voice'
                        ? node.active
                          ? '#f97316'
                          : '#06d6f0'
                        : node.kind === 'server'
                          ? '#38bdf8'
                          : node.kind === 'friend'
                            ? '#22c55e'
                            : '#06d6f0';

                    return (
                      <g
                        key={node.id}
                        transform={`translate(${node.x}, ${node.y})`}
                        role="button"
                        tabIndex={0}
                        aria-label={`${node.label}: ${node.subtitle}`}
                        className="cursor-pointer outline-none"
                        onMouseEnter={() => setHoveredNodeId(node.id)}
                        onFocus={() => setHoveredNodeId(node.id)}
                        onClick={node.onActivate}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            node.onActivate();
                          }
                        }}
                      >
                        <circle
                          r={isHovered ? 24 : 21}
                          fill="#0b1521"
                          stroke={stroke}
                          strokeWidth={isHovered || node.active ? 2.2 : 1.5}
                        />
                        <text
                          textAnchor="middle"
                          y="4"
                          fill="#e6f1f8"
                          fontSize="10.5"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {node.shortLabel.slice(0, 5)}
                        </text>
                        <text
                          textAnchor="middle"
                          y="35"
                          fill={isHovered ? '#06d6f0' : '#9db2c7'}
                          fontSize="10.5"
                          fontWeight="600"
                        >
                          {node.label.length > 14 ? `${node.label.slice(0, 13)}…` : node.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>

                {/* Barra de contexto do nó selecionado */}
                {activeNode && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#162535] bg-[#0a121c] px-3.5 py-2.5 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-velt-text-primary">
                        {activeNode.label}
                      </span>
                      <span className="ml-2 text-velt-text-secondary">
                        {activeNode.subtitle}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={activeNode.onActivate}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-velt-accent/14 px-2.5 py-1 text-[11px] font-semibold text-velt-accent transition hover:bg-velt-accent/25"
                    >
                      <span>Abrir</span>
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-velt-text-secondary">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-velt-accent" aria-hidden="true" />
                  Sala de Voz
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#38bdf8]" aria-hidden="true" />
                  Servidor
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-velt-success" aria-hidden="true" />
                  Amigo Online
                </span>
                {onOpenFriends && (
                  <button
                    type="button"
                    onClick={onOpenFriends}
                    className="ml-auto font-medium text-velt-accent hover:underline"
                  >
                    Abrir Mapa Vivo em Amigos →
                  </button>
                )}
              </div>
            </section>
          </div>

          {/* Coluna Direita (4 cols): Insights Pessoais & Qualidade + Agent Innovation Feed */}
          <div className="flex flex-col gap-5 lg:col-span-4">
            {/* Widget 3: Insights Pessoais & Qualidade */}
            <section
              aria-label="Insights Pessoais e Qualidade"
              className="flex flex-col gap-4 rounded-2xl border border-[#172636] bg-velt-bg-secondary p-4 sm:p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-velt-accent/12 text-velt-accent">
                    <Activity className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-velt-text-primary">
                      Insights Pessoais &amp; Qualidade
                    </h2>
                    <p className="text-[11px] text-velt-text-secondary">
                      Telemetria local • 100% no seu aparelho
                    </p>
                  </div>
                </div>
              </div>

              {/* Telemetria Local (useUsageInsights) */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-[#162535] bg-[#09111a] p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-velt-text-secondary">
                    <Clock className="h-3 w-3 text-velt-accent" aria-hidden="true" />
                    <span>Hoje</span>
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-velt-text-primary">
                    {formatMinutesLabel(insights.todayCallMinutes)}
                  </div>
                </div>

                <div className="rounded-xl border border-[#162535] bg-[#09111a] p-2.5">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-velt-text-secondary">
                    Sessões
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-velt-text-primary">
                    {insights.sessionsToday}
                  </div>
                </div>

                <div className="rounded-xl border border-[#162535] bg-[#09111a] p-2.5">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-velt-text-secondary">
                    Pico
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-velt-accent">
                    {insights.peakHourLabel}
                  </div>
                </div>
              </div>

              {/* Alvo de Qualidade Adaptativa (useQualityAdaptation) */}
              <div className="space-y-2 rounded-xl border border-[#182c40] bg-[#08121c] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-velt-text-primary">
                    <Zap className="h-3.5 w-3.5 text-velt-accent" aria-hidden="true" />
                    <span>{LABELS.qualityTarget}</span>
                  </span>
                  <Tooltip content={`${quality.modeBadge} • ${quality.resolutionLabel} • ${quality.maxBitrateMbps} Mbps`}>
                    <button
                      type="button"
                      aria-label={`Detalhes técnicos: ${quality.resolutionLabel}, ${quality.maxBitrateMbps} Mbps`}
                      className="flex h-6 w-6 items-center justify-center rounded-md text-[#6d849b] transition-colors hover:bg-white/5 hover:text-velt-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velt-accent"
                    >
                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>

                <p className="text-xs leading-relaxed text-velt-text-secondary">
                  {quality.reason}
                </p>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#1d3145] bg-[#0c1724] px-2 py-0.5 text-[11px] text-velt-text-secondary">
                    <Monitor className="h-3 w-3 text-velt-accent" aria-hidden="true" />
                    <span>{isDesktop ? LABELS.desktopApp : LABELS.webApp}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#1d3145] bg-[#0c1724] px-2 py-0.5 text-[11px] text-velt-text-secondary">
                    <Cpu className="h-3 w-3 text-velt-accent" aria-hidden="true" />
                    <span>{pttMode === 'ptt' ? 'PTT ativo' : 'Voz aberta'}</span>
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] text-velt-text-secondary">
                <span>Total acumulado: {formatMinutesLabel(insights.totalCallMinutes)}</span>
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="inline-flex items-center gap-1 font-medium text-velt-accent hover:underline"
                  >
                    <Settings className="h-3 w-3" aria-hidden="true" />
                    <span>Perfil e Qualidade</span>
                  </button>
                )}
              </div>
            </section>

            {/* Widget: Serendipidade & Café Aleatório */}
            <section
              aria-label="Serendipidade e Café Aleatório"
              className="flex flex-col gap-3 rounded-2xl border border-[#172636] bg-velt-bg-secondary p-4 sm:p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-velt-accent/12 text-velt-accent">
                    <Coffee className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-velt-text-primary">
                      Serendipidade &amp; Café
                    </h2>
                    <p className="text-[11px] text-velt-text-secondary">
                      {serendipity.randomCoffee.scheduledLabel}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => serendipity.shuffleRandomCoffee()}
                  aria-label="Sortear novo café aleatório"
                  title="Sortear novo café"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#22384f] bg-[#0f1b28] px-2 py-1 text-[11px] font-medium text-velt-accent transition hover:border-velt-accent/50"
                >
                  <Shuffle className="h-3 w-3" aria-hidden="true" />
                  <span>Sortear</span>
                </button>
              </div>

              <div className="space-y-2 rounded-xl border border-[#17283a] bg-[#09111a] p-3">
                <div className="text-xs font-semibold text-velt-text-primary">
                  {serendipity.randomCoffee.topic}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {serendipity.randomCoffee.participants.map((p) => (
                    <span
                      key={p.id}
                      className="inline-flex items-center gap-1 rounded-full border border-[#1d3145] bg-[#0c1622] px-2 py-0.5 text-[11px] text-velt-text-primary"
                    >
                      <span>{p.name}</span>
                      <span className="font-mono text-[10px] text-velt-accent">{p.tag}</span>
                    </span>
                  ))}
                </div>
                {serendipity.matches[0] && (
                  <div className="border-t border-[#152433] pt-2 text-[11px] text-velt-text-secondary">
                    Match:{' '}
                    <span className="font-mono font-semibold text-velt-accent">
                      {serendipity.matches[0].userTag} × {serendipity.matches[0].friendTag}
                    </span>{' '}
                    com <strong className="text-velt-text-primary">{serendipity.matches[0].friendName}</strong>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onOpenFriends && (
                  <button
                    type="button"
                    onClick={onOpenFriends}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-velt-accent/14 px-3 py-1.5 text-xs font-semibold text-velt-accent transition hover:bg-velt-accent/25"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Abrir Serendipidade</span>
                  </button>
                )}
                {voiceChannels[0] && (
                  <button
                    type="button"
                    onClick={() => onSelectChannel(voiceChannels[0])}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#22384f] bg-[#0f1b28] px-3 py-1.5 text-xs font-medium text-velt-text-primary transition hover:border-velt-accent/50 hover:text-velt-accent"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-velt-accent" aria-hidden="true" />
                    <span>Iniciar Call</span>
                  </button>
                )}
              </div>
            </section>

            {/* Widget 4: Agent Innovation Feed */}
            <section
              aria-label="Agent Innovation Feed"
              className="flex flex-col gap-3.5 rounded-2xl border border-[#172636] bg-velt-bg-secondary p-4 sm:p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-velt-accent/12 text-velt-accent">
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-velt-text-primary">
                      Agent Innovation Feed
                    </h2>
                    <p className="text-[11px] text-velt-text-secondary">
                      Sugestões inteligentes da sua sessão
                    </p>
                  </div>
                </div>

                {innovationFeed.dismissedCount > 0 && (
                  <button
                    type="button"
                    onClick={innovationFeed.resetDismissed}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#22384f] bg-[#0f1b28] px-2 py-1 text-[11px] font-medium text-velt-accent transition hover:border-velt-accent/50"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Restaurar ({innovationFeed.dismissedCount})</span>
                  </button>
                )}
              </div>

              {innovationFeed.ideas.length === 0 ? (
                <div className="space-y-3 rounded-xl border border-[#162535] bg-[#09111a] p-4 text-center">
                  <p className="text-xs text-velt-text-secondary">
                    Todas as sugestões atuais foram dispensadas.
                  </p>
                  <button
                    type="button"
                    onClick={innovationFeed.resetDismissed}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-velt-accent/14 px-3 py-1.5 text-xs font-semibold text-velt-accent transition hover:bg-velt-accent/25"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Mostrar sugestões novamente</span>
                  </button>
                </div>
              ) : (
                <ul className="space-y-2.5" role="list">
                  {innovationFeed.ideas.map((idea) => {
                    const canRunAction =
                      Boolean(idea.actionLabel) ||
                      Boolean(onOpenSettings) ||
                      idea.id === 'organize-text-channels';
                    const ctaLabel =
                      idea.actionLabel ??
                      (idea.id === 'organize-text-channels'
                        ? 'Abrir servidor'
                        : 'Ajustar agora');

                    return (
                      <li
                        key={idea.id}
                        className="space-y-2.5 rounded-xl border border-[#17283a] bg-[#09111a] p-3.5 transition-colors hover:border-velt-accent/35"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md bg-[#132233] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-velt-accent">
                              {IDEA_CATEGORY_LABEL[idea.category]}
                            </span>
                            <span className="rounded-md bg-[#11202e] px-2 py-0.5 text-[10px] font-medium text-velt-text-secondary">
                              {idea.impactLabel}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => innovationFeed.dismissIdea(idea.id)}
                            aria-label={`Dispensar sugestão: ${idea.title}`}
                            title="Dispensar sugestão"
                            className="rounded-md p-1 text-velt-text-secondary transition hover:bg-white/5 hover:text-velt-text-primary"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>

                        <div>
                          <h3 className="text-xs font-semibold text-velt-text-primary">
                            {idea.title}
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-velt-text-secondary">
                            {idea.description}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          {canRunAction ? (
                            <button
                              type="button"
                              onClick={() => handleIdeaAction(idea)}
                              className="inline-flex items-center gap-1 rounded-lg bg-velt-accent/14 px-2.5 py-1 text-[11px] font-semibold text-velt-accent transition hover:bg-velt-accent/25"
                            >
                              {idea.vote === 'up' && (
                                <Check className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{ctaLabel}</span>
                            </button>
                          ) : (
                            <span />
                          )}

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                idea.vote === 'up'
                                  ? innovationFeed.clearVote(idea.id)
                                  : innovationFeed.voteIdea(idea.id, 'up')
                              }
                              aria-pressed={idea.vote === 'up'}
                              aria-label={`Aprovar sugestão: ${idea.title}`}
                              title="Útil"
                              className={cn(
                                'inline-flex h-7 w-7 items-center justify-center rounded-lg border transition',
                                idea.vote === 'up'
                                  ? 'border-velt-success/50 bg-velt-success/15 text-velt-success'
                                  : 'border-[#1f3042] bg-[#0f1824] text-velt-text-secondary hover:border-velt-accent/40 hover:text-velt-text-primary',
                              )}
                            >
                              <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                idea.vote === 'down'
                                  ? innovationFeed.clearVote(idea.id)
                                  : innovationFeed.voteIdea(idea.id, 'down')
                              }
                              aria-pressed={idea.vote === 'down'}
                              aria-label={`Rejeitar sugestão: ${idea.title}`}
                              title="Não relevante"
                              className={cn(
                                'inline-flex h-7 w-7 items-center justify-center rounded-lg border transition',
                                idea.vote === 'down'
                                  ? 'border-velt-error/50 bg-velt-error/15 text-velt-error'
                                  : 'border-[#1f3042] bg-[#0f1824] text-velt-text-secondary hover:border-velt-error/40 hover:text-velt-text-primary',
                              )}
                            >
                              <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}
