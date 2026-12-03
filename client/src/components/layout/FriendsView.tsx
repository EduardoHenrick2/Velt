// client/src/components/layout/FriendsView.tsx
//
// Tela 2 — Social Hub Interativo (Cyber Ciano):
// - Integração com AgentSocialGraph (useSocialGraph) e AgentProfileEngine (useProfileEngine)
// - Filtros (Online / Todos / Pendentes) + grupos inteligentes (Em Call, Gamers, Disponíveis, Offline)
// - Toggle "Lista" | "Mapa Vivo" (constelação SVG interativa que respeita privacy.shareLiveMap)
// - Cards com status dinâmico, Friend Pulse (7 dias) e ações rápidas (Chamar, DM, Convidar p/ server, Histórico)
// - Painel direito com abas "DM" e "Feed de Atividade" em tempo real
import { useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Activity,
  Check,
  Clock,
  Coffee,
  Eye,
  EyeOff,
  Gamepad2,
  History,
  List,
  MapPin,
  MessageSquare,
  Phone,
  PhoneCall,
  Plus,
  Radar,
  RotateCcw,
  Send,
  Shield,
  Shuffle,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { initialsFor } from '../../lib/avatar';
import { cn } from '../../lib/utils';
import { LABELS, peopleCount } from '../../copy/labels';
import {
  friendFromMember,
  getPresenceStatusMeta,
  getPulseCount,
  isVisibleToPeer,
  useContextRooms,
  useProfileEngine,
  useSerendipityEngine,
  useSocialGraph,
  useSwarmAuditLog,
} from '../../swarm';
import type {
  ComplementaryMatch,
  FriendGroup,
  InteractionKind,
  SocialFriendInput,
  SocialFriendSummary,
} from '../../swarm';
import type { AuthUser, Channel, Member, ServerSummary } from '../../types/api';
import { Avatar } from '../ui/Avatar';

type FriendFilter = 'online' | 'all' | 'pending';
type HubViewMode = 'list' | 'map';
type RightPaneTab = 'dm' | 'activity' | 'serendipity';

interface FriendEntry {
  id: string;
  username: string;
  tag: string;
  avatarUrl: string | null;
  status: 'online' | 'offline' | 'pending';
  activity: string;
  fromPresence?: boolean;
  inCall?: boolean;
  isGaming?: boolean;
  tags?: string[];
}

interface DirectMessage {
  id: string;
  sender: string;
  isSelf: boolean;
  text: string;
  time: string;
}

export interface FriendsViewProps {
  currentUser: AuthUser;
  /** Membros online reais do servidor atual (excluindo o próprio usuário). */
  members: Member[];
  /** Sala de voz disponível para iniciar chamada rápida P2P. */
  primaryVoiceChannel: Channel | null;
  onStartCall: () => void;
  addFriendOpen?: boolean;
  onAddFriendOpenChange?: (open: boolean) => void;
  /** Props opcionais do Social Hub Interativo. */
  servers?: ServerSummary[];
  onSelectServer?: (id: string) => void;
  onInviteToServer?: () => void;
  callChannelId?: string | null;
  canInvite?: boolean;
}

const STORAGE_KEY = 'velt_custom_friends_v1';

function loadCustomFriends(): FriendEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as FriendEntry[]) : [];
  } catch {
    return [];
  }
}

function saveCustomFriends(list: FriendEntry[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Storage indisponível (modo privado/quota).
  }
}

function shortTag(id: string): string {
  const digits = id.replace(/[^0-9a-f]/gi, '').slice(-4).toUpperCase();
  return `#${digits || '0000'}`;
}

function groupBadgeLabel(group: FriendGroup): string {
  switch (group) {
    case 'Em Call':
      return 'Na Sala';
    case 'Gamers':
      return 'Jogando';
    case 'Disponíveis':
      return 'Disponível';
    case 'Offline':
      return 'Offline';
    case 'Pendentes':
      return 'Pendente';
  }
}

function groupIcon(group: FriendGroup) {
  switch (group) {
    case 'Em Call':
      return PhoneCall;
    case 'Gamers':
      return Gamepad2;
    case 'Disponíveis':
      return Sparkles;
    case 'Offline':
      return Clock;
    case 'Pendentes':
      return UserPlus;
  }
}

function groupRingColor(group: FriendGroup): string {
  switch (group) {
    case 'Em Call':
      return '#f97316';
    case 'Gamers':
      return '#a855f7';
    case 'Disponíveis':
      return '#22c55e';
    default:
      return '#64748b';
  }
}

function interactionLabel(kind: InteractionKind): string {
  switch (kind) {
    case 'call':
      return LABELS.directCall;
    case 'dm':
      return 'Mensagem direta';
    case 'invite':
      return 'Convite p/ servidor';
  }
}

function formatShortTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function PulseMeter({ count }: { count: number }) {
  const activeBars = count === 0 ? 0 : Math.min(5, Math.ceil(count / 2));
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#1a2c3e] bg-[#0a131d] px-2 py-0.5"
      title={`Friend Pulse: ${count} ${count === 1 ? 'interação' : 'interações'} nos últimos 7 dias`}
      aria-label={`Pulso de interações: ${count} em 7 dias`}
    >
      <span className="inline-flex items-end gap-0.5" aria-hidden="true">
        {[6, 8, 10, 12, 14].map((h, idx) => (
          <span
            key={h}
            className={cn(
              'w-0.5 rounded-full transition-colors',
              idx < activeBars ? 'bg-velt-accent' : 'bg-[#223548]',
            )}
            style={{ height: `${h}px` }}
          />
        ))}
      </span>
      <span className="whitespace-nowrap font-mono text-[10px] font-semibold text-velt-accent">
        {count}× 7d
      </span>
    </span>
  );
}

