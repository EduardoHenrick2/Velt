// client/src/components/layout/MainContentArea.tsx
import { Suspense, lazy } from 'react';
import type { ReactNode } from 'react';
import { Hash, LoaderCircle, Plus } from 'lucide-react';
import type { Channel, ServerSummary } from '../../types/api';
import { Link } from 'react-router-dom';
import { Button } from '../ui/Button';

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
      <div className="flex h-16 w-16 items-center justify-center rounded-full border border-velt-border bg-velt-bg-secondary text-velt-text-muted">
        {icon}
      </div>
      <h2 className="text-xl font-semibold">{title}</h2>
      <div className="max-w-sm text-sm text-velt-text-secondary">{children}</div>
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
      <EmptyState icon={<Hash className="h-7 w-7" aria-hidden="true" />} title="Escolha um servidor">
        Selecione um servidor na barra da esquerda.
      </EmptyState>
    ) : (
      <EmptyState icon={<Plus className="h-7 w-7" aria-hidden="true" />} title="Crie seu primeiro servidor">
        <p className="mb-4">
          Um servidor reúne seus canais de texto e de voz. Crie um e chame os amigos para uma chamada.
        </p>
        <Button variant="primary" onClick={onCreateServer}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Criar servidor
        </Button>
        <Link to="/entrar" className="mt-3 block text-sm text-velt-text-secondary hover:text-velt-accent">
          Tenho um convite
        </Link>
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
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-velt-border px-4">
        <Hash className="h-5 w-5 text-velt-text-muted" aria-hidden="true" />
        <h2 className="truncate text-base font-semibold">{channel.name}</h2>
      </header>
      <Suspense
        fallback={
          <div className="flex flex-1 items-center justify-center gap-2 text-sm text-velt-text-muted" role="status">
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
            Carregando chat...
          </div>
        }
      >
        <ChatWindow channel={channel} />
      </Suspense>
    </div>
  );
}
