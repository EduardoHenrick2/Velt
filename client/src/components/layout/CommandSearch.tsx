// client/src/components/layout/CommandSearch.tsx
//
// Paleta de busca rápida com dois escopos (Tela 6 · v4):
// - "Neste servidor": canais de texto, salas de voz e membros online.
// - "Fora do servidor": seus servidores e ações rápidas (convite, criar servidor, configurações).
// Atalhos: Ctrl+K abre, Tab troca o escopo, setas navegam, Enter abre, Esc fecha.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Hash, Link2, Plus, Search, Settings, Volume2 } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { Channel, Member, ServerSummary } from '../../types/api';
import { Avatar } from '../ui/Avatar';
import { Chip } from '../ui/Chip';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/Dialog';

type Scope = 'server' | 'global';

interface SearchEntry {
  id: string;
  group: string;
  label: string;
  meta?: string;
  live?: boolean;
  icon: 'text' | 'voice' | 'member' | 'server' | 'invite' | 'create' | 'settings';
  avatarName?: string;
  avatarUrl?: string | null;
  run: () => void;
}

export interface CommandSearchProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedServer: ServerSummary | null;
  servers: ServerSummary[];
  channels: Channel[];
  members: Member[];
  callChannelId: string | null;
  onSelectServer: (serverId: string) => void;
  onSelectChannel: (channel: Channel) => void;
  onCreateServer: () => void;
  onJoinInvite: () => void;
  onOpenSettings: () => void;
}

