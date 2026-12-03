// client/src/components/layout/TopNavBar.tsx
//
// Barra superior global do Velt (tema Cyber Ciano · #0a1017):
// Menu mobile, marca Velt, badge de visão, busca rápida (Ctrl+K),
// sinal em tempo real, botão de perfil/configurações com status customizado e logout.
import { useEffect, useState } from 'react';
import { LogOut, Menu, Search, UserPlus, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  loadProfilePrefs,
  useProfileEngine,
  veltSwarmBus,
  type UserProfilePrefs,
} from '../../swarm';
import type { AuthUser, ServerSummary } from '../../types/api';
import { Avatar } from '../ui/Avatar';
import { Tooltip } from '../ui/Tooltip';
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

/** Indicador compacto de sinal da conexão em tempo real (4 barras). */
function SignalBars({ connected }: { connected: boolean }) {
  const heights = [6, 9, 12, 15];
  const activeCount = connected ? 4 : 1;
  const label = connected ? TOOLTIPS.presenceConnected : TOOLTIPS.presenceReconnecting;
  return (
    <Tooltip content={label} side="bottom">
    <span
      className="hidden items-end gap-0.5 sm:inline-flex"
      role="status"
      aria-label={label}
    >
      {heights.map((h, i) => (
        <span
          key={h}
          className={cn(
            'block w-1 rounded-[1px] transition-colors',
            i < activeCount ? (connected ? 'bg-velt-accent' : 'bg-velt-warning') : 'bg-velt-border',
          )}
          style={{ height: `${h}px` }}
          aria-hidden="true"
        />
      ))}
    </span>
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
    TOOLTIPS.profileAndSettings,
  ]
    .filter(Boolean)
    .join(' • ');

  return (
    <header className="relative z-30 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-velt-border bg-velt-bg-topbar px-3 sm:px-4">
      {/* Esquerda: menu mobile + marca Velt + contexto */}
      <div className="flex min-w-0 items-center gap-2.5">
        {onToggleMobileSidebar && (
          <Tooltip content={mobileSidebarOpen ? TOOLTIPS.mobileMenuClose : TOOLTIPS.mobileMenuOpen} side="bottom">
          <button
            type="button"
            onClick={onToggleMobileSidebar}
            aria-label={mobileSidebarOpen ? TOOLTIPS.mobileMenuClose : TOOLTIPS.mobileMenuOpen}
            aria-expanded={mobileSidebarOpen}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-velt-border bg-[#0f1722] text-velt-text-secondary transition-colors hover:border-velt-accent/40 hover:text-velt-text-primary md:hidden"
          >
            {mobileSidebarOpen ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
          </Tooltip>
        )}

        <Tooltip content={TOOLTIPS.home} side="bottom">
        <button
          type="button"
          onClick={onGoHome}
          aria-label={TOOLTIPS.home}
          className="flex shrink-0 items-center gap-2 rounded-lg px-1 py-1 text-sm font-semibold tracking-tight text-velt-text-primary transition-opacity hover:opacity-90"
        >
          <VeltLogo variant="glyph" size={22} decorative />
          <span className="font-display text-base font-bold tracking-tight">Velt</span>
        </button>
        </Tooltip>

        {viewMode === 'friends' && (
          <span className="hidden rounded-md bg-[#132130] px-2 py-0.5 text-xs font-medium text-velt-accent sm:inline-flex">
            Amigos &amp; DMs
          </span>
        )}
        {viewMode === 'home' && (
          <span className="hidden rounded-md bg-[#132130] px-2 py-0.5 text-xs font-medium text-velt-text-secondary sm:inline-flex">
            Início
          </span>
        )}
        {(viewMode === 'server' || viewMode === 'channel') && selectedServer && (
          <span className="hidden max-w-[160px] truncate rounded-md bg-[#132130] px-2 py-0.5 text-xs font-medium text-velt-text-secondary sm:inline-flex md:hidden">
            {selectedServer.name}
          </span>
        )}
      </div>

      {/* Centro: Busca global (Ctrl+K) */}
      <div className="flex flex-1 justify-center px-1">
        <Tooltip content={withShortcut(TOOLTIPS.search, 'Ctrl+K')} side="bottom">
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label={withShortcut(TOOLTIPS.search, 'Ctrl+K')}
          aria-keyshortcuts="Control+K"
          className="flex h-8 w-full max-w-md items-center gap-2 rounded-lg border border-[#1c2b3b] bg-[#0f1722] px-3 text-xs text-[#8ba1b8] transition-colors hover:border-velt-accent/50 hover:text-velt-text-primary"
        >
          <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">Buscar servidores, salas, amigos...</span>
          <kbd className="ml-auto hidden rounded border border-velt-border bg-velt-bg-topbar px-1.5 py-0.5 font-mono text-[10px] text-velt-text-secondary sm:inline">
            Ctrl+K
          </kbd>
        </button>
        </Tooltip>
      </div>

      {/* Direita: Ação contextual + sinal + avatar (perfil/configurações) + sair */}
      <div className="flex shrink-0 items-center gap-2">
        {viewMode === 'friends' && onAddFriend && (
          <button
            type="button"
            onClick={onAddFriend}
            className="hidden items-center gap-1.5 rounded-lg bg-velt-accent px-3 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110 sm:inline-flex"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Adicionar Amigo
          </button>
        )}

        <SignalBars connected={presenceConnected} />

        <div className="group relative flex items-center">
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={TOOLTIPS.profileAndSettings}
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

        {/* TODO(copy): TOOLTIPS.logout ("Sair da conta") */}
        <Tooltip content="Sair da conta" side="bottom">
        <button
          type="button"
          onClick={onLogout}
          aria-label="Sair da conta"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-velt-text-secondary transition-colors hover:bg-velt-error/10 hover:text-velt-error"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </button>
        </Tooltip>
      </div>
    </header>
  );
}
