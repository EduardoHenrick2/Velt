// client/src/components/layout/ServerSidebar.tsx
//
// Sidebar Inteligente Unificada do Velt:
// - Navegação enxuta no topo: Início e Amigos (com badge online em tempo real)
// - Seção "Seus Servidores" com Smart Server Tiles (useServerHubAgent):
//   • Health Indicator (verde/amarelo/vermelho + score no tooltip)
//   • Smart Pin para fixar favoritos no topo
//   • Drag & Drop + atalhos/botões acessíveis de reordenação
//   • Hover Preview desktop com saúde, canais ativos e entrada rápida
// - Rodapé com Perfil Expandível (useProfileEngine) que abre o Drawer direito
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, FocusEvent, KeyboardEvent, MouseEvent } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BellOff,
  Check,
  ChevronRight,
  ChevronUp,
  GripVertical,
  Hash,
  Home,
  LoaderCircle,
  Pin,
  Plus,
  Ticket,
  Users,
  Volume2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { avatarColorIndex } from '../../lib/avatar';
import { cn } from '../../lib/utils';
import { LABELS, onlineInServerCount } from '../../copy/labels';
import { presenceModeTooltip, TOOLTIPS } from '../../copy/tooltips';
import { Tooltip } from '../ui/Tooltip';
import { veltAvatarBackgrounds } from '../../styles/tokens';
import {
  PRESENCE_MODES,
  getPresenceStatusMeta,
  loadProfilePrefs,
  useProfileEngine,
  useServerHubAgent,
  veltSwarmBus,
  type PresenceMode,
  type ServerHealthStatus,
  type UserProfilePrefs,
} from '../../swarm';
import type { AuthUser, Channel, ServerRole, ServerSummary } from '../../types/api';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { canDeleteServer, canRenameServer } from '../../lib/serverActions';
import { useUpdateServer } from '../../hooks/useVeltServers';
import { ServerActionsMenu } from '../server/ServerActionsMenu';
import { ReplayTourButton } from '../onboarding/OnboardingTour';
import type { TopViewMode } from './TopNavBar';

export interface ServerSidebarProps {
  viewMode: TopViewMode;
  servers: ServerSummary[];
  selectedServerId: string | null;
  /** Servidor com chamada de voz em andamento (ganha um indicador). */
  callServerId?: string | null;
  isLoading: boolean;
  onlineFriendsCount: number;
  user: AuthUser;
  presenceConnected: boolean;
  onGoHome: () => void;
  onGoFriends: () => void;
  onGoServers?: () => void;
  onSelect: (serverId: string) => void;
  onCreate: () => void;
  onOpenSettings: () => void;
  /** Exclui um servidor (só dono). Ausente = sem menu de contexto. */
  onDeleteServer?: (serverId: string) => Promise<void>;
  /** Depois de excluir: encerrar a chamada do servidor e sair da tela dele. */
  onServerDeleted?: (serverId: string) => void;
  /** Canais do servidor atualmente selecionado para prévia contextual no tile/hover. */
  selectedServerChannels?: Channel[];
  /** Quantidade de membros online no servidor selecionado. */
  serverOnlineCount?: number;
  /** Estado do drawer no mobile. */
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

/** Sigla de até duas letras do nome do servidor. */
export function serverInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = [...words[0]];
  const letters = words.length > 1 ? `${first[0]}${[...words[1]][0]}` : first.slice(0, 2).join('');
  return letters.toUpperCase();
}

function shortTag(id: string): string {
  const digits = id.replace(/[^0-9a-f]/gi, '').slice(-4).toUpperCase();
  return `#${digits || '0000'}`;
}

function roleLabel(role: ServerRole): string {
  switch (role) {
    case 'owner':
      return 'Dono';
    case 'admin':
      return 'Admin';
    default:
      return 'Membro';
  }
}

function healthDotClass(health: ServerHealthStatus): string {
  switch (health) {
    case 'healthy':
      return 'bg-velt-success';
    case 'degraded':
      return 'bg-velt-warning';
    case 'offline':
      return 'bg-velt-error';
  }
}

function healthBadgeClass(health: ServerHealthStatus): string {
  switch (health) {
    case 'healthy':
      return 'border-velt-success/35 bg-velt-success/10 text-velt-success';
    case 'degraded':
      return 'border-velt-warning/35 bg-velt-warning/10 text-velt-warning';
    case 'offline':
      return 'border-velt-error/35 bg-velt-error/10 text-velt-error';
  }
}