export function FriendsView({
  currentUser,
  members,
  primaryVoiceChannel,
  onStartCall,
  addFriendOpen: controlledAddOpen,
  onAddFriendOpenChange,
  servers = [],
  onSelectServer,
  onInviteToServer,
  callChannelId = null,
  canInvite = false,
}: FriendsViewProps) {
  const [filter, setFilter] = useState<FriendFilter>('online');
  const [groupFilter, setGroupFilter] = useState<FriendGroup | 'all'>('all');
  const [hubView, setHubView] = useState<HubViewMode>('list');
  const [rightTab, setRightTab] = useState<RightPaneTab>('dm');
  const [customFriends, setCustomFriends] = useState<FriendEntry[]>(() => loadCustomFriends());
  const [internalAddOpen, setInternalAddOpen] = useState(false);
  const [newFriendInput, setNewFriendInput] = useState('');
  const [addFeedback, setAddFeedback] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [selectedFriendId, setSelectedFriendId] = useState<string | null>(null);
  const [historyFriendId, setHistoryFriendId] = useState<string | null>(null);
  const [dmInput, setDmInput] = useState('');
  const [threads, setThreads] = useState<Record<string, DirectMessage[]>>({});
  const dmInputRef = useRef<HTMLInputElement>(null);

  const addOpen = controlledAddOpen ?? internalAddOpen;
  const setAddOpen = (open: boolean) => {
    setInternalAddOpen(open);
    onAddFriendOpenChange?.(open);
  };

  const { profile, updateProfile, toggleGhostFriend } = useProfileEngine();
  const auditEvents = useSwarmAuditLog(16);
  const presenceMeta = getPresenceStatusMeta(profile.presenceMode);
  const isSelectiveGhost = profile.presenceMode === 'ghost_selective';

  // Combina membros online reais (sem o próprio usuário) + amigos locais.
  const allFriends = useMemo<FriendEntry[]>(() => {
    const presenceEntries: FriendEntry[] = members
      .filter((m) => m.userId !== currentUser.id)
      .map((m) => {
        const base = friendFromMember(m, {
          activity: primaryVoiceChannel
            ? `Disponível para ${primaryVoiceChannel.name}`
            : 'Online • Disponível',
        });
        return {
          id: base.id,
          username: base.username,
          tag: shortTag(m.userId),
          avatarUrl: m.avatarUrl,
          status: 'online',
          activity: base.activity ?? 'Online • Disponível',
          fromPresence: true,
          inCall: base.inCall,
          isGaming: base.isGaming,
        };
      });

    const seen = new Set(presenceEntries.map((f) => f.username.toLowerCase()));
    const extras = customFriends.filter((f) => !seen.has(f.username.toLowerCase()));
    return [...presenceEntries, ...extras];
  }, [members, currentUser.id, primaryVoiceChannel, customFriends]);

  const friendLookup = useMemo(() => {
    const map = new Map<string, FriendEntry>();
    for (const f of allFriends) map.set(f.id, f);
    return map;
  }, [allFriends]);

  const socialInputs = useMemo<SocialFriendInput[]>(
    () =>
      allFriends.map((f) => ({
        id: f.id,
        username: f.username,
        status: f.status,
        activity: f.activity,
        inCall: f.inCall,
        tags: f.tags,
        isGaming: f.isGaming,
      })),
    [allFriends],
  );

  const socialGraph = useSocialGraph(socialInputs);
  const serendipity = useSerendipityEngine(currentUser, profile, socialInputs);
  const activeContextServerId = primaryVoiceChannel?.serverId ?? servers[0]?.id ?? null;
  const { spawnContextRoom } = useContextRooms(activeContextServerId, members, profile.tags);

  const allSummaries = useMemo(
    () => socialGraph.clusters.flatMap((c) => c.friends),
    [socialGraph.clusters],
  );
  const onlineSummaries = useMemo(
    () => allSummaries.filter((f) => f.status === 'online'),
    [allSummaries],
  );
  const acceptedSummaries = useMemo(
    () => allSummaries.filter((f) => f.status !== 'pending'),
    [allSummaries],
  );
  const pendingSummaries = useMemo(
    () => allSummaries.filter((f) => f.status === 'pending'),
    [allSummaries],
  );

  // Clusters visíveis de acordo com a aba (Online / Todos / Pendentes) + filtro de grupo inteligente.
  const visibleClusters = useMemo(() => {
    const base = socialGraph.clusters
      .map((cluster) => {
        const filtered = cluster.friends.filter((f) => {
          if (filter === 'online') return f.status === 'online';
          if (filter === 'pending') return f.status === 'pending';
          return f.status !== 'pending';
        });
        return { group: cluster.group, friends: filtered };
      })
      .filter((c) => c.friends.length > 0);

    if (groupFilter === 'all' || filter === 'pending') return base;
    return base.filter((c) => c.group === groupFilter);
  }, [socialGraph.clusters, filter, groupFilter]);

  const visibleFriendsCount = useMemo(
    () => visibleClusters.reduce((acc, c) => acc + c.friends.length, 0),
    [visibleClusters],
  );

  const selectedSummary =
    acceptedSummaries.find((f) => f.id === selectedFriendId) ?? acceptedSummaries[0] ?? null;
  const selectedEntry = selectedSummary ? friendLookup.get(selectedSummary.id) ?? null : null;
  const selectedMessages = selectedSummary ? threads[selectedSummary.id] ?? [] : [];

  // Posições determinísticas na constelação "Mapa Vivo" agrupadas por afinidade/pulso.
  const radarNodes = useMemo(() => {
    const cx = 300;
    const cy = 190;
    const total = onlineSummaries.length;
    return onlineSummaries.map((friend, index) => {
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / Math.max(1, total);
      const baseRadius =
        friend.group === 'Em Call'
          ? 88
          : friend.group === 'Gamers'
            ? 122
            : 148;
      const pulsePull = Math.min(28, friend.pulseCount * 4);
      const radius = Math.max(70, baseRadius - pulsePull);
      return {
        friend,
        x: Math.round(cx + radius * Math.cos(angle)),
        y: Math.round(cy + radius * Math.sin(angle)),
        ringColor: groupRingColor(friend.group),
      };
    });
  }, [onlineSummaries]);

  // Linha do tempo combinada de pulsos (últimos 7 dias) para o Feed de Atividade.
  const pulseTimeline = useMemo(() => {
    const items: Array<{
      id: string;
      friendId: string;
      username: string;
      kind: InteractionKind;
      at: number;
    }> = [];

    for (const [friendId, events] of Object.entries(socialGraph.pulse)) {
      if (historyFriendId && friendId !== historyFriendId) continue;
      const friend = friendLookup.get(friendId);
      const username = friend?.username ?? 'Amigo';
      for (const evt of events) {
        items.push({
          id: `${friendId}-${evt.at}-${evt.kind}`,
          friendId,
          username,
          kind: evt.kind,
          at: evt.at,
        });
      }
    }

    items.sort((a, b) => b.at - a.at);
    return items.slice(0, 20);
  }, [socialGraph.pulse, historyFriendId, friendLookup]);

  const socialAuditEvents = useMemo(
    () => auditEvents.filter((e) => e.topic === 'social.graph.changed').slice(-6).reverse(),
    [auditEvents],
  );

  const handleAddFriend = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newFriendInput.trim();
    if (!cleaned) return;

    const [rawName, rawTag] = cleaned.split('#');
    const username = rawName.trim();
    if (username.length < 2) {
      setAddFeedback('Digite pelo menos 2 caracteres para o nome de usuário.');
      return;
    }

    if (allFriends.some((f) => f.username.toLowerCase() === username.toLowerCase())) {
      setAddFeedback(`${username} já está na sua lista.`);
      return;
    }

    const entry: FriendEntry = {
      id: `local-${Date.now()}`,
      username,
      tag: rawTag ? `#${rawTag.trim().slice(0, 6)}` : `#${Math.floor(1000 + Math.random() * 9000)}`,
      avatarUrl: null,
      status: 'pending',
      activity: 'Pedido enviado • Aguardando confirmação',
    };

    const next = [entry, ...customFriends];
    setCustomFriends(next);
    saveCustomFriends(next);
    setNewFriendInput('');
    setAddFeedback(`Pedido enviado para ${username}.`);
    setFilter('pending');
  };

  const handleAcceptPending = (id: string) => {
    const next = customFriends.map((f) =>
      f.id === id ? { ...f, status: 'online' as const, activity: 'Online • Disponível' } : f,
    );
    setCustomFriends(next);
    saveCustomFriends(next);
    setSelectedFriendId(id);
    setFilter('online');
  };

  const handleRemovePending = (id: string) => {
    const next = customFriends.filter((f) => f.id !== id);
    setCustomFriends(next);
    saveCustomFriends(next);
  };

  const handleCallFriend = (friend: SocialFriendSummary) => {
    socialGraph.recordInteraction(friend.id, 'call');
    setSelectedFriendId(friend.id);
    setActionFeedback(`Chamada registrada com ${friend.username}.`);
    if (primaryVoiceChannel) {
      onStartCall();
    }
  };

  const handleOpenDm = (friend: SocialFriendSummary) => {
    setSelectedFriendId(friend.id);
    setRightTab('dm');
    window.requestAnimationFrame(() => dmInputRef.current?.focus());
  };

  const handleInviteFriendToServer = (friend: SocialFriendSummary) => {
    const nextCount = socialGraph.recordInteraction(friend.id, 'invite');
    if (onInviteToServer) {
      onInviteToServer();
      setActionFeedback(`Convite preparado para ${friend.username} (${nextCount}× 7d).`);
    } else if (servers.length > 0 && onSelectServer) {
      setActionFeedback(
        `Convite registrado para ${friend.username} (${nextCount}× 7d). Abra um servidor com permissão para gerar o link.`,
      );
    } else {
      setActionFeedback(`Interação de convite registrada para ${friend.username}.`);
    }
  };

  const handleOpenHistory = (friend: SocialFriendSummary) => {
    setSelectedFriendId(friend.id);
    setHistoryFriendId(friend.id);
    setRightTab('activity');
  };

  const handleToggleGhostVisibility = (friend: SocialFriendSummary) => {
    const nextVisible = !isVisibleToPeer(profile, friend.id);
    toggleGhostFriend(friend.id);
    setActionFeedback(
      nextVisible
        ? `${friend.username} agora vê você online no Modo Fantasma Seletivo.`
        : `${friend.username} foi ocultado no Modo Fantasma Seletivo.`,
    );
  };

  const handleCreateSerendipityRoom = (match: ComplementaryMatch) => {
    const created = spawnContextRoom({
      serverId: activeContextServerId ?? 'global',
      topic: match.suggestedGroupName,
      title: match.suggestedGroupName,
      creatorUserId: currentUser.id,
      interestedUserIds: [currentUser.id, match.friendId],
      pinnedNotes: [match.icebreaker],
    });
    socialGraph.recordInteraction(match.friendId, 'invite');
    setActionFeedback(
      `Grupo/Sala "${created.title}" (${match.userTag} × ${match.friendTag}) criado nas Salas de Contexto!`,
    );
  };

  const handleInviteSerendipityCall = (match: ComplementaryMatch) => {
    socialGraph.recordInteraction(match.friendId, 'call');
    setSelectedFriendId(match.friendId);
    if (primaryVoiceChannel) {
      setActionFeedback(
        `Convite de call enviado para ${match.friendName} em ${primaryVoiceChannel.name}.`,
      );
      onStartCall();
    } else {
      setActionFeedback(
        `Chamada registrada para ${match.friendName}. Abra ou crie um servidor com sala de voz para conectar.`,
      );
    }
  };

  const handleJoinRandomCoffee = () => {
    const coffee = serendipity.randomCoffee;
    const created = spawnContextRoom({
      serverId: activeContextServerId ?? 'global',
      topic: coffee.topic,
      title: coffee.title,
      iconKey: 'sparkles',
      creatorUserId: currentUser.id,
      interestedUserIds: coffee.participants.map((p) => p.id),
      pinnedNotes: coffee.icebreakers,
    });
    for (const participant of coffee.participants) {
      if (participant.id !== currentUser.id && participant.id !== 'self') {
        socialGraph.recordInteraction(participant.id, 'call');
      }
    }
    if (primaryVoiceChannel) {
      setActionFeedback(
        `Você entrou no "${created.title}"! Conectando em ${primaryVoiceChannel.name}...`,
      );
      onStartCall();
    } else {
      setActionFeedback(
        `Sala "${created.title}" preparada! Abra um servidor com voz para iniciar o café.`,
      );
    }
  };

  const handleSendDm = (e: FormEvent) => {
    e.preventDefault();
    const text = dmInput.trim();
    if (!text || !selectedSummary) return;

    const now = new Date();
    const time = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const msg: DirectMessage = {
      id: `${Date.now()}`,
      sender: currentUser.username,
      isSelf: true,
      text,
      time,
    };

    setThreads((prev) => ({
      ...prev,
      [selectedSummary.id]: [...(prev[selectedSummary.id] ?? []), msg],
    }));
    socialGraph.recordInteraction(selectedSummary.id, 'dm');
    setDmInput('');
  };

  const tabClass = (active: boolean) =>
    cn(
      'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
      active
        ? 'bg-velt-accent/14 font-semibold text-velt-accent'
        : 'text-velt-text-secondary hover:bg-white/5 hover:text-velt-text-primary',
    );

  const availableGroupChips: Array<{ id: FriendGroup | 'all'; label: string }> =
    filter === 'online'
      ? [
          { id: 'all', label: 'Todos os grupos' },
          { id: 'Em Call', label: 'Em Call' },
          { id: 'Gamers', label: 'Gamers' },
          { id: 'Disponíveis', label: 'Disponíveis' },
        ]
      : filter === 'all'
        ? [
            { id: 'all', label: 'Todos os grupos' },
            { id: 'Em Call', label: 'Em Call' },
            { id: 'Gamers', label: 'Gamers' },
            { id: 'Disponíveis', label: 'Disponíveis' },
            { id: 'Offline', label: 'Offline' },
          ]
        : [];

  return (
    <main className="flex h-full min-h-0 flex-col overflow-y-auto velt-scroll lg:grid lg:grid-cols-5 lg:overflow-hidden">
      {/* Centro (3 cols): Social Hub — Filtros, Smart Groups, Mapa Vivo e Lista */}
      <section
        aria-label="Social Hub e Lista de Amigos"
        className="flex shrink-0 flex-col gap-4 border-b border-velt-border p-4 sm:p-5 lg:col-span-3 lg:min-h-0 lg:overflow-y-auto lg:border-b-0 lg:border-r velt-scroll"
      >
        {/* Top Controls: Tabs + Toggle Lista/Mapa Vivo + Adicionar Amigo */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filtrar amigos">
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'online'}
              onClick={() => {
                setFilter('online');
                setGroupFilter('all');
              }}
              className={tabClass(filter === 'online')}
            >
              Online ({onlineSummaries.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              onClick={() => {
                setFilter('all');
                setGroupFilter('all');
              }}
              className={tabClass(filter === 'all')}
            >
              Todos ({acceptedSummaries.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'pending'}
              onClick={() => {
                setFilter('pending');
                setGroupFilter('all');
              }}
              className={tabClass(filter === 'pending')}
            >
              Pendentes ({pendingSummaries.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* View Toggle: Lista | Mapa Vivo */}
            <div
              role="group"
              aria-label="Modo de visualização"
              className="inline-flex items-center rounded-xl border border-[#1a2b3d] bg-[#0a121c] p-0.5"
            >
              <button
                type="button"
                aria-pressed={hubView === 'list'}
                onClick={() => setHubView('list')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                  hubView === 'list'
                    ? 'bg-velt-accent/15 font-semibold text-velt-accent'
                    : 'text-velt-text-secondary hover:text-velt-text-primary',
                )}
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Lista</span>
              </button>
              <button
                type="button"
                aria-pressed={hubView === 'map'}
                onClick={() => setHubView('map')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                  hubView === 'map'
                    ? 'bg-velt-accent/15 font-semibold text-velt-accent'
                    : 'text-velt-text-secondary hover:text-velt-text-primary',
                )}
              >
                <Radar className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Mapa Vivo</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setAddOpen(!addOpen);
                setAddFeedback(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-velt-accent px-3 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110"
            >
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Adicionar Amigo</span>
            </button>
          </div>
        </div>

        {/* Sub-filtros de grupos inteligentes (AgentSocialGraph) */}
        {hubView === 'list' && availableGroupChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {availableGroupChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                aria-pressed={groupFilter === chip.id}
                onClick={() => setGroupFilter(chip.id)}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                  groupFilter === chip.id
                    ? 'border-velt-accent/45 bg-velt-accent/12 text-velt-accent'
                    : 'border-[#1a2b3d] bg-[#0b131e] text-velt-text-secondary hover:border-velt-accent/30 hover:text-velt-text-primary',
                )}
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}

        {actionFeedback && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-velt-accent/30 bg-velt-accent/10 px-3 py-2 text-xs text-velt-accent">
            <span>{actionFeedback}</span>
            <button
              type="button"
              onClick={() => setActionFeedback(null)}
              aria-label="Fechar aviso"
              className="rounded p-0.5 hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {(isSelectiveGhost || profile.presenceMode === 'invisible') && (
          <div
            role="status"
            className={cn(
              'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs',
              isSelectiveGhost
                ? 'border-purple-400/35 bg-purple-500/10 text-purple-200'
                : 'border-[#273a4f] bg-[#0c141f] text-velt-text-secondary',
            )}
          >
            <div className="flex items-center gap-2">
              {isSelectiveGhost ? (
                <Eye className="h-3.5 w-3.5 shrink-0 text-purple-300" aria-hidden="true" />
              ) : (
                <EyeOff className="h-3.5 w-3.5 shrink-0 text-velt-text-secondary" aria-hidden="true" />
              )}
              <span>
                {isSelectiveGhost
                  ? `${presenceMeta.label} ativo • ${profile.ghostVisibleFriendIds.length} amigo(s) na lista VIP veem você online`
                  : `${presenceMeta.label} ativo • Seu status online está oculto para todos`}
              </span>
            </div>
            {isSelectiveGhost && (
              <span className="font-mono text-[10px] text-purple-300">
                Clique no olho para alternar
              </span>
            )}
          </div>
        )}

        {/* Destaque rápido de Serendipidade & Café Aleatório */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1b3248] bg-[#0a1522] px-3.5 py-2.5 text-xs">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-velt-accent/15 text-velt-accent">
              <Coffee className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-velt-text-primary">
                  {serendipity.randomCoffee.title}
                </span>
                <span className="rounded-full bg-[#132538] px-2 py-0.5 font-mono text-[10px] text-velt-accent">
                  {serendipity.randomCoffee.scheduledLabel}
                </span>
              </div>
              <p className="truncate text-[11px] text-velt-text-secondary">
                {serendipity.matches[0]
                  ? `Sugestão: ${serendipity.matches[0].userTag} × ${serendipity.matches[0].friendTag} com ${serendipity.matches[0].friendName}`
                  : serendipity.randomCoffee.topic}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleJoinRandomCoffee}
              className="inline-flex items-center gap-1 rounded-lg bg-velt-accent px-2.5 py-1.5 text-[11px] font-bold text-[#041016] transition hover:brightness-110"
            >
              <Coffee className="h-3 w-3" aria-hidden="true" />
              <span>Entrar no Café Aleatório</span>
            </button>
            <button
              type="button"
              onClick={() => setRightTab('serendipity')}
              className="inline-flex items-center gap-1 rounded-lg border border-[#22384f] bg-[#0f1b28] px-2.5 py-1.5 text-[11px] font-semibold text-velt-accent transition hover:border-velt-accent/50"
            >
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              <span>Serendipidade ({serendipity.matches.length})</span>
            </button>
          </div>
        </div>

        {/* Formulário inline de Adicionar Amigo */}
        {addOpen && (
          <form
            onSubmit={handleAddFriend}
            className="space-y-2 rounded-xl border border-velt-accent/30 bg-[#0b1520] p-3.5"
          >
            <div className="flex items-center justify-between">
              <label htmlFor="add-friend-input" className="text-xs font-semibold text-velt-text-primary">
                Adicionar por nome de usuário
              </label>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                aria-label="Fechar formulário"
                className="rounded p-0.5 text-velt-text-secondary hover:text-velt-text-primary"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                id="add-friend-input"
                type="text"
                value={newFriendInput}
                onChange={(e) => setNewFriendInput(e.target.value)}
                placeholder="Ex.: Lucas#0427"
                className="min-w-0 flex-1 rounded-xl border border-[#1e2f42] bg-[#0f1824] px-3 py-2 text-xs text-velt-text-primary outline-none focus:border-velt-accent"
              />
              <button
                type="submit"
                className="rounded-xl bg-velt-accent px-4 py-2 text-xs font-bold text-[#041016] transition hover:brightness-110"
              >
                Enviar pedido
              </button>
            </div>
            {addFeedback && <p className="text-xs text-velt-accent">{addFeedback}</p>}
          </form>
        )}

        {/* Visualização 1: Mapa Vivo (Constelação Social com respeito à privacidade) */}
        {hubView === 'map' ? (
          <div className="flex flex-1 flex-col gap-3">
            {/* Banner de Privacidade (privacy.shareLiveMap) */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1a2c3e] bg-[#09121c] px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-velt-text-secondary">
                <Shield
                  className={cn(
                    'h-4 w-4 shrink-0',
                    profile.privacy.shareLiveMap ? 'text-velt-accent' : 'text-velt-warning',
                  )}
                  aria-hidden="true"
                />
                <span>
                  {profile.privacy.shareLiveMap
                    ? 'Mapa Vivo ativo • Posição compartilhada conforme privacidade'
                    : 'Privacidade: seu sinal no Mapa Vivo está oculto (privacy.shareLiveMap = off)'}
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  updateProfile({
                    privacy: { shareLiveMap: !profile.privacy.shareLiveMap },
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#22384f] bg-[#0f1b28] px-2.5 py-1 text-[11px] font-semibold text-velt-accent transition hover:border-velt-accent/50"
              >
                {profile.privacy.shareLiveMap ? (
                  <>
                    <EyeOff className="h-3 w-3" aria-hidden="true" />
                    <span>Ocultar meu sinal</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-3 w-3" aria-hidden="true" />
                    <span>Ativar Mapa Vivo</span>
                  </>
                )}
              </button>
            </div>

            {!profile.privacy.shareLiveMap ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border border-[#1a2c3e] bg-[#081019] p-8 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-velt-warning/12 text-velt-warning">
                  <EyeOff className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-velt-text-primary">
                    Mapa Vivo pausado por privacidade
                  </h2>
                  <p className="max-w-sm text-xs text-velt-text-secondary">
                    Você desativou o compartilhamento de constelação em Configurações → Privacidade.
                    Ative novamente quando quiser visualizar seus amigos no radar ao vivo.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => updateProfile({ privacy: { shareLiveMap: true } })}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-velt-accent px-4 py-2 text-xs font-bold text-[#041016] transition hover:brightness-110"
                >
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ativar constelação ao vivo</span>
                </button>
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border border-[#18293b] bg-[#070d14]">
                <svg
                  viewBox="0 0 600 380"
                  role="img"
                  aria-label="Mapa Vivo de amigos online organizados por grupo e Friend Pulse"
                  className="h-auto w-full select-none"
                >
                  <defs>
                    <radialGradient id="velt-radar-glow" cx="50%" cy="50%" r="52%">
                      <stop offset="0%" stopColor="#06d6f0" stopOpacity="0.16" />
                      <stop offset="65%" stopColor="#06d6f0" stopOpacity="0.03" />
                      <stop offset="100%" stopColor="#070d14" stopOpacity="0" />
                    </radialGradient>
                  </defs>

                  <rect width="600" height="380" fill="url(#velt-radar-glow)" />
                  <circle cx="300" cy="190" r="68" fill="none" stroke="#152638" strokeDasharray="4 4" />
                  <circle cx="300" cy="190" r="115" fill="none" stroke="#122130" strokeDasharray="3 5" />
                  <circle cx="300" cy="190" r="160" fill="none" stroke="#101d2b" />

                  <line x1="300" y1="22" x2="300" y2="358" stroke="#101e2d" strokeWidth="1" />
                  <line x1="80" y1="190" x2="520" y2="190" stroke="#101e2d" strokeWidth="1" />

                  {/* Conexões entre você e seus amigos online */}
                  {radarNodes.map(({ friend, x, y, ringColor }) => {
                    const isSelected = selectedSummary?.id === friend.id;
                    return (
                      <line
                        key={`radar-edge-${friend.id}`}
                        x1={300}
                        y1={190}
                        x2={x}
                        y2={y}
                        stroke={isSelected ? '#06d6f0' : ringColor}
                        strokeWidth={isSelected ? 2.4 : 1.3}
                        strokeDasharray={friend.pulseCount > 0 ? 'none' : '4 4'}
                        strokeOpacity={isSelected ? 0.95 : 0.55}
                      />
                    );
                  })}

                  {/* Nó central: Você */}
                  <g transform="translate(300, 190)">
                    <circle r="32" fill="#06d6f0" fillOpacity="0.12" stroke="#06d6f0" strokeOpacity="0.4" />
                    <circle r="23" fill="#0c1724" stroke="#06d6f0" strokeWidth="2.2" />
                    <text
                      textAnchor="middle"
                      y="4"
                      fill="#e6f1f8"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {initialsFor(currentUser.username)}
                    </text>
                    <text textAnchor="middle" y="42" fill="#9db2c7" fontSize="10.5" fontWeight="600">
                      Você
                    </text>
                  </g>

                  {/* Nós de amigos */}
                  {radarNodes.map(({ friend, x, y, ringColor }) => {
                    const isSelected = selectedSummary?.id === friend.id;
                    return (
                      <g
                        key={`radar-node-${friend.id}`}
                        transform={`translate(${x}, ${y})`}
                        role="button"
                        tabIndex={0}
                        aria-label={`${friend.username} (${groupBadgeLabel(friend.group)}) — ${friend.pulseCount} interações em 7 dias`}
                        className="cursor-pointer outline-none"
                        onClick={() => {
                          setSelectedFriendId(friend.id);
                          setRightTab('dm');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedFriendId(friend.id);
                            setRightTab('dm');
                          }
                        }}
                      >
                        <circle
                          r={isSelected ? 24 : 20}
                          fill="#0b1521"
                          stroke={isSelected ? '#06d6f0' : ringColor}
                          strokeWidth={isSelected ? 2.5 : 1.7}
                        />
                        <text
                          textAnchor="middle"
                          y="4"
                          fill="#e6f1f8"
                          fontSize="10.5"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {initialsFor(friend.username)}
                        </text>
                        <text
                          textAnchor="middle"
                          y="34"
                          fill={isSelected ? '#06d6f0' : '#e6f1f8'}
                          fontSize="10.5"
                          fontWeight="600"
                        >
                          {friend.username.length > 12 ? `${friend.username.slice(0, 11)}…` : friend.username}
                        </text>
                      </g>
                    );
                  })}
                </svg>

                {/* Barra de contexto do amigo selecionado no Mapa Vivo */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#18293b] bg-[#0a121c] px-3.5 py-2.5 text-xs">
                  {onlineSummaries.length === 0 ? (
                    <span className="text-velt-text-secondary">
                      Nenhum amigo online no radar neste momento.
                    </span>
                  ) : selectedSummary ? (
                    <>
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="font-semibold text-velt-text-primary">
                          {selectedSummary.username}
                        </span>
                        <span className="text-velt-text-secondary">
                          {groupBadgeLabel(selectedSummary.group)}
                        </span>
                        <PulseMeter count={selectedSummary.pulseCount} />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleCallFriend(selectedSummary)}
                          disabled={!primaryVoiceChannel}
                          className="inline-flex items-center gap-1 rounded-lg bg-velt-accent/15 px-2.5 py-1 text-[11px] font-semibold text-velt-accent transition hover:bg-velt-accent/25 disabled:opacity-40"
                        >
                          <Phone className="h-3 w-3" aria-hidden="true" />
                          <span>Chamar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenDm(selectedSummary)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#22384f] bg-[#0f1b28] px-2.5 py-1 text-[11px] font-medium text-velt-text-primary transition hover:border-velt-accent/40"
                        >
                          <MessageSquare className="h-3 w-3 text-velt-accent" aria-hidden="true" />
                          <span>DM</span>
                        </button>
                      </div>
                    </>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        ) : visibleFriendsCount === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border border-velt-border bg-velt-bg-secondary/60 p-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#132233] text-velt-accent">
              <Users className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-velt-text-primary">
                {filter === 'pending'
                  ? 'Nenhum pedido pendente'
                  : filter === 'online'
                    ? 'Nenhum amigo online agora'
                    : 'Sua lista de amigos está vazia'}
              </p>
              <p className="max-w-xs text-xs text-velt-text-secondary">
                Membros online nos seus servidores aparecem aqui automaticamente, ou você pode
                adicionar amigos pelo nome.
              </p>
            </div>
          </div>
        ) : (
          /* Visualização 2: Lista agrupada por AgentSocialGraph */
          <div className="space-y-4">
            {visibleClusters.map((cluster) => {
              const GroupIcon = groupIcon(cluster.group);
              return (
                <div key={cluster.group} className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <h2 className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-velt-text-secondary">
                      <GroupIcon className="h-3.5 w-3.5 text-velt-accent" aria-hidden="true" />
                      <span>{cluster.group}</span>
                    </h2>
                    <span className="font-mono text-[11px] text-velt-text-secondary">
                      {cluster.friends.length}
                    </span>
                  </div>

                  <ul className="space-y-2.5" role="list">
                    {cluster.friends.map((friend) => {
                      const entry = friendLookup.get(friend.id);
                      const isSelected =
                        selectedSummary?.id === friend.id && friend.status !== 'pending';
                      const pulseCount = getPulseCount(socialGraph.pulse, friend.id);
                      const statusDot =
                        friend.status === 'online'
                          ? friend.group === 'Em Call'
                            ? 'bg-velt-live'
                            : 'bg-velt-success'
                          : friend.status === 'pending'
                            ? 'bg-velt-warning'
                            : 'bg-[#64748b]';

                      return (
                        <li
                          key={friend.id}
                          className={cn(
                            'group flex flex-col items-stretch justify-between gap-2.5 rounded-xl border p-3 transition-colors sm:flex-row sm:items-center sm:gap-3',
                            isSelected
                              ? 'border-velt-accent/45 bg-[#101c28]'
                              : 'border-[#172433] bg-velt-bg-secondary hover:border-velt-accent/35',
                          )}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <div className="relative shrink-0">
                              <Avatar
                                name={friend.username}
                                size={32}
                                src={entry?.avatarUrl}
                                className={cn(
                                  'h-9 w-9 border-velt-bg-secondary',
                                  friend.group === 'Em Call' && 'ring-2 ring-velt-accent/50',
                                )}
                                decorative
                              />
                              <span
                                className={cn(
                                  'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-velt-bg-secondary',
                                  statusDot,
                                )}
                                aria-hidden="true"
                              />
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-xs font-semibold text-velt-text-primary">
                                  {friend.username}
                                </span>
                                <span className="shrink-0 font-mono text-[11px] text-velt-text-secondary">
                                  {entry?.tag ?? shortTag(friend.id)}
                                </span>
                                <span
                                  className={cn(
                                    'shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold',
                                    friend.group === 'Em Call'
                                      ? 'bg-velt-live/15 text-velt-live'
                                      : friend.group === 'Gamers'
                                        ? 'bg-purple-500/15 text-purple-300'
                                        : friend.group === 'Disponíveis'
                                          ? 'bg-velt-success/15 text-velt-success'
                                          : 'bg-[#172534] text-velt-text-secondary',
                                  )}
                                >
                                  {groupBadgeLabel(friend.group)}
                                </span>
                                {friend.status !== 'pending' && <PulseMeter count={pulseCount} />}
                                {isSelectiveGhost &&
                                  friend.status !== 'pending' &&
                                  (() => {
                                    const visibleToPeer = isVisibleToPeer(profile, friend.id);
                                    return (
                                      <button
                                        type="button"
                                        onClick={() => handleToggleGhostVisibility(friend)}
                                        aria-pressed={visibleToPeer}
                                        aria-label={
                                          visibleToPeer
                                            ? `Ocultar presença para ${friend.username}`
                                            : `Permitir que ${friend.username} veja você online`
                                        }
                                        title={
                                          visibleToPeer
                                            ? 'Fantasma Seletivo: visível para este amigo (clique para ocultar)'
                                            : 'Fantasma Seletivo: oculto para este amigo (clique para liberar)'
                                        }
                                        className={cn(
                                          'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold transition',
                                          visibleToPeer
                                            ? 'border-velt-accent/40 bg-velt-accent/12 text-velt-accent hover:bg-velt-accent/20'
                                            : 'border-[#25384c] bg-[#0a131d] text-[#758ca3] hover:border-velt-accent/35 hover:text-velt-text-primary',
                                        )}
                                      >
                                        {visibleToPeer ? (
                                          <Eye className="h-3 w-3" aria-hidden="true" />
                                        ) : (
                                          <EyeOff className="h-3 w-3" aria-hidden="true" />
                                        )}
                                        <span>{visibleToPeer ? 'Visível' : 'Oculto'}</span>
                                      </button>
                                    );
                                  })()}
                              </div>
                              <div className="mt-0.5 truncate text-xs text-velt-text-secondary">
                                {friend.formattedStatus}
                              </div>
                            </div>
                          </div>

                          {/* Ações rápidas (em largura total no mobile e à direita no desktop) */}
                          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-[#142230] pt-2 sm:border-t-0 sm:pt-0">
                            {friend.status === 'pending' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleAcceptPending(friend.id)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-velt-accent px-2.5 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110"
                                >
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Aceitar</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemovePending(friend.id)}
                                  aria-label={`Recusar ${friend.username}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#203247] bg-[#111c29] text-velt-text-secondary hover:text-velt-error"
                                >
                                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1 transition-opacity sm:opacity-85 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                                <button
                                  type="button"
                                  onClick={() => handleCallFriend(friend)}
                                  disabled={!primaryVoiceChannel}
                                  title={
                                    primaryVoiceChannel
                                      ? `Chamar em ${primaryVoiceChannel.name}`
                                      : 'Crie um servidor com sala de voz para chamar'
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg bg-velt-accent/14 px-2 py-1.5 text-[11px] font-semibold text-velt-accent transition hover:bg-velt-accent/25 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  <Phone className="h-3 w-3" aria-hidden="true" />
                                  <span>Chamar</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleOpenDm(friend)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#203247] bg-[#111c29] px-2 py-1.5 text-[11px] font-medium text-velt-text-primary transition hover:border-velt-accent/40 hover:bg-white/5"
                                >
                                  <MessageSquare className="h-3 w-3 text-velt-accent" aria-hidden="true" />
                                  <span>DM</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleInviteFriendToServer(friend)}
                                  title={
                                    canInvite
                                      ? 'Convidar para o servidor ativo'
                                      : 'Registrar convite para servidor'
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#203247] bg-[#111c29] px-2 py-1.5 text-[11px] font-medium text-velt-text-primary transition hover:border-velt-accent/40 hover:bg-white/5"
                                >
                                  <UserPlus className="h-3 w-3 text-velt-accent" aria-hidden="true" />
                                  <span className="hidden xl:inline">Convidar p/ server</span>
                                  <span className="xl:hidden">Convidar</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleOpenHistory(friend)}
                                  aria-label={`Histórico de ${friend.username}`}
                                  title="Histórico e pulso"
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#203247] bg-[#111c29] text-velt-text-secondary transition hover:border-velt-accent/40 hover:text-velt-accent"
                                >
                                  <History className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Direita (2 cols): Painel de DM | Feed de Atividade | Serendipidade */}
      <aside
        aria-label="Mensagem direta, Feed de atividade e Serendipidade"
        className="flex min-h-[340px] flex-1 flex-col justify-between bg-[#090f17] p-4 lg:col-span-2 lg:min-h-0"
      >
        {/* Seletor DM | Atividade | Serendipidade */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-velt-border pb-3">
          <div className="inline-flex flex-wrap items-center rounded-xl border border-[#1a2b3d] bg-[#0b131e] p-0.5" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'dm'}
              onClick={() => setRightTab('dm')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                rightTab === 'dm'
                  ? 'bg-velt-accent/15 font-semibold text-velt-accent'
                  : 'text-velt-text-secondary hover:text-velt-text-primary',
              )}
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>DM</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'activity'}
              onClick={() => setRightTab('activity')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                rightTab === 'activity'
                  ? 'bg-velt-accent/15 font-semibold text-velt-accent'
                  : 'text-velt-text-secondary hover:text-velt-text-primary',
              )}
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Atividade</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'serendipity'}
              onClick={() => setRightTab('serendipity')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                rightTab === 'serendipity'
                  ? 'bg-velt-accent/15 font-semibold text-velt-accent'
                  : 'text-velt-text-secondary hover:text-velt-text-primary',
              )}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Serendipidade</span>
              {serendipity.matches.length > 0 && (
                <span className="rounded-full bg-[#132538] px-1.5 py-0.2 font-mono text-[10px] font-semibold text-velt-accent">
                  {serendipity.matches.length}
                </span>
              )}
            </button>
          </div>

          {callChannelId && (
            <span className="rounded-full bg-velt-live/15 px-2 py-0.5 text-[10px] font-bold uppercase text-velt-live">
              Call ativa
            </span>
          )}
        </div>

        {rightTab === 'serendipity' ? (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto velt-scroll">
            {/* Evento "Café Aleatório" */}
            <section
              aria-label="Evento Café Aleatório"
              className="space-y-3 rounded-2xl border border-velt-accent/30 bg-[#0b1623] p-3.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-velt-accent/15 text-velt-accent">
                    <Coffee className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-xs font-bold text-velt-text-primary">
                      {serendipity.randomCoffee.title}
                    </h3>
                    <p className="font-mono text-[10px] text-velt-accent">
                      {serendipity.randomCoffee.scheduledLabel}
                    </p>
                  </div>
                </div>
                <span className="rounded-full border border-velt-accent/25 bg-velt-accent/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-velt-accent">
                  Semanal • {peopleCount(serendipity.randomCoffee.participants.length)}
                </span>
              </div>

              <p className="text-xs leading-relaxed text-velt-text-secondary">
                {serendipity.randomCoffee.topic}
              </p>

              <div className="flex flex-wrap gap-1.5">
                {serendipity.randomCoffee.participants.map((p) => (
                  <span
                    key={p.id}
                    className="inline-flex items-center gap-1 rounded-full border border-[#1d3145] bg-[#09111a] px-2.5 py-0.5 text-[11px] text-velt-text-primary"
                  >
                    <span className="font-semibold">{p.name}</span>
                    <span className="font-mono text-[10px] text-velt-accent">{p.tag}</span>
                  </span>
                ))}
              </div>

              <div className="space-y-1.5 rounded-xl border border-[#152536] bg-[#081019] p-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-velt-text-secondary">
                  Quebra-gelos sugeridos
                </div>
                <ul className="space-y-1 text-[11px] text-velt-text-primary" role="list">
                  {serendipity.randomCoffee.icebreakers.map((topic, idx) => (
                    <li key={`${serendipity.randomCoffee.id}-q-${idx}`} className="flex items-start gap-1.5">
                      <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-velt-accent" aria-hidden="true" />
                      <span>{topic}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleJoinRandomCoffee}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-velt-accent px-3 py-2 text-xs font-bold text-[#041016] transition hover:brightness-110"
                >
                  <Coffee className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Entrar no Café Aleatório</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    serendipity.shuffleRandomCoffee();
                    setActionFeedback('Novo Café Aleatório sorteado!');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#22384f] bg-[#0f1b28] px-3 py-2 text-xs font-semibold text-velt-accent transition hover:border-velt-accent/50"
                >
                  <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sortear novo café</span>
                </button>
              </div>
            </section>

            {/* Matches Complementares */}
            <section aria-label="Matches Complementares" className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-velt-text-secondary">
                  Matches Complementares ({serendipity.matches.length})
                </h3>
                {serendipity.dismissedCount > 0 && (
                  <button
                    type="button"
                    onClick={serendipity.restoreDismissedMatches}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1f3145] bg-[#0e1824] px-2 py-0.5 text-[11px] font-medium text-velt-accent hover:border-velt-accent/45"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Restaurar ({serendipity.dismissedCount})</span>
                  </button>
                )}
              </div>

              {serendipity.matches.length === 0 ? (
                <div className="space-y-2 rounded-xl border border-[#162535] bg-[#0c131d] p-4 text-center text-xs text-velt-text-secondary">
                  <p>
                    Nenhum match complementar disponível no momento. Adicione amigos ou tags no seu
                    perfil para descobrir novas combinações.
                  </p>
                  {serendipity.dismissedCount > 0 && (
                    <button
                      type="button"
                      onClick={serendipity.restoreDismissedMatches}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-velt-accent/15 px-3 py-1.5 text-[11px] font-semibold text-velt-accent hover:bg-velt-accent/25"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>Mostrar {serendipity.dismissedCount} match(es) oculto(s)</span>
                    </button>
                  )}
                </div>
              ) : (
                <ul className="space-y-2.5" role="list">
                  {serendipity.matches.map((match) => (
                    <li
                      key={match.id}
                      className="space-y-2.5 rounded-xl border border-[#17283a] bg-[#0b131e] p-3 transition-colors hover:border-velt-accent/40"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md bg-velt-accent/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-velt-accent">
                              {match.userTag} × {match.friendTag}
                            </span>
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-velt-text-primary">
                              <span
                                className={cn(
                                  'h-1.5 w-1.5 rounded-full',
                                  match.status === 'online' ? 'bg-velt-success' : 'bg-[#64748b]',
                                )}
                                aria-hidden="true"
                              />
                              {match.friendName}
                            </span>
                          </div>
                          <div className="text-xs font-bold text-velt-text-primary">
                            {match.suggestedGroupName}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => serendipity.dismissMatch(match.id)}
                          aria-label={`Dispensar match com ${match.friendName}`}
                          title="Dispensar"
                          className="rounded-md p-1 text-velt-text-secondary transition hover:bg-white/5 hover:text-velt-text-primary"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <p className="text-[11px] leading-relaxed text-velt-text-secondary">
                        {match.reason}
                      </p>

                      <div className="rounded-lg border border-[#152536] bg-[#081019] px-2.5 py-2 text-[11px] italic text-[#b6cae0]">
                        &ldquo;{match.icebreaker}&rdquo;
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleCreateSerendipityRoom(match)}
                          className="inline-flex items-center gap-1 rounded-lg border border-velt-accent/35 bg-velt-accent/12 px-2.5 py-1.5 text-[11px] font-semibold text-velt-accent transition hover:bg-velt-accent/22"
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          <span>Criar Grupo / Sala</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleInviteSerendipityCall(match)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#22384f] bg-[#0f1b28] px-2.5 py-1.5 text-[11px] font-medium text-velt-text-primary transition hover:border-velt-accent/45 hover:text-velt-accent"
                        >
                          <Phone className="h-3 w-3 text-velt-accent" aria-hidden="true" />
                          <span>Convidar p/ Call</span>
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : rightTab === 'activity' ? (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto velt-scroll">
            {historyFriendId && (
              <div className="flex items-center justify-between rounded-xl border border-velt-accent/30 bg-velt-accent/10 px-3 py-2 text-xs">
                <span className="text-velt-accent">
                  Histórico de{' '}
                  <strong>{friendLookup.get(historyFriendId)?.username ?? 'Amigo'}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setHistoryFriendId(null)}
                  className="font-semibold text-velt-text-primary hover:underline"
                >
                  Ver todos
                </button>
              </div>
            )}

            {/* Presença ao vivo dos amigos */}
            <div className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-velt-text-secondary">
                Online agora ({onlineSummaries.length})
              </h3>
              {onlineSummaries.length === 0 ? (
                <div className="rounded-xl border border-velt-border bg-[#0c131d] p-3 text-xs text-velt-text-secondary">
                  Nenhuma atividade online detectada no momento.
                </div>
              ) : (
                <ul className="space-y-1.5" role="list">
                  {onlineSummaries.map((fr) => (
                    <li
                      key={`feed-online-${fr.id}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[#162535] bg-[#0c141f] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-velt-text-primary">
                          {fr.username}
                        </div>
                        <div className="truncate text-[11px] text-velt-text-secondary">
                          {fr.formattedStatus}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleOpenDm(fr)}
                        className="shrink-0 rounded-lg bg-velt-accent/12 px-2 py-1 text-[11px] font-semibold text-velt-accent hover:bg-velt-accent/25"
                      >
                        DM
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Pulso recente (7d) */}
            <div className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-velt-text-secondary">
                Pulso recente (7 dias)
              </h3>
              {pulseTimeline.length === 0 ? (
                <div className="rounded-xl border border-velt-border bg-[#0c131d] p-3 text-xs text-velt-text-secondary">
                  Envie uma DM, inicie uma chamada ou convide alguém para registrar pulso em tempo
                  real.
                </div>
              ) : (
                <ul className="space-y-1.5" role="list">
                  {pulseTimeline.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[#162535] bg-[#0c141f] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-velt-text-primary">{item.username}</span>
                        <span className="ml-1.5 text-velt-text-secondary">
                          • {interactionLabel(item.kind)}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-velt-accent">
                        {formatShortTime(item.at)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {socialAuditEvents.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-velt-text-secondary">
                  AgentSocialGraph Log
                </h3>
                {socialAuditEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-lg border border-[#152433] bg-[#0a111a] px-2.5 py-1.5 text-[11px] text-velt-text-secondary"
                  >
                    {ev.summary}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : selectedSummary ? (
          <>
            <div className="flex min-h-0 flex-1 flex-col">
              {/* Cabeçalho da DM */}
              <div className="flex items-center justify-between gap-2 border-b border-velt-border pb-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar
                    name={selectedSummary.username}
                    size={32}
                    src={selectedEntry?.avatarUrl}
                    className="h-9 w-9 border-[#090f17]"
                    decorative
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-velt-text-primary">
                        {selectedSummary.username}
                      </span>
                      <PulseMeter count={selectedSummary.pulseCount} />
                    </div>
                    <div className="truncate text-xs text-[#4ade80]">
                      {selectedSummary.formattedStatus}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleCallFriend(selectedSummary)}
                  disabled={!primaryVoiceChannel}
                  title={LABELS.callFriend}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-velt-accent/14 px-2.5 py-1.5 text-xs font-semibold text-velt-accent transition hover:bg-velt-accent/25 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ligar</span>
                </button>
              </div>

              {/* Mensagens */}
              <div className="flex-1 space-y-2.5 overflow-y-auto py-3 text-xs velt-scroll">
                {selectedMessages.length === 0 ? (
                  <div className="rounded-xl border border-velt-border bg-[#0c131d] p-3 text-velt-text-secondary">
                    Inicie uma conversa direta com{' '}
                    <strong className="text-velt-text-primary">{selectedSummary.username}</strong>{' '}
                    ou clique em <strong className="text-velt-accent">Ligar</strong> para abrir uma
                    chamada.
                  </div>
                ) : (
                  selectedMessages.map((m) => (
                    <div
                      key={m.id}
                      className={cn(
                        'max-w-[85%] rounded-xl p-2.5',
                        m.isSelf
                          ? 'ml-auto border border-velt-accent/25 bg-velt-accent/14'
                          : 'bg-[#111c29]',
                      )}
                    >
                      <div className="mb-0.5 flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            'font-semibold',
                            m.isSelf ? 'text-velt-accent' : 'text-[#60a5fa]',
                          )}
                        >
                          {m.sender}
                        </span>
                        <span className="font-mono text-[10px] text-velt-text-secondary">
                          {m.time}
                        </span>
                      </div>
                      <div className="break-words text-velt-text-primary">{m.text}</div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Composer da DM */}
            <form
              onSubmit={handleSendDm}
              className="flex items-center gap-2 border-t border-velt-border pt-3"
            >
              <input
                ref={dmInputRef}
                type="text"
                value={dmInput}
                onChange={(e) => setDmInput(e.target.value)}
                placeholder={`Mensagem direta para ${selectedSummary.username}...`}
                className="min-w-0 flex-1 rounded-xl border border-[#1e2f42] bg-[#0f1824] px-3 py-2 text-xs text-velt-text-primary outline-none focus:border-velt-accent"
              />
              <button
                type="submit"
                aria-label="Enviar mensagem direta"
                className="inline-flex h-8 w-9 shrink-0 items-center justify-center rounded-xl bg-velt-accent text-[#041016] transition hover:brightness-110"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
            <MessageSquare className="h-6 w-6 text-velt-text-secondary" aria-hidden="true" />
            <p className="text-xs text-velt-text-secondary">
              Selecione um amigo à esquerda para abrir uma conversa direta.
            </p>
          </div>
        )}
      </aside>
    </main>
  );
}
