// client/src/components/layout/ServerHubView.tsx
//
// Tela 1 — Hub do Servidor (wireframe Cyber Ciano):
// - Banner hero do servidor (ícone, badge verificado/cargo, membros online clicável, descrição, Convidar)
// - Grid 2 colunas (lg:grid-cols-3):
//   • Esquerda (2 cols): "Salas de Voz" em cards ao vivo + "Canais de Texto" com preview
//   • Direita (1 col): Card destaque "Chamadas P2P de baixa latência" com métricas e CTA rápido
import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  AudioLines,
  CheckCircle2,
  ChevronDown,
  Hash,
  Link2,
  LoaderCircle,
  MessageSquare,
  Play,
  Settings,
  Volume2,
  Zap,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import type { Channel, Member, ServerSummary } from '../../types/api';
import { MemberList } from './MemberList';
import { RoomCard } from './RoomCard';
import { serverInitials } from './ServerSidebar';

export interface ServerHubViewProps {
  server: ServerSummary;
  channels: Channel[];
  channelsLoading: boolean;
  channelsError: string | null;
  members: Member[];
  membersLoading: boolean;
  membersError: string | null;
  currentUserId: string;
  presenceConnected: boolean;
  callChannelId: string | null;
  micOn: boolean;
  camOn: boolean;
  canInvite: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onEnterVoiceDirect: (channel: Channel) => void;
  onOpenTextChannel: (channel: Channel) => void;
  onOpenAudioTest?: () => void;
  onOpenSettings: () => void;
  onInvite?: () => void;
}

