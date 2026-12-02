// client/src/components/layout/ServerSidebar.tsx
import { LoaderCircle, Plus } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { ServerSummary } from '../../types/api';
import { Tooltip, TooltipProvider } from '../ui/Tooltip';

export interface ServerSidebarProps {
  servers: ServerSummary[];
  selectedServerId: string | null;
  /** Servidor com chamada de voz em andamento (ganha um indicador). */
  callServerId?: string | null;
  isLoading: boolean;
  onSelect: (serverId: string) => void;
  onCreate: () => void;
}

/** Sigla de até duas letras do nome do servidor. */
export function serverInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  // Espalhar em array respeita emojis e acentos compostos (não parte um par substituto).
  const first = [...words[0]];
  const letters = words.length > 1 ? `${first[0]}${[...words[1]][0]}` : first.slice(0, 2).join('');
  return letters.toUpperCase();
}

/** Coluna da esquerda: um ícone por servidor e o botão de criar. */
export function ServerSidebar({
  servers,
  selectedServerId,
  callServerId = null,
  isLoading,
  onSelect,
  onCreate,
}: ServerSidebarProps) {
  return (
    <TooltipProvider delayDuration={200}>
      <nav
        aria-label="Servidores"
        className="flex w-16 shrink-0 flex-col items-center gap-2 overflow-y-auto border-r border-velt-border bg-velt-bg-primary py-3"
      >
        <span className="mb-1 select-none text-xl font-semibold tracking-tight" aria-hidden="true">
          V<span className="text-velt-accent">.</span>
        </span>
        <div className="mx-auto h-px w-8 bg-velt-border" aria-hidden="true" />

        {isLoading && (
          <LoaderCircle className="mt-2 h-5 w-5 animate-spin text-velt-text-muted" aria-label="Carregando servidores" />
        )}

        <ul className="flex flex-col items-center gap-2">
          {servers.map((server) => {
            const selected = server.id === selectedServerId;
            return (
              <li key={server.id} className="relative flex items-center">
                {/* Barra de seleção, como no Discord. */}
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute -left-3 w-1 rounded-r-full bg-velt-accent transition-all duration-150',
                    selected ? 'h-8' : 'h-0',
                  )}
                />
                <Tooltip content={server.name} side="right">
                  <button
                    type="button"
                    onClick={() => onSelect(server.id)}
                    aria-label={server.name}
                    aria-current={selected ? 'page' : undefined}
                    className={cn(
                      'relative flex h-12 w-12 items-center justify-center rounded-xl border bg-velt-bg-secondary text-sm font-semibold',
                      'transition-all duration-150 motion-reduce:transition-none',
                      selected
                        ? 'border-velt-accent text-velt-accent shadow-glow'
                        : 'border-velt-border text-velt-text-secondary hover:border-velt-accent hover:text-velt-accent',
                    )}
                  >
                    {serverInitials(server.name)}
                    {callServerId === server.id && (
                      <span
                        className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-velt-bg-primary bg-velt-success"
                        role="img"
                        aria-label="Chamada em andamento"
                      />
                    )}
                  </button>
                </Tooltip>
              </li>
            );
          })}
        </ul>

        <Tooltip content="Criar servidor" side="right">
          <button
            type="button"
            onClick={onCreate}
            aria-label="Criar servidor"
            className="flex h-12 w-12 items-center justify-center rounded-xl border border-dashed border-velt-border text-velt-accent transition-all duration-150 hover:border-velt-accent hover:shadow-glow motion-reduce:transition-none"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
          </button>
        </Tooltip>
      </nav>
    </TooltipProvider>
  );
}
