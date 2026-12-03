// client/src/components/layout/ServerHubView.tsx
//
// Tela 1 — Hub do Servidor (wireframe Cyber Ciano):
// - Banner hero do servidor (ícone, badge verificado/cargo, membros online clicável, descrição, Convidar)
// - Grid 2 colunas (lg:grid-cols-3):
//   • Esquerda (2 cols): "Salas de Voz" + "Salas de Contexto Dinâmico" + "Canais de Texto"
//   • Direita (1 col): Card destaque "Chamadas P2P de baixa latência" com métricas e CTA rápido
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowRight,
  AudioLines,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock,
  Code2,
  ExternalLink,
  Gamepad2,
  Hash,
  Link2,
  LoaderCircle,
  MessageSquare,
  Music,
  Pin,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Utensils,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  detectTopicFromMessages,
  isRoomMatchingTags,
  useContextRooms,
  useProfileEngine,
} from '../../swarm';
import type { ContextRoom, ContextRoomIconKey } from '../../swarm';
import type { Channel, Member, ServerSummary } from '../../types/api';
import { Avatar } from '../ui/Avatar';
import { MemberList } from './MemberList';
import { RoomCard } from './RoomCard';
import { serverInitials } from './ServerSidebar';

const CONTEXT_ROOM_ICONS: Record<ContextRoomIconKey, typeof Code2> = {
  code: Code2,
  utensils: Utensils,
  gamepad: Gamepad2,
  music: Music,
  sparkles: Sparkles,
  book: BookOpen,
};

const QUICK_CONTEXT_TOPICS = [
  'React Hooks',
  'Planejamento Jantar',
  'Jogatina / Squad',
  'Rust & Systems',
  'Música & Chill',
  'Design & UI',
  'Estudos & Leitura',
] as const;

