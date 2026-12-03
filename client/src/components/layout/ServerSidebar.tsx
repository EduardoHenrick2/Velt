// client/src/components/layout/ServerSidebar.tsx
//
// Sidebar única unificada do Velt (sem rail duplo estilo Discord):
// - Menu principal: Início, Amigos (com contador online), Servidores, Configurações
// - Seção "SEUS SERVIDORES" com botão + para criar servidor e atalho de convite
// - Rodapé com perfil do usuário e status P2P
import { ChevronDown, Home, LoaderCircle, Plus, Server, Settings, Ticket, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { avatarColorIndex } from '../../lib/avatar';
import { cn } from '../../lib/utils';
import { veltAvatarBackgrounds } from '../../styles/tokens';
import type { AuthUser, ServerSummary } from '../../types/api';
import { Avatar } from '../ui/Avatar';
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
  onGoServers: () => void;
  onSelect: (serverId: string) => void;
  onCreate: () => void;
  onOpenSettings: () => void;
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
  onGoServers,
  onSelect,
  onCreate,
  onOpenSettings,
  mobileOpen = false,
  onCloseMobile,
}: ServerSidebarProps) {
  const closeAnd = (fn: () => void) => () => {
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

  const sidebarContent = (
    <aside
      aria-label="Navegação principal"
      className="flex h-full w-60 shrink-0 flex-col justify-between border-r border-velt-border bg-velt-bg-sidebar p-3"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto velt-scroll">
        {/* Menu Principal */}
        <nav aria-label="Menu principal" className="space-y-1">
          <div className="px-2 pb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5c7288]">
              Navegação
            </span>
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
              <span className="rounded-full bg-[#142230] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-velt-accent">
                {onlineFriendsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={closeAnd(onGoServers)}
            aria-current={viewMode === 'server' || viewMode === 'channel' ? 'page' : undefined}
            className={navItemClass(viewMode === 'server' || viewMode === 'channel')}
          >
            <span className="flex items-center gap-2.5">
              <Server className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Servidores</span>
            </span>
          </button>

          <button
            type="button"
            onClick={closeAnd(onOpenSettings)}
            className={navItemClass(false)}
          >
            <span className="flex items-center gap-2.5">
              <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Configurações</span>
            </span>
          </button>
        </nav>

        {/* Seus Servidores */}
        <div className="border-t border-velt-border pt-3">
          <div className="mb-2 flex items-center justify-between px-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5c7288]">
              Seus Servidores
            </span>
            <div className="flex items-center gap-1">
              <Link
                to="/entrar"
                onClick={onCloseMobile}
                title="Entrar com convite"
                aria-label="Entrar com convite"
                className="flex h-5 w-5 items-center justify-center rounded text-[#8ba1b8] transition-colors hover:bg-white/10 hover:text-velt-accent"
              >
                <Ticket className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={closeAnd(onCreate)}
                title="Criar servidor"
                aria-label="Criar servidor"
                className="flex h-5 w-5 items-center justify-center rounded text-[#8ba1b8] transition-colors hover:bg-white/10 hover:text-velt-accent"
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
          ) : servers.length === 0 ? (
            <button
              type="button"
              onClick={closeAnd(onCreate)}
              className="flex w-full items-center gap-2 rounded-xl border border-dashed border-velt-border px-2.5 py-2 text-left text-xs text-velt-text-secondary transition-colors hover:border-velt-accent/50 hover:text-velt-accent"
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Criar primeiro servidor</span>
            </button>
          ) : (
            <ul className="space-y-1" role="list">
              {servers.map((server) => {
                const selected =
                  server.id === selectedServerId && (viewMode === 'server' || viewMode === 'channel');
                const live = server.id === callServerId;
                const badgeBg = veltAvatarBackgrounds[avatarColorIndex(server.name, veltAvatarBackgrounds.length)];

                return (
                  <li key={server.id}>
                    <button
                      type="button"
                      onClick={closeAnd(() => onSelect(server.id))}
                      aria-current={selected ? 'page' : undefined}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium transition-colors',
                        selected
                          ? 'border border-velt-accent/35 bg-[#101c28] text-velt-text-primary'
                          : 'border border-transparent text-velt-text-secondary hover:bg-white/5 hover:text-velt-text-primary',
                      )}
                    >
                      {server.iconUrl ? (
                        <img
                          src={server.iconUrl}
                          alt=""
                          className="h-7 w-7 shrink-0 rounded-lg object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <span
                          className={cn(
                            'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold',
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

                      <span className="min-w-0 flex-1 truncate">{server.name}</span>

                      {live && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full bg-velt-live"
                          role="img"
                          aria-label="Em chamada"
                          title="Chamada em andamento"
                        />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* Perfil no Rodapé */}
      <button
        type="button"
        onClick={closeAnd(onOpenSettings)}
        aria-label={`Perfil de ${user.username} — abrir configurações`}
        className="mt-3 flex items-center justify-between gap-2 rounded-xl border-t border-velt-border px-1.5 pt-3 text-left transition-colors hover:bg-white/5"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="relative shrink-0">
            <Avatar name={user.username} size={32} src={user.avatarUrl} className="border-velt-bg-sidebar" decorative />
            <span
              className={cn(
                'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-velt-bg-sidebar',
                presenceConnected ? 'bg-velt-success' : 'bg-velt-warning',
              )}
              aria-hidden="true"
            />
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-velt-text-primary">{user.username}</div>
            <div className="truncate font-mono text-[11px] text-[#6d849b]">
              {shortTag(user.id)} • {presenceConnected ? 'P2P Ready' : 'Reconectando'}
            </div>
          </div>
        </div>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#6d849b]" aria-hidden="true" />
      </button>
    </aside>
  );

  return (
    <>
      {/* Desktop: sidebar fixa */}
      <div className="hidden h-full shrink-0 md:flex">{sidebarContent}</div>

      {/* Mobile: drawer sobreposto */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden" role="dialog" aria-modal="true" aria-label="Menu de navegação">
          <div className="relative z-10 h-full shadow-2xl">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Fechar menu"
            onClick={onCloseMobile}
            className="flex-1 bg-black/60 backdrop-blur-xs"
          />
        </div>
      )}
    </>
  );
}
