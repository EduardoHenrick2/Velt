// client/src/components/layout/ChannelSidebar.tsx
import type { ReactNode } from 'react';
import { ArrowLeft, Hash, LoaderCircle, LogOut, Settings, UserPlus, Volume2 } from 'lucide-react';
import { TOOLTIPS } from '../../copy/tooltips';
import { cn } from '../../lib/utils';
import type { AuthUser, Channel, ServerSummary } from '../../types/api';
import { Badge, Button, Tooltip } from '../../ui';
import { Avatar } from '../ui/Avatar';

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
  /** Ação opcional para voltar ao hub do servidor. */
  onBackToHub?: () => void;
  /** Lista de membros online, abaixo dos canais. */
  membersSlot?: ReactNode;
  /** Painel da chamada em andamento, acima do painel da conta. Aparece em qualquer servidor. */
  callSlot?: ReactNode;
}

function TextChannelGroup({
  channels,
  selectedChannelId,
  onSelect,
}: {
  channels: Channel[];
  selectedChannelId: string | null;
  onSelect: (channel: Channel) => void;
}) {
  if (channels.length === 0) return null;
  return (
    <section aria-label="Canais de texto" className="space-y-1">
      <h2 className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--ds-text-muted)]">
        Canais de Texto
      </h2>
      <ul className="space-y-1">
        {channels.map((channel) => {
          const selected = channel.id === selectedChannelId;
          return (
            <li key={channel.id}>
              <button
                type="button"
                onClick={() => onSelect(channel)}
                aria-current={selected ? 'page' : undefined}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors duration-150 motion-reduce:transition-none',
                  selected
                    ? 'bg-[#06d6f0]/[0.12] text-[#06d6f0]'
                    : 'text-[#9db2c7] hover:bg-white/5 hover:text-[#e6f1f8]',
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Hash
                    className={cn('h-3.5 w-3.5 shrink-0', selected ? 'text-[var(--ds-primary)]' : 'text-[var(--ds-text-muted)]')}
                    aria-hidden="true"
                  />
                  <span className="truncate">{channel.name}</span>
                </span>
                {selected && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#06d6f0]" aria-hidden="true" />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function VoiceChannelGroup({
  channels,
  selectedChannelId,
  callChannelId,
  onSelect,
}: {
  channels: Channel[];
  selectedChannelId: string | null;
  callChannelId: string | null;
  onSelect: (channel: Channel) => void;
}) {
  if (channels.length === 0) return null;
  return (
    <section aria-label="Canais de voz" className="space-y-1 border-t border-[var(--ds-border)] pt-3">
      <h2 className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--ds-text-muted)]">
        Canais de Voz
      </h2>
      <ul className="space-y-1">
        {channels.map((channel) => {
          const selected = channel.id === selectedChannelId;
          const inCall = channel.id === callChannelId;
          return (
            <li key={channel.id}>
              <button
                type="button"
                onClick={() => onSelect(channel)}
                aria-current={selected ? 'page' : undefined}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors duration-150 motion-reduce:transition-none',
                  inCall
                    ? 'bg-[#0c1926] text-[#e6f1f8] ring-1 ring-[#06d6f0]/25 hover:bg-[#102233]'
                    : selected
                      ? 'bg-[#06d6f0]/[0.12] text-[#06d6f0]'
                      : 'text-[#8ba1b8] hover:bg-white/5 hover:text-[#e6f1f8]',
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Volume2
                    className={cn(
                      'h-3.5 w-3.5 shrink-0',
                      inCall ? 'text-[var(--ds-primary)]' : selected ? 'text-[var(--ds-primary)]' : 'text-[var(--ds-text-muted)]',
                    )}
                    aria-hidden="true"
                  />
                  <span className="truncate">{channel.name}</span>
                </span>
                {inCall && (
                  <Badge variant="warning" role="status" className="shrink-0 text-[10px] leading-none">
                    AO VIVO
                  </Badge>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Mini-sidebar contextual do servidor: canais de texto, canais de voz, presença e conta. */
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
  onBackToHub,
  membersSlot,
  callSlot,
}: ChannelSidebarProps) {
  const text = channels.filter((c) => c.type === 'text');
  const voice = channels.filter((c) => c.type === 'voice');
  const serverInitial = (server?.name?.trim()[0] ?? 'V').toUpperCase();

  return (
    <aside
      aria-label="Canais"
      className="flex w-56 shrink-0 flex-col border-r border-[#15212e] bg-[#090e15] text-[#e6f1f8] md:w-60"
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-[#15212e] bg-[#0a1017] px-3">
        {onBackToHub && (
          <Tooltip content="Voltar ao hub">
            <Button
              variant="ghost"
              size="sm"
              onClick={onBackToHub}
              aria-label="Voltar ao hub do servidor"
              className="h-8 w-8 min-h-[32px] min-w-[32px] p-0 text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </Tooltip>
        )}
        <span
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--ds-radius-sm)] bg-[var(--ds-primary-soft)] text-xs font-bold text-[var(--ds-primary)]"
          aria-hidden="true"
        >
          {serverInitial}
        </span>
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight text-[var(--ds-text)]" title={server?.name}>
          {server ? server.name : 'Velt'}
        </h1>
        {server && onInvite && (
          <Tooltip content="Convidar pessoas">
            <Button
              variant="secondary"
              size="sm"
              onClick={onInvite}
              aria-label="Convidar pessoas"
              className="h-8 min-h-[32px] px-2 text-[11px] text-[var(--ds-primary)]"
            >
              <UserPlus className="h-3 w-3" aria-hidden="true" />
              <span>Convidar</span>
            </Button>
          </Tooltip>
        )}
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {!server && <p className="px-2 pt-2 text-xs text-[#8ba1b8]">Escolha um servidor ao lado.</p>}
        {server && isLoading && (
          <p className="flex items-center gap-2 px-2 pt-2 text-xs text-[#8ba1b8]" role="status">
            <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[#06d6f0]" aria-hidden="true" />
            Carregando canais...
          </p>
        )}
        {server && error && (
          <p role="alert" className="px-2 pt-2 text-xs text-velt-error">
            {error}
          </p>
        )}
        {server && !isLoading && !error && channels.length === 0 && (
          <p className="px-2 pt-2 text-xs text-[#8ba1b8]">Este servidor ainda não tem canais.</p>
        )}
        <TextChannelGroup channels={text} selectedChannelId={selectedChannelId} onSelect={onSelect} />
        <VoiceChannelGroup
          channels={voice}
          selectedChannelId={selectedChannelId}
          callChannelId={callChannelId}
          onSelect={onSelect}
        />
      </div>

      {server && membersSlot && (
        <div className="flex max-h-[42%] min-h-0 shrink-0 flex-col border-t border-[#15212e]">{membersSlot}</div>
      )}

      {callSlot}

      <footer className="flex h-14 shrink-0 items-center gap-2 border-t border-[#15212e] bg-[#090e15] px-3">
        <span className="relative inline-flex shrink-0">
          <Avatar name={user.username} size={32} src={user.avatarUrl} decorative />
          <span
            className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#090e15] bg-[#22c55e]"
            aria-hidden="true"
          />
        </span>
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[#e6f1f8]" title={user.email}>
          {user.username}
        </span>
        {onOpenSettings && (
          <Tooltip content="Perfil e configurações">
            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenSettings}
              aria-label="Configurações"
              className="h-8 w-8 min-h-[32px] min-w-[32px] p-0 text-[var(--ds-text-muted)] hover:text-[var(--ds-primary)]"
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
            </Button>
          </Tooltip>
        )}
        <Tooltip content={TOOLTIPS.logout}>
          <Button
            variant="ghost"
            size="sm"
            onClick={onLogout}
            aria-label={TOOLTIPS.logout}
            className="h-8 w-8 min-h-[32px] min-w-[32px] p-0 text-[var(--ds-text-muted)] hover:bg-[var(--ds-danger-soft)] hover:text-[var(--ds-danger-hover)]"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </Button>
        </Tooltip>
      </footer>
    </aside>
  );
}
