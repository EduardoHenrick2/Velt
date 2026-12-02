// client/src/components/layout/HomeOverview.tsx
//
// Tela "Início / Agora" (Tela 6 · v4):
// Fichas de sala de voz (01 Voz), cartões de canais de texto (02 Texto),
// faixa de membros online e atalhos para servidores e convites.
import { Hash, Plus, Ticket, UserPlus } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Channel, Member, ServerSummary } from '../../types/api';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { RoomCard } from './RoomCard';

export interface HomeOverviewProps {
  selectedServer: ServerSummary | null;
  servers: ServerSummary[];
  channels: Channel[];
  members: Member[];
  callChannelId: string | null;
  micOn: boolean;
  camOn: boolean;
  canInvite: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onSelectChannel: (channel: Channel) => void;
  onSelectServer: (serverId: string) => void;
  onCreateServer: () => void;
  onInvite?: () => void;
}

function SectionHeading({ num, label }: { num?: string; label: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <h2 className="velt-label flex items-center gap-1.5">
        {num && <span className="text-velt-accent">{num}</span>}
        {label}
      </h2>
      <span className="h-px flex-1 bg-velt-border" aria-hidden="true" />
    </div>
  );
}

export function HomeOverview({
  selectedServer,
  servers,
  channels,
  members,
  callChannelId,
  micOn,
  camOn,
  canInvite,
  onToggleMic,
  onToggleCam,
  onSelectChannel,
  onSelectServer,
  onCreateServer,
  onInvite,
}: HomeOverviewProps) {
  const voiceChannels = channels.filter((c) => c.type === 'voice');
  const textChannels = channels.filter((c) => c.type === 'text');
  const liveCount = voiceChannels.filter((c) => c.id === callChannelId).length;

  return (
    <main className="h-full overflow-y-auto px-4 py-5 sm:px-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="font-display text-velt-screen text-velt-text-primary">Agora</h1>
            <p className="text-velt-support text-velt-text-secondary">
              {selectedServer
                ? `${selectedServer.name} · ${liveCount > 0 ? `${liveCount} sala ao vivo` : `${voiceChannels.length} ${voiceChannels.length === 1 ? 'sala de voz' : 'salas de voz'}`} · ${members.length} online`
                : `${servers.length} ${servers.length === 1 ? 'servidor' : 'servidores'}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canInvite && onInvite && (
              <Button variant="outline" size="control-sm" shape="cut" onClick={onInvite}>
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                Convidar
              </Button>
            )}
            <Button asChild variant="outline" size="control-sm" shape="cut">
              <Link to="/entrar">
                <Ticket className="h-4 w-4" aria-hidden="true" />
                Entrar com convite
              </Link>
            </Button>
          </div>
        </header>

        {selectedServer && (
          <>
            <section aria-label="Salas de voz" className="flex flex-col gap-3">
              <SectionHeading num="01" label="Voz" />
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {voiceChannels.map((ch, idx) => (
                  <RoomCard
                    key={ch.id}
                    index={idx + 1}
                    channelName={ch.name}
                    serverName={selectedServer.name}
                    isLive={ch.id === callChannelId}
                    micOn={micOn}
                    camOn={camOn}
                    onToggleMic={onToggleMic}
                    onToggleCam={onToggleCam}
                    onEnter={() => onSelectChannel(ch)}
                  />
                ))}
                <div className="velt-cut velt-cut-lg velt-cut-outline flex flex-col items-center justify-center gap-3 bg-velt-bg-secondary/70 p-5 text-center [--velt-cut-edge:var(--velt-text-muted)]">
                  <p className="text-velt-support text-velt-text-secondary">Quer abrir outro espaço?</p>
                  <Button variant="outline" size="control-sm" shape="cut" onClick={onCreateServer}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Criar servidor
                  </Button>
                </div>
              </div>
            </section>

            {textChannels.length > 0 && (
              <section aria-label="Canais de texto" className="flex flex-col gap-3">
                <SectionHeading num="02" label="Texto" />
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {textChannels.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => onSelectChannel(ch)}
                      className="velt-cut velt-cut-lg velt-cut-outline flex flex-col gap-1.5 bg-velt-bg-secondary p-4 text-left transition-colors [--velt-cut-edge:var(--velt-border)] hover:[--velt-cut-edge:var(--velt-accent)]"
                    >
                      <span className="flex items-center gap-1.5">
                        <Hash className="h-4 w-4 shrink-0 text-velt-accent" aria-hidden="true" />
                        <span className="truncate font-display text-xl font-bold text-velt-text-primary">{ch.name}</span>
                      </span>
                      <span className="text-velt-support text-velt-text-secondary">
                        Abrir conversas em #{ch.name}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {members.length > 0 && (
              <section aria-label="Online agora" className="flex flex-col gap-3">
                <SectionHeading label="Online agora" />
                <ul className="flex flex-wrap gap-4" role="list">
                  {members.map((m) => (
                    <li key={m.userId} className="flex w-20 flex-col items-center gap-1.5 text-center">
                      <span className="relative flex h-[58px] w-[58px] items-center justify-center rounded-full border-2 border-velt-border p-1">
                        <Avatar name={m.username} size={32} src={m.avatarUrl} className="h-11 w-11 text-sm" decorative />
                        <span
                          className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-velt-bg-primary bg-velt-success"
                          role="img"
                          aria-label="Online"
                        />
                      </span>
                      <span className="w-full truncate text-xs text-velt-text-primary" title={m.username}>
                        {m.username}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        <section aria-label="Seus servidores" className="flex flex-col gap-3">
          <SectionHeading label="Seus servidores" />
          {servers.length === 0 ? (
            <div className="velt-cut velt-cut-lg velt-cut-outline flex flex-col items-center gap-3 bg-velt-bg-secondary p-6 text-center [--velt-cut-edge:var(--velt-border)]">
              <p className="text-sm text-velt-text-secondary">Você ainda não faz parte de nenhum servidor.</p>
              <Button variant="primary" size="control" shape="cut" onClick={onCreateServer}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Criar servidor
              </Button>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {servers.map((srv) => {
                const isSelected = srv.id === selectedServer?.id;
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => onSelectServer(srv.id)}
                    className="velt-cut velt-cut-outline flex items-center gap-3 bg-velt-bg-secondary px-4 py-3 text-left transition-colors [--velt-cut:12px] [--velt-cut-edge:var(--velt-border)] hover:[--velt-cut-edge:var(--velt-accent)]"
                  >
                    <Avatar name={srv.name} size={32} src={srv.iconUrl} decorative />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-velt-text-primary">{srv.name}</span>
                      <span className="block font-mono text-xs text-velt-text-secondary">
                        {isSelected ? 'Selecionado' : 'Abrir servidor'}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
