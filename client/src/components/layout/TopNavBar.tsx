// client/src/components/layout/TopNavBar.tsx
//
// Barra superior flutuante em vidro (Tela 2 / Tela 6 · v4):
// Sem trilho lateral nem árvore de canais: logo Velt, abas com marcador V
// (Início e seletor de Servidor ▾), busca Ctrl+K, indicador de sinal,
// configurações e avatar do perfil.
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, LogOut, Plus, Search, Settings, Ticket } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '../../lib/utils';
import type { AuthUser, ServerSummary } from '../../types/api';
import { Avatar } from '../ui/Avatar';
import { VeltLogo } from '../ui/VeltLogo';

export type TopViewMode = 'home' | 'server' | 'channel';

export interface TopNavBarProps {
  viewMode: TopViewMode;
  onGoHome: () => void;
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
}

/** Indicador compacto de sinal da conexão em tempo real (5 barras). */
function SignalBars({ connected }: { connected: boolean }) {
  const heights = [6, 8, 10, 12, 14];
  const activeCount = connected ? 4 : 1;
  return (
    <span
      className="hidden items-end gap-0.5 md:inline-flex"
      role="status"
      aria-label={connected ? 'Conectado ao servidor' : 'Reconectando ao servidor'}
      title={connected ? 'Presença online conectada' : 'Reconectando presença...'}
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
  );
}

export function TopNavBar({
  viewMode,
  onGoHome,
  onGoServer,
  servers,
  selectedServer,
  callServerId,
  onSelectServer,
  onCreateServer,
  user,
  presenceConnected,
  onOpenSearch,
  onOpenSettings,
  onLogout,
}: TopNavBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const inServerView = viewMode === 'server' || viewMode === 'channel';

  return (
    <header className="relative z-30 shrink-0 px-3 pt-2.5 sm:px-4">
      <div className="velt-glass mx-auto flex h-[54px] max-w-6xl items-center gap-2 rounded-[27px] px-3">
        <button
          type="button"
          onClick={onGoHome}
          aria-label="Início do Velt"
          className="flex shrink-0 items-center rounded-full p-0.5 transition-opacity hover:opacity-90"
        >
          <VeltLogo size={32} decorative />
        </button>

        <nav aria-label="Navegação principal" className="flex items-center gap-1">
          <button
            type="button"
            onClick={onGoHome}
            aria-current={viewMode === 'home' ? 'page' : undefined}
            className={cn(
              'flex min-h-[38px] items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors',
              viewMode === 'home'
                ? 'velt-v-marker text-velt-accent'
                : 'text-velt-text-secondary hover:text-velt-text-primary',
            )}
          >
            Início
          </button>

          {/* Aba do servidor atual + seletor de servidores (substitui o trilho lateral) */}
          <div ref={menuRef} className="relative flex items-center">
            {selectedServer ? (
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={onGoServer}
                  aria-current={inServerView ? 'page' : undefined}
                  className={cn(
                    'flex min-h-[38px] max-w-[160px] items-center gap-1 truncate rounded-l-full pl-3.5 pr-1.5 text-sm font-semibold transition-colors',
                    inServerView
                      ? 'velt-v-marker text-velt-accent'
                      : 'text-velt-text-secondary hover:text-velt-text-primary',
                  )}
                  title={selectedServer.name}
                >
                  <span className="truncate">{selectedServer.name}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label="Trocar de servidor"
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  className={cn(
                    'flex h-[38px] w-7 items-center justify-center rounded-r-full transition-colors',
                    inServerView ? 'text-velt-accent' : 'text-velt-text-secondary hover:text-velt-text-primary',
                  )}
                >
                  <ChevronDown className={cn('h-4 w-4 transition-transform', menuOpen && 'rotate-180')} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onCreateServer}
                className="flex min-h-[38px] items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-velt-accent hover:bg-velt-accent/10"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Criar servidor
              </button>
            )}

            {menuOpen && (
              <div
                role="menu"
                aria-label="Seus servidores"
                className="velt-glass absolute left-0 top-[calc(100%+10px)] z-50 flex w-64 flex-col gap-1 rounded-[20px] p-2 shadow-2xl"
              >
                <span className="velt-label px-3 py-1">Seus servidores</span>
                {servers.map((srv) => {
                  const selected = srv.id === selectedServer?.id;
                  const live = srv.id === callServerId;
                  return (
                    <button
                      key={srv.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onSelectServer(srv.id);
                      }}
                      className={cn(
                        'flex min-h-[44px] items-center gap-2.5 rounded-xl px-2.5 text-left text-sm transition-colors',
                        selected
                          ? 'bg-velt-accent/12 font-semibold text-velt-accent'
                          : 'text-velt-text-primary hover:bg-white/[0.05]',
                      )}
                    >
                      <Avatar name={srv.name} size={28} src={srv.iconUrl} decorative />
                      <span className="min-w-0 flex-1 truncate">{srv.name}</span>
                      {live && <span className="h-2 w-2 shrink-0 rounded-full bg-velt-live" aria-label="Em chamada" />}
                      {selected && <Check className="h-4 w-4 shrink-0 text-velt-accent" aria-hidden="true" />}
                    </button>
                  );
                })}
                <div className="my-1 h-px bg-velt-border" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onCreateServer();
                  }}
                  className="flex min-h-[40px] items-center gap-2.5 rounded-xl px-3 text-sm font-semibold text-velt-accent hover:bg-velt-accent/10"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Criar servidor
                </button>
                <Link
                  to="/entrar"
                  role="menuitem"
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-[40px] items-center gap-2.5 rounded-xl px-3 text-sm text-velt-text-secondary hover:bg-white/[0.05] hover:text-velt-text-primary"
                >
                  <Ticket className="h-4 w-4" aria-hidden="true" />
                  Entrar com convite
                </Link>
              </div>
            )}
          </div>
        </nav>

        <div className="flex flex-1 justify-center px-1">
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Buscar canais, servidores e ações (Ctrl+K)"
            className="flex min-h-[38px] w-full max-w-[280px] items-center gap-2 rounded-full border border-velt-text-muted/80 bg-velt-bg-primary/70 px-3.5 text-sm text-velt-text-secondary transition-colors hover:border-velt-accent hover:text-velt-text-primary"
          >
            <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">Buscar</span>
            <kbd className="ml-auto hidden rounded-sm border border-velt-border bg-velt-bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-velt-text-secondary sm:inline">
              Ctrl K
            </kbd>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <SignalBars connected={presenceConnected} />

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Abrir configurações"
            title="Perfil e configurações"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-transparent text-velt-text-secondary transition-colors hover:border-velt-border hover:bg-velt-bg-primary/60 hover:text-velt-accent"
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={`Perfil de ${user.username}`}
            title={`${user.username} — Perfil e configurações`}
            className="rounded-full transition-transform hover:scale-105"
          >
            <Avatar name={user.username} size={32} src={user.avatarUrl} decorative />
          </button>

          <button
            type="button"
            onClick={onLogout}
            aria-label="Sair da conta"
            title="Sair da conta"
            className="flex h-9 w-9 items-center justify-center rounded-full text-velt-text-secondary transition-colors hover:bg-velt-error/10 hover:text-velt-error"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
