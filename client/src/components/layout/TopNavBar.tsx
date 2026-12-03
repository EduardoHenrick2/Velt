// client/src/components/layout/TopNavBar.tsx
//
// Barra superior global do Velt (tema Cyber Ciano · #0a1017):
// Menu mobile, marca Velt, badge de visão, busca rápida (Ctrl+K),
// sinal em tempo real, botão de perfil/configurações com status customizado e logout.
import { useEffect, useState } from 'react';
import { Info, LogOut, Menu, Search, UserPlus, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  loadProfilePrefs,
  useProfileEngine,
  veltSwarmBus,
  type UserProfilePrefs,
} from '../../swarm';
import type { AuthUser, ServerSummary } from '../../types/api';
import { Badge, Button, Tooltip } from '../../ui';
import { Avatar } from '../ui/Avatar';
import { VeltLogo } from '../ui/VeltLogo';
import { TOOLTIPS, withShortcut } from '../../copy/tooltips';

export type TopViewMode = 'home' | 'friends' | 'server' | 'channel';

export interface TopNavBarProps {
  viewMode: TopViewMode;
  onGoHome: () => void;
  onGoFriends?: () => void;
  onGoServer: () => void;
  servers: ServerSummary[];
  selectedServer: ServerSummary | null;
  callServerId: string | null;
  onSelectServer: (serverId: string) => void;
  onCreateServer: () => void;
  user: AuthUser;
  presenceConnected: boolean;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
  mobileSidebarOpen?: boolean;
  onToggleMobileSidebar?: () => void;
  onAddFriend?: () => void;
}

/** Indicador discreto (ⓘ) do status técnico da conexão em tempo real. */
function ConnectionInfoTrigger({ connected }: { connected: boolean }) {
  const label = connected ? TOOLTIPS.presenceConnected : TOOLTIPS.presenceReconnecting;
  return (
    <Tooltip content={label} side="bottom">
      <Button
        variant="ghost"
        size="sm"
        aria-label={label}
        className={cn(
          'hidden h-8 w-8 min-h-[32px] min-w-[32px] p-0 sm:inline-flex',
          connected ? 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]' : 'text-[var(--ds-warning)]',
        )}
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
    </Tooltip>
  );
}

