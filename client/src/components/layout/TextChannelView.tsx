// client/src/components/layout/TextChannelView.tsx
//
// Tela 6 ("Canal de texto") · v4:
// Troca de canal por abas no topo com marcador V, atalho para entrar na sala de voz
// do servidor à direita e coluna de leitura centralizada com compositor em pílula.
import { Suspense, lazy } from 'react';
import { ArrowLeft, Hash, LoaderCircle } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { Channel } from '../../types/api';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';

const ChatWindow = lazy(() =>
  import('../chat/ChatWindow').then((mod) => ({ default: mod.ChatWindow })),
);

export interface TextChannelViewProps {
  channel: Channel;
  textChannels: Channel[];
  primaryVoiceChannel: Channel | null;
  voiceLive: boolean;
  onBackToServer: () => void;
  onSelectTextChannel: (channel: Channel) => void;
  onEnterVoice: (channel: Channel) => void;
}

export function TextChannelView({
  channel,
  textChannels,
  primaryVoiceChannel,
  voiceLive,
  onBackToServer,
  onSelectTextChannel,
  onEnterVoice,
}: TextChannelViewProps) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-3 pb-1 pt-3 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 border-b border-velt-border pb-2.5">
          <button
            type="button"
            onClick={onBackToServer}
            aria-label="Voltar ao servidor"
            className="flex min-h-[36px] items-center gap-1.5 rounded-full border border-velt-border bg-velt-bg-secondary/70 px-3 text-xs font-semibold text-velt-text-secondary transition-colors hover:border-velt-accent hover:text-velt-accent"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Salas
          </button>

          <nav aria-label="Canais de texto" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {textChannels.map((ch) => {
              const active = ch.id === channel.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onSelectTextChannel(ch)}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors',
                    active
                      ? 'velt-v-marker text-velt-accent'
                      : 'border border-velt-border text-velt-text-secondary hover:border-velt-text-muted hover:text-velt-text-primary',
                  )}
                >
                  <Hash className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{ch.name}</span>
                </button>
              );
            })}
          </nav>

          {primaryVoiceChannel && (
            <div className="flex shrink-0 items-center gap-2">
              <Chip variant={voiceLive ? 'live' : 'neutral'} size="sm">
                {primaryVoiceChannel.name}
              </Chip>
              <Button
                variant={voiceLive ? 'primary' : 'outline'}
                size="control-sm"
                shape="cut"
                onClick={() => onEnterVoice(primaryVoiceChannel)}
              >
                {voiceLive ? 'Voltar à sala' : 'Entrar'}
              </Button>
            </div>
          )}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center gap-2 text-sm text-velt-text-secondary" role="status">
              <LoaderCircle className="h-4 w-4 animate-spin text-velt-accent" aria-hidden="true" />
              Carregando chat...
            </div>
          }
        >
          <ChatWindow channel={channel} />
        </Suspense>
      </div>
    </div>
  );
}