export function ServerHubView({
  server,
  channels,
  channelsLoading,
  channelsError,
  members,
  membersLoading,
  membersError,
  currentUserId,
  presenceConnected,
  callChannelId,
  micOn,
  camOn,
  canInvite,
  onToggleMic,
  onToggleCam,
  onEnterVoiceDirect,
  onOpenTextChannel,
  onOpenAudioTest,
  onOpenSettings,
  onInvite,
}: ServerHubViewProps) {
  const [membersOpen, setMembersOpen] = useState(false);
  const membersRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!membersOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!membersRef.current?.contains(e.target as Node)) setMembersOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMembersOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [membersOpen]);

  const voiceChannels = channels.filter((c) => c.type === 'voice');
  const textChannels = channels.filter((c) => c.type === 'text');
  const primaryVoiceChannel = voiceChannels[0] ?? null;
  const currentUserMember = members.find((m) => m.userId === currentUserId);

  return (
    <main className="h-full overflow-y-auto p-4 sm:p-5 velt-scroll">
      <div className="mx-auto flex max-w-6xl flex-col gap-5">
        {/* Banner Hero do Servidor */}
        <header
          className="relative flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#1a2d3f] p-5"
          style={{
            background: 'linear-gradient(125deg, #0c1724 0%, #09131e 55%, #072638 100%)',
          }}
        >
          <div className="flex min-w-0 items-center gap-4">
            {server.iconUrl ? (
              <img
                src={server.iconUrl}
                alt=""
                className="h-14 w-14 shrink-0 rounded-2xl border border-velt-accent/40 object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div
                className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-velt-accent/40 bg-velt-accent/12 font-display text-2xl font-black text-velt-accent"
                aria-hidden="true"
              >
                {serverInitials(server.name)}
              </div>
            )}

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1
                  className="truncate text-xl font-bold tracking-tight text-velt-text-primary"
                  title={server.name}
                >
                  {server.name}
                </h1>
                <span className="inline-flex items-center gap-1 rounded-full bg-velt-accent/16 px-2 py-0.5 text-xs font-medium text-velt-accent">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  {server.role === 'owner' ? 'Seu servidor' : 'Verificado'}
                </span>
              </div>

              <div
                ref={membersRef}
                className="relative mt-1 flex flex-wrap items-center gap-2 text-xs text-velt-text-secondary"
              >
                <span>
                  {voiceChannels.length + textChannels.length}{' '}
                  {voiceChannels.length + textChannels.length === 1 ? 'canal' : 'canais'}
                </span>
                <span aria-hidden="true">•</span>
                <button
                  type="button"
                  onClick={() => setMembersOpen((v) => !v)}
                  aria-expanded={membersOpen}
                  aria-haspopup="true"
                  className="inline-flex items-center gap-1.5 text-[#4ade80] transition-opacity hover:opacity-85"
                >
                  <span className="h-2 w-2 rounded-full bg-velt-success" aria-hidden="true" />
                  <span>Online agora: {members.length}</span>
                  <ChevronDown
                    className={cn('h-3 w-3 transition-transform', membersOpen && 'rotate-180')}
                    aria-hidden="true"
                  />
                </button>
                {!presenceConnected && (
                  <span className="font-mono text-[11px] text-velt-warning">• reconectando</span>
                )}

                {membersOpen && (
                  <div className="velt-glass absolute left-0 top-[calc(100%+8px)] z-40 w-72 rounded-2xl border border-[#1a2d3f] py-1 shadow-2xl">
                    <MemberList
                      members={members}
                      isLoading={membersLoading}
                      error={membersError}
                      currentUserId={currentUserId}
                      stale={!presenceConnected}
                    />
                  </div>
                )}
              </div>

              <p className="mt-1 text-xs text-[#7e97b0]">
                Salas de voz P2P em baixa latência e canais de texto em tempo real.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenAudioTest && (
              <button
                type="button"
                onClick={onOpenAudioTest}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#22384f] bg-[#0f1b28] px-3 py-2 text-xs font-medium text-velt-text-primary transition hover:border-velt-accent/50 hover:bg-white/5"
              >
                <AudioLines className="h-3.5 w-3.5 text-velt-accent" aria-hidden="true" />
                <span className="hidden sm:inline">Testar áudio</span>
              </button>
            )}
            {canInvite && onInvite && (
              <button
                type="button"
                onClick={onInvite}
                aria-label="Convidar pessoas"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#22384f] bg-[#0f1b28] px-3.5 py-2 text-xs font-medium text-velt-text-primary transition hover:border-velt-accent/50 hover:bg-white/5"
              >
                <Link2 className="h-3.5 w-3.5 text-velt-accent" aria-hidden="true" />
                <span>Convidar</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Configurações"
              title="Configurações"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[#22384f] bg-[#0f1b28] text-velt-text-secondary transition hover:border-velt-accent/50 hover:text-velt-text-primary"
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </header>

        {channelsLoading && (
          <p className="flex items-center gap-2 text-sm text-velt-text-secondary" role="status">
            <LoaderCircle className="h-4 w-4 animate-spin text-velt-accent" aria-hidden="true" />
            Carregando canais...
          </p>
        )}

        {channelsError && (
          <p
            role="alert"
            className="rounded-xl border border-velt-error/40 bg-velt-error/10 px-4 py-3 text-sm text-velt-error"
          >
            {channelsError}
          </p>
        )}

        {!channelsLoading && !channelsError && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {/* Coluna Esquerda (2/3): Salas de Voz + Canais de Texto */}
            <div className="space-y-5 lg:col-span-2">
              {/* Salas de Voz */}
              <section aria-label="Salas de Voz" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-velt-text-primary">
                    <Volume2 className="h-4 w-4 text-velt-accent" aria-hidden="true" />
                    <span>Salas de Voz</span>
                  </h2>
                  <span className="inline-flex items-center gap-1.5 text-xs text-[#4ade80]">
                    <span className="h-2 w-2 rounded-full bg-velt-success" aria-hidden="true" />
                    {members.length} online
                  </span>
                </div>

                {voiceChannels.length === 0 ? (
                  <div className="rounded-2xl border border-velt-border bg-velt-bg-secondary p-5 text-sm text-velt-text-secondary">
                    Este servidor ainda não tem salas de voz.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {voiceChannels.map((ch, idx) => {
                      const isLive = ch.id === callChannelId;
                      const participants = isLive
                        ? currentUserMember
                          ? [{ name: currentUserMember.username, avatarUrl: currentUserMember.avatarUrl }]
                          : [{ name: 'Você' }]
                        : [];

                      return (
                        <RoomCard
                          key={ch.id}
                          index={idx + 1}
                          channelName={ch.name}
                          serverName={server.name}
                          isLive={isLive}
                          participants={participants}
                          micOn={micOn}
                          camOn={camOn}
                          onToggleMic={onToggleMic}
                          onToggleCam={onToggleCam}
                          onEnter={() => onEnterVoiceDirect(ch)}
                        />
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Canais de Texto */}
              <section aria-label="Canais de Texto" className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-velt-text-primary">
                    <MessageSquare className="h-4 w-4 text-velt-accent" aria-hidden="true" />
                    <span>Canais de Texto</span>
                  </h2>
                  <span className="text-xs text-[#4ade80]">
                    • {textChannels.length} {textChannels.length === 1 ? 'ativo' : 'ativos'}
                  </span>
                </div>

                {textChannels.length === 0 ? (
                  <div className="rounded-2xl border border-velt-border bg-velt-bg-secondary p-5 text-sm text-velt-text-secondary">
                    Este servidor ainda não tem canais de texto.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {textChannels.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => onOpenTextChannel(ch)}
                        className="group flex w-full items-center justify-between gap-3 rounded-xl border border-[#172433] bg-velt-bg-secondary p-3 text-left transition-colors hover:border-velt-accent/40"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#132233] text-sm font-bold text-velt-accent"
                            aria-hidden="true"
                          >
                            <Hash className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold text-velt-text-primary">
                              {ch.name}
                            </div>
                            <div className="truncate text-xs text-[#8ba1b8]">
                              Abrir conversas e histórico em #{ch.name}
                            </div>
                          </div>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-[#6d849b] transition-colors group-hover:text-velt-accent">
                          <span className="hidden sm:inline">Abrir</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Coluna Direita (1/3): Card Destaque P2P */}
            <aside
              aria-label="Destaque P2P de baixa latência"
              className="flex flex-col justify-between gap-5 rounded-2xl border border-[#182b3d] p-5"
              style={{
                background: 'linear-gradient(180deg, #0c1926 0%, #08111a 100%)',
              }}
            >
              <div className="space-y-3">
                <div
                  className="flex h-11 w-11 items-center justify-center rounded-2xl bg-velt-accent/14 text-velt-accent"
                  aria-hidden="true"
                >
                  <Zap className="h-5 w-5" />
                </div>

                <h3 className="text-base font-bold leading-snug text-velt-text-primary">
                  Chamadas P2P de baixa latência
                </h3>

                <p className="text-xs leading-relaxed text-[#8ba1b8]">
                  Conexão direta entre amigos sem servidor de mídia no meio. Compartilhe tela em{' '}
                  <strong className="text-velt-text-primary">1080p60 a 8 Mbps</strong> consumindo
                  menos de 50 MB de RAM.
                </p>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="rounded-xl border border-[#162535] bg-[#0b141e] p-2.5">
                    <div className="text-[11px] text-[#6d849b]">Latência média</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-[#4ade80]">18–24 ms</div>
                  </div>
                  <div className="rounded-xl border border-[#162535] bg-[#0b141e] p-2.5">
                    <div className="text-[11px] text-[#6d849b]">Stream</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-velt-accent">1080p60</div>
                  </div>
                </div>
              </div>

              {primaryVoiceChannel ? (
                <button
                  type="button"
                  onClick={() => onEnterVoiceDirect(primaryVoiceChannel)}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-velt-accent py-2.5 text-xs font-bold text-[#041016] transition hover:brightness-110"
                >
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>
                    {callChannelId === primaryVoiceChannel.id
                      ? `Voltar para ${primaryVoiceChannel.name}`
                      : `Entrar em ${primaryVoiceChannel.name}`}
                  </span>
                </button>
              ) : (
                <div className="rounded-xl border border-velt-border bg-[#0b141e] px-3 py-2.5 text-center text-xs text-velt-text-secondary">
                  Nenhuma sala de voz disponível
                </div>
              )}
            </aside>
          </div>
        )}
      </div>
    </main>
  );
}