export function TopNavBar({
  viewMode,
  onGoHome,
  selectedServer,
  user,
  presenceConnected,
  onOpenSearch,
  onOpenSettings,
  onLogout,
  mobileSidebarOpen = false,
  onToggleMobileSidebar,
  onAddFriend,
}: TopNavBarProps) {
  const { profile: initialProfile } = useProfileEngine();
  const [liveProfile, setLiveProfile] = useState<UserProfilePrefs>(initialProfile);

  useEffect(() => {
    setLiveProfile(initialProfile);
  }, [initialProfile]);

  useEffect(() => {
    return veltSwarmBus.subscribe('profile.settings.saved', () => {
      setLiveProfile(loadProfilePrefs());
    });
  }, []);

  const customStatus = liveProfile.customStatus.trim();
  const primaryTag = liveProfile.tags[0] ?? null;
  const profileTooltip = [
    user.username,
    primaryTag ? `[${primaryTag}]` : null,
    customStatus || (presenceConnected ? TOOLTIPS.presenceConnected : TOOLTIPS.presenceReconnecting),
    TOOLTIPS.accountSettings,
  ]
    .filter(Boolean)
    .join(' • ');

  return (
    <header className="ds-safe-header relative z-30 flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--ds-border)] bg-velt-bg-topbar sm:gap-3 sm:px-4">
      {/* Esquerda: menu mobile + marca Velt + contexto */}
      <div className="flex min-w-0 items-center gap-2.5">
        {onToggleMobileSidebar && (
          <Tooltip content={mobileSidebarOpen ? TOOLTIPS.mobileMenuClose : TOOLTIPS.mobileMenuOpen} side="bottom">
            <Button
              variant="secondary"
              size="sm"
              onClick={onToggleMobileSidebar}
              aria-label={mobileSidebarOpen ? TOOLTIPS.mobileMenuClose : TOOLTIPS.mobileMenuOpen}
              aria-expanded={mobileSidebarOpen}
              className="h-9 w-9 min-h-[36px] min-w-[36px] p-0 md:hidden"
            >
              {mobileSidebarOpen ? (
                <X className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Menu className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </Tooltip>
        )}

        <Tooltip content={TOOLTIPS.home} side="bottom">
          <button
            type="button"
            onClick={onGoHome}
            aria-label={TOOLTIPS.home}
            className="flex shrink-0 items-center gap-2 rounded-[var(--ds-radius-md)] px-1 py-1 text-sm font-semibold tracking-tight text-[var(--ds-text)] transition-opacity hover:opacity-90"
          >
            <VeltLogo variant="glyph" size={22} decorative />
            <span className="font-display text-base font-bold tracking-tight">Velt</span>
          </button>
        </Tooltip>

        {viewMode === 'friends' && (
          <Badge variant="primary" className="hidden sm:inline-flex">
            Amigos &amp; DMs
          </Badge>
        )}
        {viewMode === 'home' && (
          <Badge variant="neutral" className="hidden sm:inline-flex">
            Início
          </Badge>
        )}
        {(viewMode === 'server' || viewMode === 'channel') && selectedServer && (
          <Badge variant="neutral" className="hidden max-w-[160px] truncate sm:inline-flex md:hidden">
            {selectedServer.name}
          </Badge>
        )}
      </div>

      {/* Centro: Busca global (Ctrl+K) */}
      <div className="flex min-w-0 flex-1 justify-center px-1">
        <Tooltip content={withShortcut(TOOLTIPS.search, 'Ctrl+K')} side="bottom">
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label={withShortcut(TOOLTIPS.search, 'Ctrl+K')}
            aria-keyshortcuts="Control+K"
            className="flex h-9 w-full min-w-0 max-w-md items-center gap-2 rounded-[var(--ds-radius-md)] border border-[var(--ds-border)] bg-[var(--ds-bg)] px-3 text-xs text-[var(--ds-text-muted)] transition-colors hover:border-[var(--ds-primary)] hover:text-[var(--ds-text)]"
          >
            <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Buscar servidores, salas, amigos...</span>
            <kbd className="ml-auto hidden rounded-[var(--ds-radius-sm)] border border-[var(--ds-border)] bg-[var(--ds-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ds-text-muted)] sm:inline">
              Ctrl+K
            </kbd>
          </button>
        </Tooltip>
      </div>

      {/* Direita: Ação contextual + sinal + avatar (perfil/configurações) + sair */}
      <div className="flex shrink-0 items-center gap-2">
        {viewMode === 'friends' && onAddFriend && (
          <Button variant="primary" size="sm" onClick={onAddFriend} className="hidden sm:inline-flex">
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Adicionar Amigo
          </Button>
        )}

        <ConnectionInfoTrigger connected={presenceConnected} />

        <div className="group relative flex items-center">
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={TOOLTIPS.accountSettings}
            title={profileTooltip}
            className="relative flex items-center gap-2 rounded-full border border-transparent p-0.5 transition-all hover:border-velt-accent/40 hover:bg-white/[0.04]"
          >
            <span className="relative block">
              <Avatar
                name={user.username}
                size={28}
                src={user.avatarUrl}
                className="border-velt-bg-topbar"
                decorative
              />
              <span
                className={cn(
                  'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-velt-bg-topbar',
                  presenceConnected ? 'bg-velt-success' : 'bg-velt-warning',
                )}
                aria-hidden="true"
              />
            </span>
          </button>

          {/* Tooltip contextual com status customizado e tag ativa */}
          <div
            role="tooltip"
            className="pointer-events-none absolute right-0 top-full z-40 mt-2 hidden w-56 rounded-xl border border-[#1a2d3f] bg-[#0a1017]/95 p-2.5 text-left opacity-0 shadow-xl backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 sm:block"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-semibold text-velt-text-primary">
                {user.username}
              </span>
              {primaryTag && (
                <span className="shrink-0 rounded bg-velt-accent/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-velt-accent">
                  {primaryTag}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[11px] text-[#9db2c7]">
              {customStatus || (presenceConnected ? TOOLTIPS.presenceConnected : TOOLTIPS.presenceReconnecting)}
            </p>
            <p className="mt-1 font-mono text-[10px] text-velt-accent">
              Clique para abrir perfil e configurações
            </p>
          </div>
        </div>

        <Tooltip content={TOOLTIPS.logout} side="bottom">
          <Button
            variant="ghost"
            size="sm"
            onClick={onLogout}
            aria-label={TOOLTIPS.logout}
            className="h-9 w-9 min-h-[36px] min-w-[36px] p-0 text-[var(--ds-text-muted)] hover:bg-[var(--ds-danger-soft)] hover:text-[var(--ds-danger-hover)]"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </Button>
        </Tooltip>
      </div>
    </header>
  );
}