function healthStatusText(health: ServerHealthStatus): string {
  switch (health) {
    case 'healthy':
      return 'Saudável';
    case 'degraded':
      return 'Instável';
    case 'offline':
      return 'Offline';
  }
}

function presenceDotClass(mode: PresenceMode, presenceConnected: boolean): string {
  switch (mode) {
    case 'focused':
      return 'bg-amber-400';
    case 'ghost_selective':
      return 'bg-purple-400';
    case 'invisible':
      return 'bg-[#64748b]';
    case 'online':
    default:
      return presenceConnected ? 'bg-velt-success' : 'bg-velt-warning';
  }
}

function presenceChipClass(mode: PresenceMode): string {
  switch (mode) {
    case 'focused':
      return 'border-amber-400/35 bg-amber-400/10 text-amber-300';
    case 'ghost_selective':
      return 'border-purple-400/35 bg-purple-500/10 text-purple-300';
    case 'invisible':
      return 'border-[#33475b] bg-[#111c29] text-velt-text-secondary';
    case 'online':
    default:
      return 'border-velt-success/30 bg-velt-success/10 text-velt-success';
  }
}

interface HoverPreviewState {
  serverId: string;
  top: number;
  left: number;
}

export function ServerSidebar({
  viewMode,
  servers,
  selectedServerId,
  callServerId = null,
  isLoading,
  onlineFriendsCount,
  user,
  presenceConnected,
  onGoHome,
  onGoFriends,
  onSelect,
  onCreate,
  onOpenSettings,
  onDeleteServer,
  onServerDeleted,
  selectedServerChannels,
  serverOnlineCount,
  mobileOpen = false,
  onCloseMobile,
}: ServerSidebarProps) {
  const {
    orderedServers,
    isPinned,
    togglePinServer,
    reorderServers,
    health,
    healthScore,
    healthLabel,
  } = useServerHubAgent(servers, callServerId, presenceConnected);

  // Renomear pelo menu de contexto (T25): a mutation já atualiza o cache da lista de servidores.
  const updateServer = useUpdateServer();

  // Menu de contexto (clique direito ou tecla de menu) no servidor: "Renomear" e "Excluir servidor" para o dono.
  // O servidor fica guardado depois de o menu fechar: a confirmação de exclusão vive dentro dele.
  const [menuServer, setMenuServer] = useState<ServerSummary | null>(null);
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const openServerMenu = (event: MouseEvent<HTMLElement>, server: ServerSummary): void => {
    if (!onDeleteServer || !(canDeleteServer(server) || canRenameServer(server))) return;
    event.preventDefault();
    // Pela tecla de menu (Shift+F10) não há posição do mouse: usa a do próprio item.
    const rect = event.currentTarget.getBoundingClientRect();
    const fromKeyboard = event.clientX === 0 && event.clientY === 0;
    setMenuServer(server);
    setMenuPosition(fromKeyboard ? { x: rect.left + 16, y: rect.bottom } : { x: event.clientX, y: event.clientY });
  };

  const { profile: initialProfile, setPresenceMode } = useProfileEngine();
  const [liveProfile, setLiveProfile] = useState<UserProfilePrefs>(initialProfile);
  const [presenceMenuOpen, setPresenceMenuOpen] = useState(false);

  useEffect(() => {
    setLiveProfile(initialProfile);
  }, [initialProfile]);

  useEffect(() => {
    return veltSwarmBus.subscribe('profile.settings.saved', () => {
      setLiveProfile(loadProfilePrefs());
    });
  }, []);

  useEffect(() => {
    if (!presenceMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest?.('[data-presence-switcher="true"]')) return;
      setPresenceMenuOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setPresenceMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [presenceMenuOpen]);

  const presenceMeta = getPresenceStatusMeta(liveProfile.presenceMode);
  const isFocusedMode = liveProfile.presenceMode === 'focused';

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [hoveredPreview, setHoveredPreview] = useState<HoverPreviewState | null>(null);
  const closePreviewTimerRef = useRef<number | null>(null);
  const previewCardRef = useRef<HTMLDivElement>(null);

  const cancelClosePreview = useCallback(() => {
    if (closePreviewTimerRef.current !== null) {
      window.clearTimeout(closePreviewTimerRef.current);
      closePreviewTimerRef.current = null;
    }
  }, []);

  const scheduleClosePreview = useCallback(() => {
    cancelClosePreview();
    closePreviewTimerRef.current = window.setTimeout(() => {
      setHoveredPreview(null);
    }, 150);
  }, [cancelClosePreview]);

  useEffect(() => {
    return () => cancelClosePreview();
  }, [cancelClosePreview]);

  const openPreviewForElement = useCallback(
    (serverId: string, element: HTMLElement | null) => {
      if (!element || draggingId !== null || typeof window === 'undefined') return;
      if (window.innerWidth < 768) return;
      cancelClosePreview();
      const rect = element.getBoundingClientRect();
      const clampedTop = Math.max(58, Math.min(rect.top, window.innerHeight - 252));
      const left = Math.min(rect.right + 10, Math.max(16, window.innerWidth - 296));
      setHoveredPreview({ serverId, top: clampedTop, left });
    },
    [cancelClosePreview, draggingId],
  );

  const closeAnd = (fn: () => void) => () => {
    setHoveredPreview(null);
    fn();
    onCloseMobile?.();
  };

  const navItemClass = (active: boolean) =>
    cn(
      'flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors',
      active
        ? 'border border-velt-accent/30 bg-velt-accent/12 text-velt-accent'
        : 'border border-transparent text-velt-text-secondary hover:bg-white/5 hover:text-velt-text-primary',
    );

  const previewServer = useMemo(
    () => (hoveredPreview ? orderedServers.find((s) => s.id === hoveredPreview.serverId) ?? null : null),
    [hoveredPreview, orderedServers],
  );

  const previewChannels = useMemo(() => {
    if (!previewServer) return [];
    if (previewServer.id === selectedServerId && selectedServerChannels && selectedServerChannels.length > 0) {
      return selectedServerChannels;
    }
    return previewServer.channels ?? [];
  }, [previewServer, selectedServerId, selectedServerChannels]);

  const previewVoiceChannels = useMemo(
    () => previewChannels.filter((c) => c.type === 'voice'),
    [previewChannels],
  );
  const previewTextChannels = useMemo(
    () => previewChannels.filter((c) => c.type === 'text'),
    [previewChannels],
  );

  const activePrimaryTag = liveProfile.tags[0] ?? null;
  const customStatusText = liveProfile.customStatus.trim();

  const buildTileSubtitle = (server: ServerSummary, pinned: boolean, live: boolean): string => {
    const isCurrentSelected = server.id === selectedServerId;
    const channelsForTile =
      isCurrentSelected && selectedServerChannels && selectedServerChannels.length > 0
        ? selectedServerChannels
        : server.channels ?? [];
    const firstVoice = channelsForTile.find((c) => c.type === 'voice');
    const firstText = channelsForTile.find((c) => c.type === 'text');

    if (live) {
      return firstVoice ? `Em chamada • ${firstVoice.name}` : 'Em chamada';
    }
    if (isCurrentSelected && typeof serverOnlineCount === 'number' && serverOnlineCount > 0) {
      const onlineLabel = onlineInServerCount(serverOnlineCount);
      return firstText ? `${onlineLabel} • #${firstText.name}` : onlineLabel;
    }
    if (firstText) {
      return `#${firstText.name} • ${roleLabel(server.role)}`;
    }
    if (channelsForTile.length > 0) {
      return `${channelsForTile.length} canais • ${roleLabel(server.role)}`;
    }
    return pinned ? `${roleLabel(server.role)} • Fixado` : roleLabel(server.role);
  };

  const handleDragStart = (event: DragEvent<HTMLLIElement>, serverId: string) => {
    setDraggingId(serverId);
    setHoveredPreview(null);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', serverId);
  };

  const handleDragOver = (event: DragEvent<HTMLLIElement>, targetId: string) => {
    if (!draggingId || draggingId === targetId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverId !== targetId) {
      setDragOverId(targetId);
    }
  };

  const handleDrop = (event: DragEvent<HTMLLIElement>, targetId: string) => {
    event.preventDefault();
    const sourceId = draggingId || event.dataTransfer.getData('text/plain');
    if (sourceId && sourceId !== targetId) {
      reorderServers(sourceId, targetId);
    }
    setDraggingId(null);
    setDragOverId(null);
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    setDragOverId(null);
  };

  const handleTileKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number, serverId: string) => {
    if (event.key === 'Escape') {
      setHoveredPreview(null);
      return;
    }
    if (!event.altKey) return;
    const currentPinned = isPinned(serverId);
    if (event.key === 'ArrowUp' && index > 0) {
      const target = orderedServers[index - 1];
      if (isPinned(target.id) === currentPinned) {
        event.preventDefault();
        reorderServers(serverId, target.id);
      }
    } else if (event.key === 'ArrowDown' && index < orderedServers.length - 1) {
      const target = orderedServers[index + 1];
      if (isPinned(target.id) === currentPinned) {
        event.preventDefault();
        reorderServers(serverId, target.id);
      }
    }
  };

  const handleTileBlur = (event: FocusEvent<HTMLLIElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && (event.currentTarget.contains(nextTarget) || previewCardRef.current?.contains(nextTarget))) {
      return;
    }
    scheduleClosePreview();
  };

  const sidebarContent = (
    <aside
      aria-label="Navegação principal"
      className="flex h-full w-64 shrink-0 flex-col justify-between border-r border-velt-border bg-velt-bg-sidebar p-3"
    >
      <div
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto velt-scroll"
        onScroll={() => {
          if (hoveredPreview) setHoveredPreview(null);
        }}
      >
        {/* Menu Principal: apenas Início e Amigos */}
        <nav aria-label="Menu principal" className="space-y-1">
          <div className="flex items-center justify-between gap-2 px-2 pb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5c7288]">
              Navegação
            </span>
            {isFocusedMode && (
              <span
                title="Modo Focado ativo: notificações não críticas suavizadas"
                className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300"
              >
                <BellOff className="h-2.5 w-2.5" aria-hidden="true" />
                <span>Focado</span>
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={closeAnd(onGoHome)}
            aria-current={viewMode === 'home' ? 'page' : undefined}
            className={navItemClass(viewMode === 'home')}
          >
            <span className="flex items-center gap-2.5">
              <Home className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Início</span>
            </span>
          </button>

          <button
            type="button"
            onClick={closeAnd(onGoFriends)}
            aria-current={viewMode === 'friends' ? 'page' : undefined}
            className={navItemClass(viewMode === 'friends')}
          >
            <span className="flex items-center gap-2.5">
              <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Amigos</span>
            </span>
            {onlineFriendsCount > 0 && (
              <span
                title={
                  isFocusedMode
                    ? 'Notificações suavizadas no Modo Focado'
                    : `${onlineFriendsCount} amigos online`
                }
                className={cn(
                  'rounded-full px-1.5 py-0.5 font-mono text-[11px] font-semibold transition-opacity',
                  isFocusedMode
                    ? 'bg-[#0e1722] text-[#5c7288] opacity-55'
                    : 'bg-[#142230] text-velt-accent',
                )}
                aria-label={`${onlineFriendsCount} amigos online`}
              >
                {onlineFriendsCount}
              </span>
            )}
          </button>
        </nav>

        {/* Seus Servidores — Smart Server Tiles */}
        <div className="border-t border-velt-border pt-3">
          <div className="mb-2 flex items-center justify-between px-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5c7288]">
                Seus Servidores
              </span>
              <span
                role="img"
                aria-label={`Saúde do hub: ${healthScore}% (${healthLabel})`}
                title={`Saúde do Hub: ${healthScore}/100 • ${healthLabel}`}
                className={cn('inline-block h-2 w-2 rounded-full', healthDotClass(health))}
              />
            </div>

            <div className="flex items-center gap-1">
              <Link
                to="/entrar"
                onClick={onCloseMobile}
                title="Entrar com convite"
                aria-label="Entrar com convite"
                className="flex h-6 w-6 items-center justify-center rounded-md text-[#8ba1b8] transition-colors hover:bg-white/10 hover:text-velt-accent"
              >
                <Ticket className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={closeAnd(onCreate)}
                data-tour="create-server"
                title="Criar servidor"
                aria-label="Criar servidor"
                className="flex h-6 w-6 items-center justify-center rounded-md text-[#8ba1b8] transition-colors hover:bg-white/10 hover:text-velt-accent"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {isLoading ? (
            <div className="flex items-center gap-2 px-2.5 py-2 text-xs text-velt-text-secondary">
              <LoaderCircle className="h-3.5 w-3.5 animate-spin text-velt-accent" aria-hidden="true" />
              <span>Carregando...</span>
            </div>
          ) : orderedServers.length === 0 ? (
            <button
              type="button"
              onClick={closeAnd(onCreate)}
              data-tour="create-server"
              className="flex w-full items-center gap-2 rounded-xl border border-dashed border-velt-border px-2.5 py-2.5 text-left text-xs text-velt-text-secondary transition-colors hover:border-velt-accent/50 hover:text-velt-accent"
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{LABELS.createFirstServerButton}</span>
            </button>
          ) : (
            <ul className="space-y-1.5" role="list" aria-label="Lista interativa de servidores">
              {orderedServers.map((server, index) => {
                const selected =
                  server.id === selectedServerId && (viewMode === 'server' || viewMode === 'channel');
                const live = server.id === callServerId;
                const pinned = isPinned(server.id);
                const badgeBg =
                  veltAvatarBackgrounds[avatarColorIndex(server.name, veltAvatarBackgrounds.length)];
                const subtitle = buildTileSubtitle(server, pinned, live);

                const tileHealth: ServerHealthStatus = live && !presenceConnected ? 'degraded' : health;
                const tileHealthScore = live && !presenceConnected ? 55 : healthScore;
                const tileHealthTooltip = `Saúde: ${tileHealthScore}/100 • ${
                  live && !presenceConnected ? `Em chamada (${TOOLTIPS.presenceReconnecting.toLowerCase()})` : healthLabel
                }`;

                const canMoveUp =
                  index > 0 && isPinned(orderedServers[index - 1].id) === pinned;
                const canMoveDown =
                  index < orderedServers.length - 1 && isPinned(orderedServers[index + 1].id) === pinned;

                return (
                  <li
                    key={server.id}
                    draggable={orderedServers.length > 1}
                    onDragStart={(e) => handleDragStart(e, server.id)}
                    onDragOver={(e) => handleDragOver(e, server.id)}
                    onDragLeave={() => {
                      if (dragOverId === server.id) setDragOverId(null);
                    }}
                    onDrop={(e) => handleDrop(e, server.id)}
                    onDragEnd={handleDragEnd}
                    onMouseEnter={(e) => openPreviewForElement(server.id, e.currentTarget)}
                    onMouseLeave={scheduleClosePreview}
                    onFocus={(e) => openPreviewForElement(server.id, e.currentTarget)}
                    onBlur={handleTileBlur}
                    className={cn(
                      'group relative flex items-center gap-1 rounded-xl border p-1.5 transition-all',
                      draggingId === server.id && 'opacity-50',
                      dragOverId === server.id
                        ? 'border-velt-accent bg-velt-accent/12'
                        : selected
                          ? 'border-velt-accent/40 bg-[#101c28] shadow-[inset_0_0_0_1px_rgba(6,214,240,0.1)]'
                          : 'border-transparent bg-transparent hover:border-[#1a2d3f] hover:bg-white/[0.04]',
                    )}
                  >
                    {orderedServers.length > 1 && (
                      <span
                        className="hidden cursor-grab text-[#4c6278] opacity-0 transition-opacity group-hover:opacity-100 sm:inline-flex"
                        aria-hidden="true"
                        title="Arraste para reordenar"
                      >
                        <GripVertical className="h-3.5 w-3.5" />
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={closeAnd(() => onSelect(server.id))}
                      onContextMenu={(e) => openServerMenu(e, server)}
                      onKeyDown={(e) => handleTileKeyDown(e, index, server.id)}
                      aria-current={selected ? 'page' : undefined}
                      className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1 py-0.5 text-left focus:outline-none"
                    >
                      <div className="relative shrink-0">
                        {server.iconUrl ? (
                          <img
                            src={server.iconUrl}
                            alt=""
                            className="h-8 w-8 rounded-lg object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <span
                            className={cn(
                              'flex h-8 w-8 items-center justify-center rounded-lg font-mono text-xs font-bold',
                              selected
                                ? 'bg-gradient-to-br from-[#06d6f0] to-[#0284c7] text-[#041016]'
                                : 'text-velt-text-primary',
                            )}
                            style={selected ? undefined : { backgroundColor: badgeBg }}
                            aria-hidden="true"
                          >
                            {serverInitials(server.name)}
                          </span>
                        )}

                        {live && (
                          <span
                            className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-velt-bg-sidebar bg-velt-live"
                            role="img"
                            aria-label="Em chamada"
                            title="Chamada em andamento"
                          />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              'truncate text-xs font-semibold',
                              selected ? 'text-velt-text-primary' : 'text-[#c9d9e8] group-hover:text-velt-text-primary',
                            )}
                          >
                            {server.name}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-[#758ca3]">
                          {subtitle}
                        </div>
                      </div>
                    </button>

                    {/* Health dot + Smart Pin + Keyboard Reorder */}
                    <div className="flex shrink-0 items-center gap-0.5">
                      <span
                        role="img"
                        aria-label={`Saúde de ${server.name}: ${tileHealthScore}%`}
                        title={tileHealthTooltip}
                        className={cn(
                          'mr-0.5 h-2 w-2 shrink-0 rounded-full ring-2 ring-velt-bg-sidebar',
                          healthDotClass(tileHealth),
                        )}
                      />

                      {orderedServers.length > 1 && (
                        <div className="hidden items-center group-hover:flex group-focus-within:flex">
                          <button
                            type="button"
                            disabled={!canMoveUp}
                            onClick={() => canMoveUp && reorderServers(server.id, orderedServers[index - 1].id)}
                            aria-label={`Mover ${server.name} para cima`}
                            title="Mover para cima (Alt+↑)"
                            className="flex h-6 w-5 items-center justify-center rounded text-[#758ca3] transition-colors hover:bg-white/10 hover:text-velt-accent disabled:pointer-events-none disabled:opacity-25"
                          >
                            <ArrowUp className="h-3 w-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={!canMoveDown}
                            onClick={() => canMoveDown && reorderServers(server.id, orderedServers[index + 1].id)}
                            aria-label={`Mover ${server.name} para baixo`}
                            title="Mover para baixo (Alt+↓)"
                            className="flex h-6 w-5 items-center justify-center rounded text-[#758ca3] transition-colors hover:bg-white/10 hover:text-velt-accent disabled:pointer-events-none disabled:opacity-25"
                          >
                            <ArrowDown className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => togglePinServer(server.id)}
                        aria-pressed={pinned}
                        aria-label={pinned ? `Desafixar ${server.name}` : `Fixar ${server.name}`}
                        title={pinned ? 'Desafixar do topo' : 'Fixar no topo'}
                        className={cn(
                          'flex h-6 w-6 items-center justify-center rounded-md transition-all',
                          pinned
                            ? 'text-velt-accent opacity-100 hover:bg-velt-accent/15'
                            : 'text-[#758ca3] opacity-0 hover:bg-white/10 hover:text-velt-accent group-hover:opacity-100 group-focus-within:opacity-100',
                        )}
                      >
                        <Pin className={cn('h-3 w-3', pinned && 'fill-current')} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* Presence Mode Switcher + Bottom Profile Card */}
      <div className="mt-3 space-y-1.5">
        {/* Rever o tour de boas-vindas (T26) */}
        <ReplayTourButton className="w-full justify-start" />
        <div data-presence-switcher="true" className="relative">
          <Tooltip content={presenceModeTooltip(presenceMeta.label)}>
          <button
            type="button"
            onClick={() => setPresenceMenuOpen((prev) => !prev)}
            aria-haspopup="listbox"
            aria-expanded={presenceMenuOpen}
            aria-label={presenceModeTooltip(presenceMeta.label)}
            className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#15212e] bg-[#0a111a] px-2.5 py-1.5 text-left text-xs transition-colors hover:border-velt-accent/40 hover:bg-[#0e1724]"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className={cn(
                  'h-2 w-2 shrink-0 rounded-full',
                  presenceDotClass(liveProfile.presenceMode, presenceConnected),
                )}
                aria-hidden="true"
              />
              <span className="truncate font-semibold text-velt-text-primary">
                {presenceMeta.label}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              <span
                className={cn(
                  'rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                  presenceChipClass(liveProfile.presenceMode),
                )}
              >
                {liveProfile.presenceMode === 'ghost_selective'
                  ? `${liveProfile.ghostVisibleFriendIds.length} VIP`
                  : presenceMeta.badge}
              </span>
              <ChevronUp
                className={cn(
                  'h-3.5 w-3.5 text-[#6d849b] transition-transform',
                  presenceMenuOpen && 'rotate-180 text-velt-accent',
                )}
                aria-hidden="true"
              />
            </span>
          </button>
          </Tooltip>

          {presenceMenuOpen && (
            <div
              role="listbox"
              aria-label="Selecionar modo de presença"
              className="absolute bottom-[calc(100%+6px)] left-0 right-0 z-50 space-y-1 rounded-2xl border border-[#1d3145] bg-[#0a121c] p-1.5 shadow-2xl"
            >
              {PRESENCE_MODES.map((mode) => {
                const meta = getPresenceStatusMeta(mode);
                const active = liveProfile.presenceMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      const updated = setPresenceMode(mode);
                      setLiveProfile(updated);
                      setPresenceMenuOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-start justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors',
                      active
                        ? 'border border-velt-accent/35 bg-velt-accent/12 text-velt-text-primary'
                        : 'border border-transparent text-velt-text-secondary hover:bg-white/5 hover:text-velt-text-primary',
                    )}
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <span
                        className={cn(
                          'mt-1 h-2 w-2 shrink-0 rounded-full',
                          presenceDotClass(mode, presenceConnected),
                        )}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-velt-text-primary">
                          <span>{meta.label}</span>
                          <span className="font-mono text-[10px] text-[#758ca3]">
                            · {meta.badge}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[10px] leading-snug text-[#8ba1b8]">
                          {meta.description}
                        </p>
                      </div>
                    </div>
                    {active && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-velt-accent" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom Profile Card -> abre Drawer Direito de Perfil & Configurações */}
        <Tooltip content={TOOLTIPS.profileAndSettings}>
        <button
          type="button"
          onClick={closeAnd(onOpenSettings)}
          aria-label={TOOLTIPS.profileAndSettings}
          className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#15212e] bg-[#0c131d]/90 px-2.5 py-2.5 text-left transition-colors hover:border-velt-accent/40 hover:bg-[#101b29]"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="relative shrink-0">
              <Avatar name={user.username} size={32} src={user.avatarUrl} className="border-velt-bg-sidebar" decorative />
              <span
                className={cn(
                  'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-velt-bg-sidebar',
                  presenceDotClass(liveProfile.presenceMode, presenceConnected),
                )}
                aria-hidden="true"
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-xs font-semibold text-velt-text-primary">{user.username}</span>
                <span className="shrink-0 font-mono text-[10px] text-[#6d849b]">{shortTag(user.id)}</span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-[#8ba1b8]">
                {activePrimaryTag && (
                  <span
                    className={cn(
                      'shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                      isFocusedMode
                        ? 'bg-[#13202e] text-[#8ba1b8]'
                        : 'bg-velt-accent/15 text-velt-accent',
                    )}
                  >
                    {activePrimaryTag}
                  </span>
                )}
                <span className="truncate">
                  {customStatusText ||
                    (liveProfile.presenceMode !== 'online'
                      ? presenceMeta.label
                      : presenceConnected
                        ? TOOLTIPS.presenceConnected
                        : LABELS.status.reconnecting)}
                </span>
              </div>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-[#6d849b]" aria-hidden="true" />
        </button>
        </Tooltip>
      </div>

      {/* Desktop Hover Preview Card (position: fixed para evitar clipping de overflow-y-auto) */}
      {previewServer && hoveredPreview && (
        <div
          ref={previewCardRef}
          role="region"
          aria-label={`Prévia rápida de ${previewServer.name}`}
          onMouseEnter={cancelClosePreview}
          onMouseLeave={scheduleClosePreview}
          onFocusCapture={cancelClosePreview}
          onBlurCapture={(e) => {
            const next = e.relatedTarget as Node | null;
            if (!next || !previewCardRef.current?.contains(next)) {
              scheduleClosePreview();
            }
          }}
          style={{ top: `${hoveredPreview.top}px`, left: `${hoveredPreview.left}px` }}
          className="fixed z-40 hidden w-72 rounded-2xl border border-[#1a2d3f] bg-[#0a1017]/95 p-4 shadow-2xl backdrop-blur-md md:block animate-fade-in"
        >
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              {previewServer.iconUrl ? (
                <img
                  src={previewServer.iconUrl}
                  alt=""
                  className="h-9 w-9 shrink-0 rounded-xl object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-velt-accent/15 font-mono text-xs font-bold text-velt-accent"
                  aria-hidden="true"
                >
                  {serverInitials(previewServer.name)}
                </span>
              )}
              <div className="min-w-0">
                <p className="truncate font-display text-sm font-bold text-velt-text-primary">
                  {previewServer.name}
                </p>
                <p className="text-[11px] text-[#8ba1b8]">
                  {roleLabel(previewServer.role)}
                  {isPinned(previewServer.id) ? ' • Fixado' : ''}
                  {previewServer.id === selectedServerId && typeof serverOnlineCount === 'number'
                    ? ` • ${onlineInServerCount(serverOnlineCount)}`
                    : ''}
                </p>
              </div>
            </div>

            <span
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold',
                healthBadgeClass(previewServer.id === callServerId && !presenceConnected ? 'degraded' : health),
              )}
            >
              <Activity className="h-3 w-3" aria-hidden="true" />
              {previewServer.id === callServerId && !presenceConnected ? 55 : healthScore}%
            </span>
          </div>

          <div className="mt-3 rounded-xl border border-[#15212e] bg-[#0c131d] p-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-velt-text-secondary">
                {healthStatusText(previewServer.id === callServerId && !presenceConnected ? 'degraded' : health)}
              </span>
              <span className="font-mono text-[#758ca3]">AgentServerHub</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#15212e]">
              <div
                className={cn(
                  'h-full rounded-full transition-all',
                  healthDotClass(previewServer.id === callServerId && !presenceConnected ? 'degraded' : health),
                )}
                style={{ width: `${previewServer.id === callServerId && !presenceConnected ? 55 : healthScore}%` }}
              />
            </div>
            <p className="mt-1.5 truncate text-[11px] text-[#8ba1b8]">{healthLabel}</p>
          </div>

          <div className="mt-3 space-y-1.5 text-xs">
            {previewVoiceChannels.length > 0 || previewTextChannels.length > 0 ? (
              <>
                {previewVoiceChannels.slice(0, 2).map((ch) => (
                  <div
                    key={ch.id}
                    className="flex items-center justify-between rounded-lg bg-[#0f1722] px-2.5 py-1.5 text-[11px] text-velt-text-secondary"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <Volume2 className="h-3.5 w-3.5 shrink-0 text-velt-accent" aria-hidden="true" />
                      <span className="truncate">{ch.name}</span>
                    </span>
                    {previewServer.id === callServerId ? (
                      <span className="font-mono text-[10px] font-semibold text-velt-live">AO VIVO</span>
                    ) : (
                      <span className="font-mono text-[10px] text-[#8ba1b8]">Voz</span>
                    )}
                  </div>
                ))}
                {previewTextChannels.slice(0, 2).map((ch) => (
                  <div
                    key={ch.id}
                    className="flex items-center gap-1.5 rounded-lg bg-[#0f1722]/70 px-2.5 py-1 text-[11px] text-[#8ba1b8]"
                  >
                    <Hash className="h-3 w-3 shrink-0 text-[#6d849b]" aria-hidden="true" />
                    <span className="truncate">{ch.name}</span>
                  </div>
                ))}
              </>
            ) : (
              <p className="rounded-lg bg-[#0f1722]/70 px-2.5 py-2 text-[11px] text-[#8ba1b8]">
                {previewServer.id === callServerId
                  ? 'Chamada de voz em andamento neste servidor.'
                  : 'Entre no servidor para carregar salas de voz e canais em tempo real.'}
              </p>
            )}
          </div>

          <div className="mt-3 flex items-center gap-2">
            <Button
              variant="primary"
              size="control-sm"
              shape="cut"
              className="flex-1"
              onClick={() => {
                setHoveredPreview(null);
                onSelect(previewServer.id);
              }}
            >
              Abrir servidor
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            <button
              type="button"
              onClick={() => togglePinServer(previewServer.id)}
              aria-label={isPinned(previewServer.id) ? 'Desafixar servidor' : 'Fixar servidor'}
              title={isPinned(previewServer.id) ? 'Desafixar' : 'Fixar'}
              className={cn(
                'flex h-control-sm w-9 shrink-0 items-center justify-center rounded-lg border transition-colors',
                isPinned(previewServer.id)
                  ? 'border-velt-accent/40 bg-velt-accent/15 text-velt-accent'
                  : 'border-[#1a2d3f] bg-[#0f1722] text-velt-text-secondary hover:border-velt-accent/40 hover:text-velt-accent',
              )}
            >
              <Pin className={cn('h-3.5 w-3.5', isPinned(previewServer.id) && 'fill-current')} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </aside>
  );

  return (
    <>
      {/* Desktop: sidebar fixa */}
      <div className="hidden h-full shrink-0 md:flex">{sidebarContent}</div>

      {/* Mobile: drawer sobreposto */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
        >
          <div className="relative z-10 h-full shadow-2xl">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Fechar menu"
            onClick={onCloseMobile}
            className="flex-1 bg-black/60 backdrop-blur-xs"
          />
        </div>
      )}

      {menuServer && onDeleteServer && (
        <ServerActionsMenu
          server={menuServer}
          onRename={
            canRenameServer(menuServer)
              ? async (name) => {
                  await updateServer.mutateAsync({ serverId: menuServer.id, name });
                }
              : undefined
          }
          onDelete={() => onDeleteServer(menuServer.id)}
          onDeleted={() => onServerDeleted?.(menuServer.id)}
          contextPosition={menuPosition}
          onContextClose={() => setMenuPosition(null)}
        />
      )}
    </>
  );
}