export function CommandSearch({
  open,
  onOpenChange,
  selectedServer,
  servers,
  channels,
  members,
  callChannelId,
  onSelectServer,
  onSelectChannel,
  onCreateServer,
  onJoinInvite,
  onOpenSettings,
}: CommandSearchProps) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>(selectedServer ? 'server' : 'global');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setScope(selectedServer ? 'server' : 'global');
    setActiveIndex(0);
  }, [open, selectedServer]);

  const close = useCallback(() => onOpenChange(false), [onOpenChange]);

  const entries = useMemo<SearchEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const matches = (text: string) => q === '' || text.toLowerCase().includes(q);
    const list: SearchEntry[] = [];

    if (scope === 'server' && selectedServer) {
      for (const ch of channels.filter((c) => c.type === 'text')) {
        if (!matches(ch.name)) continue;
        list.push({
          id: `text-${ch.id}`,
          group: 'Canais de texto',
          label: ch.name,
          meta: selectedServer.name,
          icon: 'text',
          run: () => {
            onSelectChannel(ch);
            close();
          },
        });
      }
      for (const ch of channels.filter((c) => c.type === 'voice')) {
        if (!matches(ch.name)) continue;
        list.push({
          id: `voice-${ch.id}`,
          group: 'Salas de voz',
          label: ch.name,
          meta: selectedServer.name,
          live: ch.id === callChannelId,
          icon: 'voice',
          run: () => {
            onSelectChannel(ch);
            close();
          },
        });
      }
      for (const m of members) {
        if (!matches(m.username)) continue;
        list.push({
          id: `member-${m.userId}`,
          group: 'Membros online',
          label: m.username,
          meta: m.role === 'owner' ? 'Dono' : m.role === 'admin' ? 'Admin' : 'Online',
          icon: 'member',
          avatarName: m.username,
          avatarUrl: m.avatarUrl,
          run: () => close(),
        });
      }
    } else {
      for (const s of servers) {
        if (!matches(s.name)) continue;
        list.push({
          id: `server-${s.id}`,
          group: 'Seus servidores',
          label: s.name,
          meta: s.id === selectedServer?.id ? 'Aberto agora' : undefined,
          icon: 'server',
          avatarName: s.name,
          avatarUrl: s.iconUrl,
          run: () => {
            onSelectServer(s.id);
            close();
          },
        });
      }
      const actions: SearchEntry[] = [
        {
          id: 'action-invite',
          group: 'Ações',
          label: 'Entrar com convite',
          meta: 'Colar código ou link',
          icon: 'invite',
          run: () => {
            close();
            onJoinInvite();
          },
        },
        {
          id: 'action-create-server',
          group: 'Ações',
          label: 'Criar servidor',
          meta: 'Novo espaço de voz e texto',
          icon: 'create',
          run: () => {
            close();
            onCreateServer();
          },
        },
        {
          id: 'action-settings',
          group: 'Ações',
          label: 'Perfil e configurações',
          meta: 'Áudio, vídeo e acessibilidade',
          icon: 'settings',
          run: () => {
            close();
            onOpenSettings();
          },
        },
      ];
      for (const act of actions) {
        if (matches(act.label) || (act.meta && matches(act.meta))) list.push(act);
      }
    }
    return list;
  }, [
    query,
    scope,
    selectedServer,
    channels,
    members,
    callChannelId,
    servers,
    onSelectChannel,
    onSelectServer,
    onJoinInvite,
    onCreateServer,
    onOpenSettings,
    close,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, scope]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Tab') {
      event.preventDefault();
      if (selectedServer) setScope((prev) => (prev === 'server' ? 'global' : 'server'));
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (entries.length > 0) setActiveIndex((i) => (i + 1) % entries.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (entries.length > 0) setActiveIndex((i) => (i - 1 + entries.length) % entries.length);
      return;
    }
    if (event.key === 'Enter' && entries[activeIndex]) {
      event.preventDefault();
      entries[activeIndex].run();
    }
  };

  // Agrupa mantendo a ordem original para renderizar os rótulos mono (Canais de texto, Salas de voz...).
  const grouped = useMemo(() => {
    const groups: { title: string; items: { entry: SearchEntry; index: number }[] }[] = [];
    entries.forEach((entry, index) => {
      let group = groups.find((g) => g.title === entry.group);
      if (!group) {
        group = { title: entry.group, items: [] };
        groups.push(group);
      }
      group.items.push({ entry, index });
    });
    return groups;
  }, [entries]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onKeyDown={handleKeyDown}
        className="velt-glass velt-cut velt-cut-lg velt-cut-outline max-w-[600px] border-0 p-4 [--velt-cut-edge:var(--velt-text-muted)]"
      >
        <DialogTitle className="sr-only">Busca rápida</DialogTitle>
        <DialogDescription className="sr-only">
          Pesquise canais, membros, servidores e ações. Use Tab para trocar de escopo.
        </DialogDescription>

        <div className="flex flex-col gap-3 pr-6">
          <div className="flex h-control items-center gap-2 rounded-full border border-velt-accent bg-velt-bg-primary px-3.5">
            <Search className="h-4 w-4 shrink-0 text-velt-accent" aria-hidden="true" />
            <input
              ref={inputRef}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={scope === 'server' ? 'Buscar neste servidor...' : 'Buscar servidores e ações...'}
              aria-label="Campo de busca rápida"
              className="h-full min-w-0 flex-1 bg-transparent text-velt-body text-velt-text-primary placeholder:text-velt-text-secondary focus:outline-none"
            />
            <kbd className="rounded-sm border border-velt-border bg-velt-bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-velt-text-secondary">
              Esc
            </kbd>
          </div>

          <div
            role="radiogroup"
            aria-label="Escopo da busca"
            className="inline-flex self-start rounded-full border border-velt-text-muted p-0.5"
          >
            {selectedServer && (
              <button
                type="button"
                role="radio"
                aria-checked={scope === 'server'}
                onClick={() => setScope('server')}
                className={cn(
                  'min-h-[32px] rounded-full px-3.5 text-velt-support font-semibold transition-colors',
                  scope === 'server' ? 'bg-velt-accent text-velt-bg-primary' : 'text-velt-text-secondary hover:text-velt-text-primary',
                )}
              >
                Neste servidor
              </button>
            )}
            <button
              type="button"
              role="radio"
              aria-checked={scope === 'global'}
              onClick={() => setScope('global')}
              className={cn(
                'min-h-[32px] rounded-full px-3.5 text-velt-support font-semibold transition-colors',
                scope === 'global' ? 'bg-velt-accent text-velt-bg-primary' : 'text-velt-text-secondary hover:text-velt-text-primary',
              )}
            >
              Fora do servidor
            </button>
          </div>
        </div>

        <div className="mt-3 flex max-h-[340px] flex-col gap-3 overflow-y-auto pr-1" role="listbox" aria-label="Resultados">
          {grouped.length === 0 ? (
            <p className="py-6 text-center text-sm text-velt-text-secondary">Nenhum resultado encontrado.</p>
          ) : (
            grouped.map((group) => (
              <div key={group.title} className="flex flex-col gap-1">
                <p className="velt-label px-2">{group.title}</p>
                {group.items.map(({ entry, index }) => {
                  const active = index === activeIndex;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={entry.run}
                      className={cn(
                        'flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3 text-left transition-colors',
                        active ? 'bg-velt-accent/15 text-velt-text-primary' : 'text-velt-text-secondary hover:bg-velt-bg-primary/60',
                      )}
                    >
                      {entry.icon === 'text' && <Hash className="h-4 w-4 shrink-0 text-velt-text-secondary" aria-hidden="true" />}
                      {entry.icon === 'voice' && <Volume2 className="h-4 w-4 shrink-0 text-velt-accent" aria-hidden="true" />}
                      {entry.icon === 'invite' && <Link2 className="h-4 w-4 shrink-0 text-velt-accent" aria-hidden="true" />}
                      {entry.icon === 'create' && <Plus className="h-4 w-4 shrink-0 text-velt-accent" aria-hidden="true" />}
                      {entry.icon === 'settings' && <Settings className="h-4 w-4 shrink-0 text-velt-text-secondary" aria-hidden="true" />}
                      {(entry.icon === 'member' || entry.icon === 'server') && entry.avatarName && (
                        <Avatar name={entry.avatarName} size={28} src={entry.avatarUrl} decorative />
                      )}
                      <span className="min-w-0 truncate font-semibold text-velt-text-primary">{entry.label}</span>
                      {entry.meta && <span className="truncate text-xs text-velt-text-secondary">{entry.meta}</span>}
                      {entry.live && (
                        <Chip variant="live" size="sm" className="ml-auto">
                          AO VIVO
                        </Chip>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <p className="mt-3 border-t border-velt-border pt-2 font-mono text-[11px] text-velt-text-secondary">
          ↑↓ navega · Enter abre · Tab troca de escopo · Esc fecha
        </p>
      </DialogContent>
    </Dialog>
  );
}
