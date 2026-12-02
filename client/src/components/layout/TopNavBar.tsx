// client/src/components/layout/TopNavBar.tsx
//
// Barra superior flutuante em vidro (Tela 2 / Tela 6 · v4):
// logo Velt, navegação com marcador V sob a aba ativa, busca Ctrl+K,
// indicador de presença e acesso ao painel de Perfil e Configurações.
import { Search, Settings, Ticket } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '../../lib/utils';
import type { AuthUser, ServerSummary } from '../../types/api';
import { Avatar } from '../ui/Avatar';
import { VeltLogo } from '../ui/VeltLogo';

export type TopViewMode = 'home' | 'server';

export interface TopNavBarProps {
  viewMode: TopViewMode;
  onChangeView: (mode: TopViewMode) => void;
  selectedServer: ServerSummary | null;
  user: AuthUser;
  presenceConnected: boolean;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
}

/** Indicador compacto de sinal da conexão em tempo real (5 barras). */
function SignalBars({ connected }: { connected: boolean }) {
  const heights = [6, 8, 10, 12, 14];
  const activeCount = connected ? 4 : 1;
  return (
    <span
      className="hidden items-end gap-0.5 sm:inline-flex"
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
  onChangeView,
  selectedServer,
  user,
  presenceConnected,
  onOpenSearch,
  onOpenSettings,
}: TopNavBarProps) {
  return (
    <header className="shrink-0 px-3 pt-2.5">
      <div className="velt-glass flex h-[54px] items-center gap-2 rounded-[27px] px-3">
        <button
          type="button"
          onClick={() => onChangeView('home')}
          aria-label="Início do Velt"
          className="flex shrink-0 items-center rounded-full p-0.5 transition-opacity hover:opacity-90"
        >
          <VeltLogo size={32} decorative />
        </button>

        <nav aria-label="Navegação principal" className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChangeView('home')}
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

          {selectedServer && (
            <button
              type="button"
              onClick={() => onChangeView('server')}
              aria-current={viewMode === 'server' ? 'page' : undefined}
              className={cn(
                'flex min-h-[38px] max-w-[180px] items-center gap-1.5 truncate rounded-full px-3.5 text-sm font-semibold transition-colors',
                viewMode === 'server'
                  ? 'velt-v-marker text-velt-accent'
                  : 'text-velt-text-secondary hover:text-velt-text-primary',
              )}
              title={selectedServer.name}
            >
              <span className="truncate">{selectedServer.name}</span>
            </button>
          )}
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

        <div className="flex shrink-0 items-center gap-2">
          <Link
            to="/entrar"
            aria-label="Entrar com código de convite"
            title="Entrar com código de convite"
            className="hidden min-h-[36px] items-center gap-1.5 rounded-full border border-velt-border bg-velt-bg-primary/60 px-3 text-xs font-semibold text-velt-text-secondary transition-colors hover:border-velt-accent hover:text-velt-accent md:inline-flex"
          >
            <Ticket className="h-3.5 w-3.5" aria-hidden="true" />
            Convite
          </Link>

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
        </div>
      </div>
    </header>
  );
}
