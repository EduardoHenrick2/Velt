// client/src/components/layout/ServerHubView.tsx
//
// Tela 2 + Tela 6 ("Servidor: voz e texto") · v4:
// Sem trilho lateral e sem árvore de canais: cabeçalho do servidor com lista de
// membros online sob demanda, seção "01 Voz" com fichas de sala (entrada direta)
// e seção "02 Texto" com cartões cortados do mesmo peso.
import { useEffect, useRef, useState } from 'react';
import { AudioLines, ChevronDown, Hash, LoaderCircle, Settings, UserPlus } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { Channel, Member, ServerSummary } from '../../types/api';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { MemberList } from './MemberList';
import { RoomCard } from './RoomCard';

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

function SectionRule({ num, label }: { num: string; label: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <h2 className="velt-label flex items-center gap-1.5">
        <span className="text-velt-accent">{num}</span>
        {label}
      </h2>
      <span className="h-px flex-1 bg-velt-border" aria-hidden="true" />
    </div>
  );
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

  return (
    <main className="h-full overflow-y-auto px-4 py-5 sm:px-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        {/* Cabeçalho do servidor (Tela 2 / Tela 6) */}
        <header className="flex flex-wrap items-center gap-4">
          <Avatar name={server.name} size={64} src={server.iconUrl} decorative />
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-[26px] font-bold leading-tight text-velt-text-primary" title={server.name}>
              {server.name}
            </h1>
            <div ref={membersRef} className="relative mt-0.5 inline-flex items-center gap-2 text-sm text-velt-text-secondary">
              <button
                type="button"
                onClick={() => setMembersOpen((v) => !v)}
                aria-expanded={membersOpen}
                aria-haspopup="true"
                className="inline-flex items-center gap-1 underline decoration-velt-text-muted underline-offset-4 transition-colors hover:text-velt-accent hover:decoration-velt-accent"
              >
                <span>{members.length} online</span>
                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', membersOpen && 'rotate-180')} aria-hidden="true" />
              </button>
              {!presenceConnected && <span className="font-mono text-xs text-velt-warning">· reconectando</span>}

              {membersOpen && (
                <div className="velt-glass absolute left-0 top-[calc(100%+8px)] z-40 w-72 rounded-[20px] py-1 shadow-2xl">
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
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenAudioTest && (
              <Button variant="outline" size="control" shape="cut" onClick={onOpenAudioTest}>
                <AudioLines className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Testar áudio</span>
              </Button>
            )}
            {canInvite && onInvite && (
              <Button variant="outline" size="control" shape="cut" onClick={onInvite} aria-label="Convidar pessoas">
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                Convidar
              </Button>
            )}
            <Button
              variant="outline"
              size="control"
              shape="cut"
              onClick={onOpenSettings}
              aria-label="Configurações"
              className="px-3"
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </header>

        {channelsLoading && (
          <p className="flex items-center gap-2 text-sm text-velt-text-secondary" role="status">
            <LoaderCircle className="h-4 w-4 animate-spin text-velt-accent" aria-hidden="true" />
            Carregando canais...
          </p>
        )}

        {channelsError && (
          <p role="alert" className="rounded-sm border border-velt-error/40 bg-velt-error/10 px-4 py-3 text-sm text-velt-error">
            {channelsError}
          </p>
        )}

        {!channelsLoading && !channelsError && (
          <>
            <section aria-label="Canais de voz" className="flex flex-col gap-3">
              <SectionRule num="01" label="Voz" />
              {voiceChannels.length === 0 ? (
                <p className="text-sm text-velt-text-secondary">Este servidor ainda não tem canais de voz.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {voiceChannels.map((ch, idx) => (
                    <RoomCard
                      key={ch.id}
                      index={idx + 1}
                      channelName={ch.name}
                      serverName={server.name}
                      isLive={ch.id === callChannelId}
                      micOn={micOn}
                      camOn={camOn}
                      onToggleMic={onToggleMic}
                      onToggleCam={onToggleCam}
                      onEnter={() => onEnterVoiceDirect(ch)}
                    />
                  ))}
                </div>
              )}
            </section>

            <section aria-label="Canais de texto" className="flex flex-col gap-3">
              <SectionRule num="02" label="Texto" />
              {textChannels.length === 0 ? (
                <p className="text-sm text-velt-text-secondary">Este servidor ainda não tem canais de texto.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {textChannels.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => onOpenTextChannel(ch)}
                      className="velt-cut velt-cut-lg velt-cut-outline flex flex-col gap-2 bg-velt-bg-secondary p-4 text-left transition-colors [--velt-cut-edge:var(--velt-border)] hover:[--velt-cut-edge:var(--velt-accent)]"
                    >
                      <span className="flex items-center gap-2">
                        <Hash className="h-4 w-4 shrink-0 text-velt-accent" aria-hidden="true" />
                        <span className="truncate font-display text-xl font-bold text-velt-text-primary">{ch.name}</span>
                      </span>
                      <span className="text-velt-support text-velt-text-secondary">
                        Abrir conversas em #{ch.name}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