function formatCountdownMmSs(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value.trim());
}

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

  const { profile } = useProfileEngine();
  const {
    activeRooms,
    archivedRooms,
    archivedCount,
    spawnContextRoom,
    morphRoomTopic,
    touchRoomActivity,
    joinContextRoom,
    archiveExpiredRooms,
    archiveRoom,
  } = useContextRooms(server.id, members, profile.tags);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [spawnOpen, setSpawnOpen] = useState(false);
  const [spawnText, setSpawnText] = useState('');
  const [morphingRoomId, setMorphingRoomId] = useState<string | null>(null);
  const [morphText, setMorphText] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const memberById = useMemo(() => {
    const map = new Map<string, { userId: string; username: string; avatarUrl: string | null }>();
    for (const member of members) {
      map.set(member.userId, member);
    }
    if (currentUserId && !map.has(currentUserId)) {
      map.set(currentUserId, {
        userId: currentUserId,
        username: 'Você',
        avatarUrl: null,
      });
    }
    return map;
  }, [members, currentUserId]);

  useEffect(() => {
    if (activeRooms.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (activeRooms.some((room) => now >= room.expiresAt)) {
        archiveExpiredRooms(now);
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [activeRooms, archiveExpiredRooms]);

  const handleSpawnContextRoom = (rawInput: string): void => {
    const clean = rawInput.trim();
    if (!clean) return;
    const detected = detectTopicFromMessages([{ content: clean }]);
    const hasUrl = /https?:\/\//i.test(clean);
    const useDetectedTitle = detected.confidence >= 0.6 && (clean.length > 28 || hasUrl);
    spawnContextRoom({
      serverId: server.id,
      topic: useDetectedTitle ? detected.topic : clean.slice(0, 80),
      title: useDetectedTitle ? detected.title : clean.slice(0, 80),
      iconKey: detected.iconKey,
      keywords: detected.keywords,
      pinnedNotes: detected.pinnedNotes,
      messages: [{ content: clean }],
      creatorUserId: currentUserId,
    });
    setNowMs(Date.now());
    setSpawnText('');
    setSpawnOpen(false);
  };

  const handleEnterContextRoom = (room: ContextRoom): void => {
    joinContextRoom(room.id, currentUserId);
    setNowMs(Date.now());
    if (primaryVoiceChannel) {
      onEnterVoiceDirect(primaryVoiceChannel);
    }
  };

  const handleMorphRoom = (roomId: string, rawTopic: string): void => {
    const clean = rawTopic.trim();
    if (!clean) return;
    morphRoomTopic(roomId, clean);
    setNowMs(Date.now());
    setMorphText('');
    setMorphingRoomId(null);
  };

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

              {/* Salas de Contexto Dinâmico (Feature 1) */}
              <section aria-label="Salas de Contexto Dinâmico" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-velt-text-primary">
                      <Sparkles className="h-4 w-4 text-velt-accent" aria-hidden="true" />
                      <span>Salas de Contexto Dinâmico</span>
                    </h2>
                    <span className="rounded-full border border-[#1a2d3f] bg-[#0c1622] px-2 py-0.5 font-mono text-[11px] text-[#8ba1b8]">
                      {activeRooms.length} {activeRooms.length === 1 ? 'ativa' : 'ativas'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {archivedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowArchived((v) => !v)}
                        aria-expanded={showArchived}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#1f3144] bg-[#0c1520] px-2.5 py-1.5 text-xs font-medium text-[#9db2c7] transition hover:border-velt-accent/40 hover:text-velt-text-primary"
                      >
                        <Archive className="h-3.5 w-3.5 text-[#7e97b0]" aria-hidden="true" />
                        <span>Arquivadas ({archivedCount})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSpawnOpen((v) => !v)}
                      aria-expanded={spawnOpen}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-velt-accent/40 bg-velt-accent/12 px-3 py-1.5 text-xs font-semibold text-velt-accent transition hover:bg-velt-accent/20"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Nova Sala Efêmera</span>
                    </button>
                  </div>
                </div>

                {spawnOpen && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSpawnContextRoom(spawnText);
                    }}
                    className="space-y-2.5 rounded-2xl border border-velt-accent/35 bg-[#0a1623] p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`context-spawn-${server.id}`}
                        className="text-xs font-semibold text-velt-text-primary"
                      >
                        Criar sala efêmera por tema, conversa ou link
                      </label>
                      <button
                        type="button"
                        onClick={() => setSpawnOpen(false)}
                        aria-label="Fechar formulário de nova sala efêmera"
                        className="rounded-lg p-1 text-[#6d849b] transition hover:text-velt-text-primary"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        id={`context-spawn-${server.id}`}
                        type="text"
                        value={spawnText}
                        onChange={(e) => setSpawnText(e.target.value)}
                        placeholder="Ex: React Hooks, Planejamento Jantar, https://..."
                        className="min-w-0 flex-1 rounded-xl border border-[#1d3043] bg-[#070f18] px-3 py-2 text-xs text-velt-text-primary placeholder:text-[#5c7288] focus:border-velt-accent focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!spawnText.trim()}
                        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-velt-accent px-4 py-2 text-xs font-bold text-[#041016] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Criar Sala</span>
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-[#6d849b]">Sugestões rápidas:</span>
                      {QUICK_CONTEXT_TOPICS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => handleSpawnContextRoom(preset)}
                          className="rounded-full border border-[#1d3043] bg-[#0e1a28] px-2.5 py-0.5 text-[11px] font-medium text-[#9db2c7] transition hover:border-velt-accent/50 hover:text-velt-accent"
                        >
                          + {preset}
                        </button>
                      ))}
                    </div>
                  </form>
                )}

                {activeRooms.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[#1f3347] bg-[#0a131d]/70 p-4 text-xs text-[#8ba1b8]">
                    <p>
                      Nenhuma sala efêmera ativa no momento. Crie uma acima ou converse nos canais de texto — o
                      Swarm detecta tópicos automaticamente e arquiva após <strong className="text-velt-text-primary">10 min</strong> de
                      inatividade.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {activeRooms.map((room) => (
                      <ContextRoomCard
                        key={room.id}
                        room={room}
                        nowMs={nowMs}
                        currentUserId={currentUserId}
                        profileTags={profile.tags}
                        memberById={memberById}
                        hasVoiceChannel={primaryVoiceChannel !== null}
                        isMorphOpen={morphingRoomId === room.id}
                        morphText={morphingRoomId === room.id ? morphText : ''}
                        onMorphTextChange={setMorphText}
                        onToggleMorph={() => {
                          setMorphingRoomId((curr) => (curr === room.id ? null : room.id));
                          setMorphText('');
                        }}
                        onApplyMorph={(topic) => handleMorphRoom(room.id, topic)}
                        onEnter={() => handleEnterContextRoom(room)}
                        onArchive={() => {
                          archiveRoom(room.id);
                          if (morphingRoomId === room.id) setMorphingRoomId(null);
                        }}
                      />
                    ))}
                  </div>
                )}

                {showArchived && archivedRooms.length > 0 && (
                  <div className="space-y-2 rounded-2xl border border-[#19293a] bg-[#081019] p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#9db2c7]">
                        Salas arquivadas ({archivedRooms.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowArchived(false)}
                        className="text-[11px] text-[#6d849b] hover:text-velt-text-primary"
                      >
                        Ocultar
                      </button>
                    </div>
                    <div className="space-y-2">
                      {archivedRooms.map((room) => {
                        const Icon = CONTEXT_ROOM_ICONS[room.iconKey] ?? Sparkles;
                        return (
                          <div
                            key={room.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#162433] bg-[#0c1520] px-3 py-2"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#132233] text-[#7e97b0]">
                                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                              </span>
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-velt-text-primary">
                                  {room.title}
                                </div>
                                {room.keywords.length > 0 && (
                                  <div className="truncate text-[11px] text-[#6d849b]">
                                    {room.keywords.slice(0, 3).map((kw) => `#${kw}`).join(' ')}
                                  </div>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                touchRoomActivity(room.id);
                                setNowMs(Date.now());
                              }}
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-velt-accent/35 bg-velt-accent/10 px-2.5 py-1 text-[11px] font-semibold text-velt-accent transition hover:bg-velt-accent/20"
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              <span>Restaurar</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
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

interface ContextRoomMemberSummary {
  userId: string;
  username: string;
  avatarUrl: string | null;
}

interface ContextRoomCardProps {
  room: ContextRoom;
  nowMs: number;
  currentUserId: string;
  profileTags: readonly string[];
  memberById: Map<string, ContextRoomMemberSummary>;
  hasVoiceChannel: boolean;
  isMorphOpen: boolean;
  morphText: string;
  onMorphTextChange: (value: string) => void;
  onToggleMorph: () => void;
  onApplyMorph: (topic: string) => void;
  onEnter: () => void;
  onArchive: () => void;
}

function ContextRoomCard({
  room,
  nowMs,
  currentUserId,
  profileTags,
  memberById,
  hasVoiceChannel,
  isMorphOpen,
  morphText,
  onMorphTextChange,
  onToggleMorph,
  onApplyMorph,
  onEnter,
  onArchive,
}: ContextRoomCardProps) {
  const Icon = CONTEXT_ROOM_ICONS[room.iconKey] ?? Sparkles;
  const remainingMs = Math.max(0, room.expiresAt - nowMs);
  const expiringSoon = remainingMs <= 120_000;
  const matchesProfile = isRoomMatchingTags(room, profileTags);
  const isUserActive = room.activeParticipantIds.includes(currentUserId);

  const orderedParticipantIds = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const id of [...room.activeParticipantIds, ...room.interestedUserIds]) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      list.push(id);
    }
    return list;
  }, [room.activeParticipantIds, room.interestedUserIds]);

  const resolvedMembers = orderedParticipantIds
    .map((id) => ({
      id,
      active: room.activeParticipantIds.includes(id),
      member: memberById.get(id) ?? {
        userId: id,
        username: id === currentUserId ? 'Você' : id.slice(0, 8),
        avatarUrl: null,
      },
    }));
  const visibleMembers = resolvedMembers.slice(0, 4);
  const extraMembers = Math.max(0, resolvedMembers.length - visibleMembers.length);

  const morphSuggestions = QUICK_CONTEXT_TOPICS.filter((t) => t !== room.topic).slice(0, 4);

  return (
    <article
      aria-label={`Sala de contexto ${room.title}`}
      className="flex flex-col justify-between gap-3 rounded-2xl border border-[#1d3347] bg-gradient-to-br from-[#0b1824] to-[#09121b] p-4 shadow-[0_0_24px_rgba(6,214,240,0.06)] transition hover:border-velt-accent/50"
    >
      <div className="space-y-2.5">
        {/* Topo: ícone temático, título, match e contador 10-min MM:SS */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-velt-accent/35 bg-velt-accent/12 text-velt-accent"
              aria-hidden="true"
            >
              <Icon className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="truncate text-sm font-semibold text-velt-text-primary" title={room.title}>
                  {room.title}
                </h3>
                {matchesProfile && (
                  <span className="rounded-full border border-velt-accent/40 bg-velt-accent/12 px-1.5 py-0.5 text-[10px] font-semibold text-velt-accent">
                    Match perfil
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#7e97b0]">
                {room.activeParticipantIds.length > 0
                  ? `${room.activeParticipantIds.length} ${room.activeParticipantIds.length === 1 ? 'ativo na sala' : 'ativos na sala'}`
                  : 'Sala efêmera automática'}
              </p>
            </div>
          </div>

          <span
            title="Tempo restante antes do auto-arquivamento por inatividade"
            aria-label={`Auto-arquiva em ${formatCountdownMmSs(remainingMs)}`}
            className={cn(
              'inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[11px] font-semibold',
              expiringSoon
                ? 'border-velt-warning/45 bg-velt-warning/10 text-velt-warning'
                : 'border-[#1d374c] bg-[#0d1d2b] text-velt-accent',
            )}
          >
            <Clock className="h-3 w-3" aria-hidden="true" />
            <span>{formatCountdownMmSs(remainingMs)}</span>
          </span>
        </div>

        {/* Keywords detectadas */}
        {room.keywords.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {room.keywords.slice(0, 4).map((kw) => (
              <span
                key={kw}
                className="rounded-full border border-[#1a2c3e] bg-[#0e1a27] px-2 py-0.5 text-[11px] text-[#9db2c7]"
              >
                #{kw}
              </span>
            ))}
          </div>
        )}

        {/* Avatares dos membros interessados / participantes */}
        {visibleMembers.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {visibleMembers.map(({ id, active, member }) => (
              <span
                key={id}
                className={cn(
                  'inline-flex max-w-full items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2 text-[11px]',
                  active
                    ? 'border-[#22c55e]/40 bg-[#0d2218] text-[#bbf7d0]'
                    : 'border-[#192b3d] bg-[#0d1722] text-[#9db2c7]',
                )}
              >
                <Avatar
                  name={member.username}
                  src={member.avatarUrl}
                  size={24}
                  decorative
                  className="h-5 w-5 border border-[#0b1824]"
                />
                <span className="max-w-[96px] truncate">{member.username}</span>
                {active && <span className="h-1.5 w-1.5 rounded-full bg-velt-success" aria-hidden="true" />}
              </span>
            ))}
            {extraMembers > 0 && (
              <span className="rounded-full border border-[#192b3d] bg-[#0d1722] px-2 py-0.5 font-mono text-[11px] text-[#7e97b0]">
                +{extraMembers}
              </span>
            )}
          </div>
        )}

        {/* Notas fixadas e links extraídos */}
        {room.pinnedNotes.length > 0 && (
          <div className="space-y-1 rounded-xl border border-[#162738] bg-[#08111a] p-2.5">
            <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#6d849b]">
              <Pin className="h-3 w-3 text-velt-accent" aria-hidden="true" />
              <span>Notas & Links Fixados</span>
            </div>
            <ul className="space-y-1">
              {room.pinnedNotes.slice(0, 3).map((note) => (
                <li key={note} className="min-w-0 text-[11px]">
                  {isHttpUrl(note) ? (
                    <a
                      href={note}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="inline-flex max-w-full items-center gap-1 truncate text-velt-accent hover:underline"
                    >
                      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{note}</span>
                    </a>
                  ) : (
                    <code className="block truncate rounded bg-[#0e1a27] px-1.5 py-0.5 font-mono text-[11px] text-[#cfe2f2]">
                      {note}
                    </code>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Inline Morph (Mudar tema) */}
      {isMorphOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onApplyMorph(morphText);
          }}
          className="space-y-2 rounded-xl border border-velt-accent/30 bg-[#08121c] p-2.5"
        >
          <div className="flex gap-1.5">
            <input
              type="text"
              value={morphText}
              onChange={(e) => onMorphTextChange(e.target.value)}
              placeholder="Novo tema (ex: Planejamento Jantar)"
              aria-label={`Novo tema para ${room.title}`}
              className="min-w-0 flex-1 rounded-lg border border-[#1d3043] bg-[#070d14] px-2.5 py-1.5 text-xs text-velt-text-primary placeholder:text-[#5c7288] focus:border-velt-accent focus:outline-none"
            />
            <button
              type="submit"
              disabled={!morphText.trim()}
              className="shrink-0 rounded-lg bg-velt-accent px-2.5 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110 disabled:opacity-45"
            >
              Aplicar
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {morphSuggestions.map((topic) => (
              <button
                key={topic}
                type="button"
                onClick={() => onApplyMorph(topic)}
                className="rounded-full border border-[#1d3043] bg-[#0d1926] px-2 py-0.5 text-[10px] font-medium text-[#9db2c7] transition hover:border-velt-accent/50 hover:text-velt-accent"
              >
                {topic}
              </button>
            ))}
          </div>
        </form>
      )}

      {/* Ações do card */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={onEnter}
          className="inline-flex items-center gap-1.5 rounded-xl bg-velt-accent px-3.5 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110"
        >
          <Play className="h-3 w-3 fill-current" aria-hidden="true" />
          <span>
            {hasVoiceChannel ? (isUserActive ? 'Voltar à call' : 'Entrar') : isUserActive ? 'Na sala' : 'Entrar'}
          </span>
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleMorph}
            aria-expanded={isMorphOpen}
            className={cn(
              'inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition',
              isMorphOpen
                ? 'border-velt-accent/60 bg-velt-accent/15 text-velt-accent'
                : 'border-[#203448] bg-[#0f1b28] text-[#9db2c7] hover:border-velt-accent/40 hover:text-velt-text-primary',
            )}
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>Mudar tema</span>
          </button>

          <button
            type="button"
            onClick={onArchive}
            aria-label={`Arquivar sala ${room.title}`}
            className="inline-flex items-center gap-1 rounded-xl border border-[#203448] bg-[#0f1b28] px-2.5 py-1.5 text-xs font-medium text-[#8ba1b8] transition hover:border-velt-warning/40 hover:text-velt-warning"
          >
            <Archive className="h-3 w-3" aria-hidden="true" />
            <span>Arquivar</span>
          </button>
        </div>
      </div>
    </article>
  );
}
