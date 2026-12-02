// client/src/components/layout/ChannelSidebar.tsx
import type { ReactNode } from 'react';
import { Hash, LoaderCircle, LogOut, UserPlus, Volume2 } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { AuthUser, Channel, ServerSummary } from '../../types/api';

export interface ChannelSidebarProps {
  server: ServerSummary | null;
  channels: Channel[];
  isLoading: boolean;
  /** Mensagem quando a lista de canais não carregou. */
  error: string | null;
  selectedChannelId: string | null;
  /** Canal de voz da chamada em andamento. */
  callChannelId?: string | null;
  user: AuthUser;
  onSelect: (channel: Channel) => void;
  onLogout: () => void;
  /** Abre o modal de convites. Só vem para dono e admins: sem ele, o botão não aparece. */
  onInvite?: () => void;
  /** Lista de membros online, abaixo dos canais. */
  membersSlot?: ReactNode;
  /** Painel da chamada em andamento, acima do painel da conta. Aparece em qualquer servidor. */
  callSlot?: ReactNode;
}

function ChannelGroup({
  label,
  channels,
  selectedChannelId,
  callChannelId,
  onSelect,
}: {
  label: string;
  channels: Channel[];
  selectedChannelId: string | null;
  callChannelId: string | null;
  onSelect: (channel: Channel) => void;
}) {
  if (channels.length === 0) return null;
  return (
    <section aria-label={label} className="flex flex-col gap-0.5">
      <h2 className="px-2 pb-1 pt-3 font-mono text-[11px] font-medium uppercase tracking-wider text-velt-text-muted">
        {label}
      </h2>
      <ul className="flex flex-col gap-0.5">
        {channels.map((channel) => {
          const selected = channel.id === selectedChannelId;
          const inCall = channel.id === callChannelId;
          const Icon = channel.type === 'voice' ? Volume2 : Hash;
          return (
            <li key={channel.id}>
              <button
                type="button"
                onClick={() => onSelect(channel)}
                aria-current={selected ? 'page' : undefined}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors duration-150 motion-reduce:transition-none',
                  selected
                    ? 'bg-velt-accent-glow text-velt-text-primary'
                    : 'text-velt-text-secondary hover:bg-velt-bg-primary hover:text-velt-text-primary',
                )}
              >
                <Icon className={cn('h-4 w-4 shrink-0', selected && 'text-velt-accent')} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{channel.name}</span>
                {inCall && (
                  <span className="velt-badge-success font-mono text-[10px]" role="status">
                    AO VIVO
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Coluna do meio: canais de texto e de voz do servidor e o painel da conta. */
export function ChannelSidebar({
  server,
  channels,
  isLoading,
  error,
  selectedChannelId,
  callChannelId = null,
  user,
  onSelect,
  onLogout,
  onInvite,
  membersSlot,
  callSlot,
}: ChannelSidebarProps) {
  const text = channels.filter((c) => c.type === 'text');
  const voice = channels.filter((c) => c.type === 'voice');

  return (
    <aside
      aria-label="Canais"
      className="flex w-52 shrink-0 flex-col border-r border-velt-border bg-velt-bg-secondary md:w-60"
    >
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-velt-border px-4">
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold" title={server?.name}>
          {server ? server.name : 'Velt'}
        </h1>
        {server && onInvite && (
          <button
            type="button"
            onClick={onInvite}
            aria-label="Convidar pessoas"
            title="Convidar pessoas"
            className="flex shrink-0 items-center gap-1.5 rounded-md border border-velt-border px-2 py-1 text-xs text-velt-accent transition-colors duration-150 hover:border-velt-accent hover:bg-velt-accent-glow"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Convidar
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {!server && <p className="px-2 pt-4 text-sm text-velt-text-muted">Escolha um servidor ao lado.</p>}
        {server && isLoading && (
          <p className="flex items-center gap-2 px-2 pt-4 text-sm text-velt-text-muted" role="status">
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
            Carregando canais...
          </p>
        )}
        {server && error && (
          <p role="alert" className="px-2 pt-4 text-sm text-velt-error">
            {error}
          </p>
        )}
        {server && !isLoading && !error && channels.length === 0 && (
          <p className="px-2 pt-4 text-sm text-velt-text-muted">Este servidor ainda não tem canais.</p>
        )}
        <ChannelGroup
          label="Canais de texto"
          channels={text}
          selectedChannelId={selectedChannelId}
          callChannelId={callChannelId}
          onSelect={onSelect}
        />
        <ChannelGroup
          label="Canais de voz"
          channels={voice}
          selectedChannelId={selectedChannelId}
          callChannelId={callChannelId}
          onSelect={onSelect}
        />
      </div>

      {server && membersSlot && (
        <div className="flex max-h-[45%] min-h-0 shrink-0 flex-col border-t border-velt-border">{membersSlot}</div>
      )}

      {callSlot}

      <footer className="flex h-14 shrink-0 items-center gap-2 border-t border-velt-border bg-velt-bg-primary px-3">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-velt-border bg-velt-bg-secondary text-xs font-semibold text-velt-text-secondary"
          aria-hidden="true"
        >
          {user.username.slice(0, 2).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm" title={user.email}>
          {user.username}
        </span>
        <button
          type="button"
          onClick={onLogout}
          aria-label="Sair da conta"
          title="Sair da conta"
          className="rounded-md p-2 text-velt-text-muted transition-colors duration-150 hover:bg-velt-error/10 hover:text-velt-error"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </button>
      </footer>
    </aside>
  );
}
