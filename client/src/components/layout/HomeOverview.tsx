// client/src/components/layout/HomeOverview.tsx
//
// Tela "Início / Agora" (Cyber Ciano):
// Visão geral rápida das salas de voz ativas, canais de texto, pessoas online e seus servidores.
import { ArrowRight, Hash, Plus, Ticket, UserPlus, Users, Volume2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Channel, Member, ServerSummary } from '../../types/api';
import { Avatar } from '../ui/Avatar';
import { RoomCard } from './RoomCard';
import { serverInitials } from './ServerSidebar';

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
  onOpenFriends?: () => void;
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
  onOpenFriends,
}: HomeOverviewProps) {
  const voiceChannels = channels.filter((c) => c.type === 'voice');
  const textChannels = channels.filter((c) => c.type === 'text');
  const liveCount = voiceChannels.filter((c) => c.id === callChannelId).length;

  return (
    <main className="h-full overflow-y-auto p-4 sm:p-5 velt-scroll">
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-velt-text-primary">
              Início
            </h1>
            <p className="mt-0.5 text-xs text-velt-text-secondary">
              {selectedServer
                ? `${selectedServer.name} • ${
                    liveCount > 0
                      ? `${liveCount} sala ao vivo`
                      : `${voiceChannels.length} ${voiceChannels.length === 1 ? 'sala de voz' : 'salas de voz'}`
                  } • ${members.length} online`
                : `${servers.length} ${servers.length === 1 ? 'servidor' : 'servidores'}`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenFriends && (
              <button
                type="button"
                onClick={onOpenFriends}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#22384f] bg-[#0f1b28] px-3 py-2 text-xs font-medium text-velt-text-primary transition hover:border-velt-accent/50 hover:bg-white/5"
              >
                <Users className="h-3.5 w-3.5 text-velt-accent" aria-hidden="true" />
                <span>Amigos</span>
              </button>
            )}
            {canInvite && onInvite && (
              <button
                type="button"
                onClick={onInvite}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#22384f] bg-[#0f1b28] px-3 py-2 text-xs font-medium text-velt-text-primary transition hover:border-velt-accent/50 hover:bg-white/5"
              >
                <UserPlus className="h-3.5 w-3.5 text-velt-accent" aria-hidden="true" />
                <span>Convidar</span>
              </button>
            )}
            <Link
              to="/entrar"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#22384f] bg-[#0f1b28] px-3 py-2 text-xs font-medium text-velt-text-primary transition hover:border-velt-accent/50 hover:bg-white/5"
            >
              <Ticket className="h-3.5 w-3.5 text-velt-accent" aria-hidden="true" />
              <span>Entrar com convite</span>
            </Link>
          </div>
        </header>

        {selectedServer && (
          <>
            <section aria-label="Salas de voz" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-velt-text-primary">
                  <Volume2 className="h-4 w-4 text-velt-accent" aria-hidden="true" />
                  <span>Salas de Voz — {selectedServer.name}</span>
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
                <button
                  type="button"
                  onClick={onCreateServer}
                  className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[#22384f] bg-velt-bg-secondary/60 p-5 text-center transition hover:border-velt-accent/50 hover:bg-velt-bg-secondary"
                >
                  <Plus className="h-5 w-5 text-velt-accent" aria-hidden="true" />
                  <span className="text-xs font-semibold text-velt-text-primary">Criar novo servidor</span>
                  <span className="text-[11px] text-[#8ba1b8]">Abra outro espaço para seus amigos</span>
                </button>
              </div>
            </section>

            {textChannels.length > 0 && (
              <section aria-label="Canais de texto" className="space-y-2.5">
                <h2 className="text-sm font-semibold text-velt-text-primary">Canais de Texto</h2>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {textChannels.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => onSelectChannel(ch)}
                      className="group flex items-center justify-between gap-3 rounded-xl border border-[#172433] bg-velt-bg-secondary p-3 text-left transition hover:border-velt-accent/40"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#132233] text-velt-accent">
                          <Hash className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-velt-text-primary">
                            {ch.name}
                          </div>
                          <div className="truncate text-xs text-[#8ba1b8]">
                            Abrir conversas em #{ch.name}
                          </div>
                        </div>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#6d849b] group-hover:text-velt-accent" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>
            )}

            {members.length > 0 && (
              <section aria-label="Online agora" className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-velt-text-primary">Online agora</h2>
                  {onOpenFriends && (
                    <button
                      type="button"
                      onClick={onOpenFriends}
                      className="text-xs font-medium text-velt-accent hover:underline"
                    >
                      Ver em Amigos →
                    </button>
                  )}
                </div>
                <ul className="flex flex-wrap gap-3" role="list">
                  {members.map((m) => (
                    <li
                      key={m.userId}
                      className="flex items-center gap-2.5 rounded-xl border border-[#172433] bg-velt-bg-secondary px-3 py-2"
                    >
                      <span className="relative shrink-0">
                        <Avatar name={m.username} size={28} src={m.avatarUrl} className="border-velt-bg-secondary" decorative />
                        <span
                          className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-velt-bg-secondary bg-velt-success"
                          role="img"
                          aria-label="Online"
                        />
                      </span>
                      <span className="max-w-[120px] truncate text-xs font-medium text-velt-text-primary" title={m.username}>
                        {m.username}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        <section aria-label="Seus servidores" className="space-y-3">
          <h2 className="text-sm font-semibold text-velt-text-primary">Seus Servidores</h2>
          {servers.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-velt-border bg-velt-bg-secondary p-6 text-center">
              <p className="text-sm text-velt-text-secondary">
                Você ainda não faz parte de nenhum servidor.
              </p>
              <button
                type="button"
                onClick={onCreateServer}
                className="inline-flex items-center gap-1.5 rounded-xl bg-velt-accent px-4 py-2 text-xs font-bold text-[#041016] transition hover:brightness-110"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Criar servidor
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {servers.map((srv) => {
                const isSelected = srv.id === selectedServer?.id;
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => onSelectServer(srv.id)}
                    className="flex items-center gap-3 rounded-xl border border-[#172433] bg-velt-bg-secondary px-3.5 py-3 text-left transition hover:border-velt-accent/40"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#132233] font-mono text-xs font-bold text-velt-accent">
                      {serverInitials(srv.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-velt-text-primary">
                        {srv.name}
                      </span>
                      <span className="block font-mono text-[11px] text-[#8ba1b8]">
                        {isSelected ? 'Hub ativo' : 'Abrir servidor'}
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
