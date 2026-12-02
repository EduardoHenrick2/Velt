// client/src/components/layout/ChannelSidebar.tsx
import type { ReactNode } from 'react';
import { Hash, LoaderCircle, LogOut, Settings, UserPlus, Volume2 } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { AuthUser, Channel, ServerSummary } from '../../types/api';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';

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
  /** Abre o modal de configurações de perfil/áudio/acessibilidade. */
  onOpenSettings?: () => void;
  /** Abre o modal de convites. Só vem para dono e admins: sem ele, o botão não aparece. */
  onInvite?: () => void;
  /** Lista de membros online, abaixo dos canais. */
  membersSlot?: ReactNode;
  /** Painel da chamada em andamento, acima do painel da conta. Aparece em qualquer servidor. */
  callSlot?: ReactNode;
}

function ChannelGroup({
  number,
  label,
  channels,
  selectedChannelId,
  callChannelId,
  onSelect,
}: {
  number: string;
  label: string;
  channels: Channel[];
  selectedChannelId: string | null;
  callChannelId: string | null;
  onSelect: (channel: Channel) => void;
}) {
  if (channels.length === 0) return null;
  return (
    <section aria-label={label} className="flex flex-col gap-0.5">
      <h2 className="flex items-center gap-2 px-2 pb-1 pt-3 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-velt-text-secondary">
        <span className="text-velt-accent">{number}</span>
        <span>{label}</span>
        <span className="h-px flex-1 bg-velt-border" aria-hidden="true" />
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
                  'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors duration-150 motion-reduce:transition-none',
                  selected
                    ? 'bg-velt-accent/15 font-semibold text-velt-text-primary'
                    : 'text-velt-text-secondary hover:bg-velt-bg-primary/70 hover:text-velt-text-primary',
                )}
              >
                <Icon className={cn('h-4 w-4 shrink-0', selected && 'text-velt-accent')} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{channel.name}</span>
                {inCall && (
                  <Chip variant="live" size="sm" role="status" className="px-2 py-0 text-[10px]">
                    AO VIVO
                  </Chip>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Coluna do meio: canais de voz e de texto numerados (v4), presença e painel da conta. */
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
  onOpenSettings,
  onInvite,
  membersSlot,
  callSlot,
}: ChannelSidebarProps) {
  const voice = channels.filter((c) => c.type === 'voice');
  const text = channels.filter((c) => c.type === 'text');

  return (
    <aside
      aria-label="Canais"
      className="flex w-56 shrink-0 flex-col border-r border-velt-border bg-velt-bg-secondary/90 md:w-64"
    >
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-velt-border px-3.5">
        <h1 className="min-w-0 flex-1 truncate font-display text-lg font-bold tracking-tight" title={server?.name}>
          {server ? server.name : 'Velt'}
        </h1>
        {server && onInvite && (
          <Button
            variant="outline"
            size="sm"
            shape="cut"
            onClick={onInvite}
            aria-label="Convidar pessoas"
            title="Convidar pessoas"
            className="h-8 shrink-0 px-2.5 text-xs text-velt-accent"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Convidar
          </Button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {!server && <p className="px-2 pt-4 text-sm text-velt-text-secondary">Escolha um servidor ao lado.</p>}
        {server && isLoading && (
          <p className="flex items-center gap-2 px-2 pt-4 text-sm text-velt-text-secondary" role="status">
            <LoaderCircle className="h-4 w-4 animate-spin text-velt-accent" aria-hidden="true" />
            Carregando canais...
          </p>
        )}
        {server && error && (
          <p role="alert" className="px-2 pt-4 text-sm text-velt-error">
            {error}
          </p>
        )}
        {server && !isLoading && !error && channels.length === 0 && (
          <p className="px-2 pt-4 text-sm text-velt-text-secondary">Este servidor ainda não tem canais.</p>
        )}
        <ChannelGroup
          number="01"
          label="Canais de voz"
          channels={voice}
          selectedChannelId={selectedChannelId}
          callChannelId={callChannelId}
          onSelect={onSelect}
        />
        <ChannelGroup
          number="02"
          label="Canais de texto"
          channels={text}
          selectedChannelId={selectedChannelId}
          callChannelId={callChannelId}
          onSelect={onSelect}
        />
      </div>

      {server && membersSlot && (
        <div className="flex max-h-[45%] min-h-0 shrink-0 flex-col border-t border-velt-border">{membersSlot}</div>
      )}

      {callSlot}

      <footer className="flex h-14 shrink-0 items-center gap-2 border-t border-velt-border bg-velt-bg-primary/90 px-3">
        <Avatar name={user.username} size={32} src={user.avatarUrl} decorative />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={user.email}>
          {user.username}
        </span>
        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Configurações"
            title="Perfil e configurações"
            className="rounded-md p-2 text-velt-text-secondary transition-colors duration-150 hover:bg-velt-bg-secondary hover:text-velt-accent"
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          onClick={onLogout}
          aria-label="Sair da conta"
          title="Sair da conta"
          className="rounded-md p-2 text-velt-text-secondary transition-colors duration-150 hover:bg-velt-error/10 hover:text-velt-error"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </button>
      </footer>
    </aside>
  );
}
