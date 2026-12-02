// client/src/components/layout/MainContentArea.tsx
import { Suspense, lazy } from 'react';
import type { ReactNode } from 'react';
import { Hash, LoaderCircle, Plus, Ticket } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Channel, ServerSummary } from '../../types/api';
import { Button } from '../ui/Button';
import { VeltLogo } from '../ui/VeltLogo';

const ChatWindow = lazy(() =>
  import('../chat/ChatWindow').then((mod) => ({ default: mod.ChatWindow })),
);

export interface MainContentAreaProps {
  /** Servidor selecionado (null = nenhum). */
  server: ServerSummary | null;
  /** Canal selecionado (null = nenhum). */
  channel: Channel | null;
  /** Há servidores na conta? Muda a mensagem de boas-vindas. */
  hasServers: boolean;
  onCreateServer: () => void;
  /**
   * Conteúdo de um canal de voz: o lobby antes de entrar e, depois, a sala com
   * a grade de vídeo (VideoGrid). Quem chama monta, porque a chamada vive no App.
   */
  voice: ReactNode;
}

function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <main className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="velt-cut velt-cut-outline flex h-16 w-16 items-center justify-center bg-velt-bg-secondary text-velt-accent [--velt-cut:12px] [--velt-cut-edge:var(--velt-border)]">
        {icon}
      </div>
      <h2 className="font-display text-velt-card text-velt-text-primary">{title}</h2>
      <div className="max-w-sm text-velt-body text-velt-text-secondary">{children}</div>
    </main>
  );
}

/**
 * Coluna central. Mostra a tela do canal selecionado: a chamada de vídeo
 * (lobby e VideoGrid) num canal de voz, ou o chat num canal de texto.
 */
export function MainContentArea({ server, channel, hasServers, onCreateServer, voice }: MainContentAreaProps) {
  if (!server) {
    return hasServers ? (
      <EmptyState icon={<VeltLogo variant="glyph" size={30} decorative />} title="Escolha um servidor">
        Selecione um servidor na barra da esquerda ou use <kbd className="rounded bg-velt-border px-1 font-mono text-xs text-velt-text-primary">Ctrl K</kbd>.
      </EmptyState>
    ) : (
      <EmptyState icon={<VeltLogo variant="glyph" size={32} decorative />} title="Crie seu primeiro servidor">
        <p className="mb-5">
          Um servidor reúne seus canais de texto e de voz. Crie um e chame os amigos para uma chamada.
        </p>
        <div className="flex flex-col items-center gap-2.5">
          <Button variant="primary" size="control" shape="cut" onClick={onCreateServer}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Criar servidor
          </Button>
          <Button asChild variant="outline" size="control-sm" shape="cut">
            <Link to="/entrar">
              <Ticket className="h-4 w-4" aria-hidden="true" />
              Tenho um convite
            </Link>
          </Button>
        </div>
      </EmptyState>
    );
  }

  if (!channel) {
    return (
      <EmptyState icon={<Hash className="h-7 w-7" aria-hidden="true" />} title={server.name}>
        Escolha um canal na lista ao lado.
      </EmptyState>
    );
  }

  if (channel.type === 'voice') {
    // overflow-y-auto: o lobby é mais alto que a janela mínima do app.
    return <div className="relative h-full min-h-0 overflow-y-auto">{voice}</div>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-velt-border bg-velt-bg-secondary/60 px-4 backdrop-blur">
        <Hash className="h-5 w-5 text-velt-accent" aria-hidden="true" />
        <h2 className="truncate font-display text-lg font-bold text-velt-text-primary">{channel.name}</h2>
      </header>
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
  );
}
