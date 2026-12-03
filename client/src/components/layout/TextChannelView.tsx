// client/src/components/layout/TextChannelView.tsx
//
// Tela 4 ("Canal de Texto do Servidor") — Cyber Ciano wireframe:
// - Topbar limpa (#0a1017) com voltar ao Hub, ícone do servidor + "# canal", controles do Co-Piloto / Escudo, online count e busca.
// - Mini-sidebar contextual (#090e15) com CANAIS DE TEXTO (pílula ciano + ponto) e CANAIS DE VOZ (AO VIVO laranja + 1-click join).
// - Faixa inteligente do Swarm (Hot Topic efêmero, TL;DR colapsável/fixável, Mediação de Conflitos, Onboarding Inteligente).
// - Feed de mensagens em tempo real (WebSocket + paginação + Markdown + Escudo de Conteúdo) com banner flutuante de voz AO VIVO
//   logo acima do compositor arredondado (#0c141f + botão enviar ciano).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, UIEvent } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ChevronDown,
  Compass,
  Download,
  FileText,
  Hash,
  LoaderCircle,
  MessageSquareDashed,
  PhoneCall,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  SendHorizontal,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useVeltChannelMessages } from '../../hooks/useVeltChannelMessages';
import { useVeltChatSocket } from '../../hooks/useVeltChatSocket';
import { ApiError, api } from '../../services/api';
import { cn } from '../../lib/utils';
import { LOAD_OLDER_PX, isNearBottom } from '../../services/channelChat';
import type { ChatSocketStatus } from '../../services/chatSocket';
import {
  evaluateContentShield,
  useCommunityCopilot,
  useContextRooms,
  useProfileEngine,
} from '../../swarm';
import type { OnboardingRecommendation } from '../../swarm';
import type { Channel, Member, ServerSummary } from '../../types/api';
import { CHAT_LIMITS } from '../../types/channelChat';
import { ChannelMessageItem, PendingMessageItem } from '../chat/ChannelMessageItem';
import { Button } from '../ui/Button';
import { Tooltip } from '../ui/Tooltip';
import { TOOLTIPS } from '../../copy/tooltips';
import {
  createTemporaryRoomFor,
  joinedTemporaryRoom,
  onlineInServerCount,
  SUMMARY_COPY,
  temporaryRoomCreated,
} from '../../copy/labels';
import { ERRORS } from '../../copy/errors';
import { textChannelEmpty } from '../../copy/emptyStates';

// Textos do "Exportar conversa" (T38): provisórios, aguardam o ux-writer movê-los para copy/.
const EXPORT_COPY = {
  button: 'Exportar conversa',
  tooltip: 'Baixar o histórico deste canal (arquivo JSON)',
  exporting: 'Exportando…',
  failed: 'Não foi possível exportar a conversa. Tente de novo em instantes.',
} as const;

export interface TextChannelViewProps {
  channel: Channel;
  textChannels: Channel[];
  primaryVoiceChannel: Channel | null;
  voiceLive: boolean;
  onBackToServer: () => void;
  onSelectTextChannel: (channel: Channel) => void;
  onEnterVoice: (channel: Channel) => void;
  /** Dados opcionais do servidor para exibir ícone/inicial no cabeçalho. */
  server?: ServerSummary | null;
  /** Lista completa de canais de voz do servidor (fallback para primaryVoiceChannel). */
  voiceChannels?: Channel[];
  /** ID do canal de voz em chamada ativa (fallback para voiceLive + primaryVoiceChannel). */
  callChannelId?: string | null;
  /** Quantidade de membros online no servidor. */
  onlineCount?: number;
  /** Quantidade de participantes na sala de voz ao vivo (para o banner flutuante). */
  voiceParticipantCount?: number;
  /** Atalho opcional para abrir a busca rápida (Ctrl+K). */
  onOpenSearch?: () => void;
  /** Lista opcional de membros online para enriquecer salas de contexto dinâmico. */
  members?: Member[];
  /** Atalho opcional para abrir configurações (ex.: ajustar gatilhos do Escudo de Conteúdo). */
  onOpenSettings?: () => void;
}

const TOAST_MS = 6_000;
const COMPOSER_MAX_HEIGHT_PX = 160;
const COUNTER_FROM = 1_800;

export function TextChannelView(props: TextChannelViewProps) {
  const serverKey = props.server?.id ?? props.channel.serverId;
  const [dismissedOnboardingByServer, setDismissedOnboardingByServer] = useState<
    Record<string, boolean>
  >({});
  const [tldrPinned, setTldrPinned] = useState(false);

  return (
    <TextChannelWorkspace
      key={props.channel.id}
      {...props}
      onboardingDismissed={Boolean(dismissedOnboardingByServer[serverKey])}
      onDismissOnboarding={() =>
        setDismissedOnboardingByServer((curr) => ({ ...curr, [serverKey]: true }))
      }
      tldrPinned={tldrPinned}
      onToggleTldrPinned={() => setTldrPinned((v) => !v)}
    />
  );
}

interface TextChannelWorkspaceProps extends TextChannelViewProps {
  onboardingDismissed: boolean;
  onDismissOnboarding: () => void;
  tldrPinned: boolean;
  onToggleTldrPinned: () => void;
}

function TextChannelWorkspace({
  channel,
  textChannels,
  primaryVoiceChannel,
  voiceLive,
  onBackToServer,
  onSelectTextChannel,
  onEnterVoice,
  server = null,
  voiceChannels,
  callChannelId = null,
  onlineCount,
  voiceParticipantCount,
  onOpenSearch,
  members = [],
  onOpenSettings,
  onboardingDismissed,
  onDismissOnboarding,
  tldrPinned,
  onToggleTldrPinned,
}: TextChannelWorkspaceProps) {
  const { user, token } = useAuth();
  const { socket, status: socketStatus } = useVeltChatSocket(token);
  const { profile, updateContentShield } = useProfileEngine();

  const serverId = server?.id ?? channel.serverId;

  const effectiveVoiceChannels: Channel[] =
    voiceChannels && voiceChannels.length > 0
      ? voiceChannels
      : primaryVoiceChannel
        ? [primaryVoiceChannel]
        : [];

  const activeVoiceId =
    callChannelId ?? (voiceLive && primaryVoiceChannel ? primaryVoiceChannel.id : null);

  const liveVoiceChannel: Channel | null =
    (activeVoiceId
      ? effectiveVoiceChannels.find((vc) => vc.id === activeVoiceId) ?? primaryVoiceChannel
      : null) ??
    (voiceParticipantCount && voiceParticipantCount > 0
      ? primaryVoiceChannel ?? effectiveVoiceChannels[0] ?? null
      : null);

  // Quem está na sala ao vivo, segundo o voice_state (App: occupantsFor). Sem número fixo.
  const liveCount = voiceParticipantCount ?? 0;
  const serverInitial = (server?.name?.trim()[0] ?? 'V').toUpperCase();

  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const toastCounter = useRef(0);
  const notify = useCallback((text: string): void => {
    toastCounter.current += 1;
    setToast({ id: toastCounter.current, text });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Exportar conversa (T38): baixa o histórico inteiro como JSON.
  const [exporting, setExporting] = useState(false);
  const exportConversation = useCallback(async (): Promise<void> => {
    if (!token || exporting) return;
    setExporting(true);
    try {
      const { blob, filename } = await api.exportChannelMessages(token, channel.id);
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(href), 10_000);
    } catch (error) {
      notify(error instanceof ApiError && error.status === 429 ? error.message : EXPORT_COPY.failed);
    } finally {
      setExporting(false);
    }
  }, [token, exporting, channel.id, notify]);

  const chat = useVeltChannelMessages(channel.id, socket, notify);
  const { messages } = chat;

  const contextRooms = useContextRooms(serverId, members, profile.tags);
  const {
    activeRooms,
    spawnContextRoom,
    morphRoomTopic,
    joinContextRoom,
    suggestTopicFromMessages,
  } = contextRooms;

  const copilotMessages = useMemo(
    () =>
      messages.map((m) => ({
        id: m.id,
        authorName: m.author.username,
        content: m.content,
        createdAt: m.createdAt,
      })),
    [messages],
  );

  const { friction, tldr, onboarding } = useCommunityCopilot({
    messages: copilotMessages,
    channelName: channel.name,
    username: user?.username ?? 'Você',
    tags: profile.tags,
    textChannels,
    voiceChannels: effectiveVoiceChannels,
    activeContextRooms: activeRooms,
  });

  const recentTopicMessages = useMemo(
    () =>
      messages.slice(-16).map((m) => ({
        content: m.content,
        authorName: m.author.username,
      })),
    [messages],
  );

  const hotTopic = useMemo(
    () => suggestTopicFromMessages(recentTopicMessages),
    [recentTopicMessages, suggestTopicFromMessages],
  );

  const showHotTopicPill =
    (messages.length >= 2 || hotTopic.confidence >= 0.5) && hotTopic.topic !== 'Conversa Geral';

  const protectedMessagesCount = useMemo(() => {
    if (!profile.contentShield.enabled) return 0;
    let count = 0;
    for (const msg of messages) {
      if (evaluateContentShield(msg.content, profile.contentShield).shielded) {
        count += 1;
      }
    }
    return count;
  }, [messages, profile.contentShield]);

  // UI states for Co-Pilot, mobile channel list, & Content Shield header popover
  const [mobileChannelsOpen, setMobileChannelsOpen] = useState(false);
  const [tldrOpen, setTldrOpen] = useState(tldrPinned);
  const [dismissedFrictionKey, setDismissedFrictionKey] = useState('');
  const [dismissedTopicKey, setDismissedTopicKey] = useState('');
  const [shieldPopoverOpen, setShieldPopoverOpen] = useState(false);
  const [newKeyword, setNewKeyword] = useState('');
  const shieldPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (tldrPinned) setTldrOpen(true);
  }, [tldrPinned]);

  useEffect(() => {
    if (!shieldPopoverOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!shieldPopoverRef.current?.contains(event.target as Node)) {
        setShieldPopoverOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setShieldPopoverOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [shieldPopoverOpen]);

  const frictionKey = friction.flaggedMessageIds.join(',');
  const showFrictionBanner = friction.detected && frictionKey !== dismissedFrictionKey;
  const activeContextRoom = activeRooms[0] ?? null;
  const showTldrCard = tldrOpen || (tldrPinned && tldr !== null);

  const handleOpenMediationCall = (): void => {
    const mediationRoom = spawnContextRoom({
      serverId,
      topic: `Mediação Privada • #${channel.name}`,
      title: `Mediação Privada (#${channel.name})`,
      iconKey: 'sparkles',
      keywords: ['mediação', 'resolução', channel.name],
      creatorUserId: user?.id,
      pinnedNotes:
        friction.authors.length > 0 ? [`Participantes: ${friction.authors.join(', ')}`] : [],
    });
    if (user?.id) {
      joinContextRoom(mediationRoom.id, user.id);
    }
    const voiceTarget = primaryVoiceChannel ?? effectiveVoiceChannels[0] ?? null;
    if (voiceTarget) {
      onEnterVoice(voiceTarget);
    } else {
      notify(`Sala de mediação "${mediationRoom.title}" criada no Hub do servidor.`);
    }
    setDismissedFrictionKey(frictionKey);
  };

  const handleHotTopicAction = (): void => {
    if (!activeContextRoom) {
      const created = spawnContextRoom({
        serverId,
        topic: hotTopic.topic,
        title: hotTopic.title,
        iconKey: hotTopic.iconKey,
        keywords: hotTopic.keywords,
        pinnedNotes: hotTopic.pinnedNotes,
        messages: recentTopicMessages,
        creatorUserId: user?.id,
      });
      notify(temporaryRoomCreated(created.title));
      return;
    }

    if (activeContextRoom.topic !== hotTopic.topic) {
      const morphed = morphRoomTopic(activeContextRoom.id, recentTopicMessages);
      if (morphed) {
        notify(`Sala ativa adaptada para "${morphed.title}".`);
      }
      return;
    }

    if (user?.id) {
      joinContextRoom(activeContextRoom.id, user.id);
    }
    if (primaryVoiceChannel) {
      onEnterVoice(primaryVoiceChannel);
    } else {
      notify(joinedTemporaryRoom(activeContextRoom.title));
    }
  };

  const handleOnboardingRecommendation = (rec: OnboardingRecommendation): void => {
    if (rec.kind === 'text_channel') {
      const target = textChannels.find((c) => c.id === rec.targetId);
      if (target && target.id !== channel.id) {
        onSelectTextChannel(target);
      }
      return;
    }
    if (rec.kind === 'voice_channel') {
      const target = effectiveVoiceChannels.find((c) => c.id === rec.targetId);
      if (target) onEnterVoice(target);
      return;
    }
    if (rec.kind === 'context_room') {
      if (user?.id) {
        joinContextRoom(rec.targetId, user.id);
      }
      if (primaryVoiceChannel) {
        onEnterVoice(primaryVoiceChannel);
      } else {
        notify(joinedTemporaryRoom(rec.label));
      }
    }
  };

  const handleAddShieldKeyword = (): void => {
    const clean = newKeyword.trim();
    if (!clean) return;
    const existing = profile.contentShield.mutedKeywords;
    if (!existing.some((kw) => kw.toLowerCase() === clean.toLowerCase())) {
      updateContentShield({ mutedKeywords: [...existing, clean] });
    }
    setNewKeyword('');
  };

  const handleRemoveShieldKeyword = (keyword: string): void => {
    updateContentShield({
      mutedKeywords: profile.contentShield.mutedKeywords.filter((kw) => kw !== keyword),
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#070b10] text-[#e6f1f8]">
      {/* Topbar do Canal */}
      <header className="relative z-20 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[#15212e] bg-[#0a1017] px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Tooltip content={TOOLTIPS.backToServer}>
            <button
              type="button"
              onClick={onBackToServer}
              aria-label={TOOLTIPS.backToServer}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[#8ba1b8] transition-colors hover:bg-white/5 hover:text-[#e6f1f8]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Hub</span>
            </button>
          </Tooltip>

          <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[#e6f1f8]">
            {server?.iconUrl ? (
              <img
                src={server.iconUrl}
                alt=""
                aria-hidden="true"
                className="h-6 w-6 shrink-0 rounded-md object-cover"
              />
            ) : (
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#06d6f0]/15 text-xs font-bold text-[#06d6f0]"
                aria-hidden="true"
              >
                {serverInitial}
              </span>
            )}
            <span className="flex min-w-0 items-center gap-1 truncate">
              <Hash className="h-4 w-4 shrink-0 text-[#06d6f0]" aria-hidden="true" />
              <span className="truncate">{channel.name}</span>
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5 text-xs text-[#8ba1b8]">
          {/* Toggle TL;DR gerado pelo Swarm */}
          <button
            type="button"
            onClick={() => setTldrOpen((open) => !open)}
            aria-expanded={showTldrCard}
            title={
              tldr
                ? SUMMARY_COPY.toggle
                : SUMMARY_COPY.unavailable
            }
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition',
              showTldrCard
                ? 'border-[#06d6f0]/60 bg-[#06d6f0]/15 text-[#06d6f0]'
                : 'border-[#1d3043] bg-[#0e1926] text-[#9db2c7] hover:border-[#06d6f0]/40 hover:text-[#e6f1f8]',
            )}
          >
            <FileText className="h-3.5 w-3.5 text-[#06d6f0]" aria-hidden="true" />
            <span>{SUMMARY_COPY.button}</span>
            {tldrPinned && <Pin className="h-3 w-3 text-[#06d6f0]" aria-hidden="true" />}
          </button>

          {/* Badge do Escudo de Conteúdo ativo */}
          {profile.contentShield.enabled && (
            <div ref={shieldPopoverRef} className="relative">
              <button
                type="button"
                onClick={() => setShieldPopoverOpen((v) => !v)}
                aria-expanded={shieldPopoverOpen}
                aria-haspopup="true"
                title="Escudo de Conteúdo ativo — clique para ajustar gatilhos"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#06d6f0]/40 bg-[#0a1d2b] px-2.5 py-1 text-[11px] font-semibold text-[#7fe7f6] transition hover:border-[#06d6f0] hover:text-[#e6f1f8]"
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#06d6f0]" aria-hidden="true" />
                <span className="hidden sm:inline">Escudo</span>
                {protectedMessagesCount > 0 && (
                  <span className="rounded-full bg-[#06d6f0]/20 px-1.5 py-0.5 font-mono text-[10px] text-[#06d6f0]">
                    {protectedMessagesCount}
                  </span>
                )}
              </button>

              {shieldPopoverOpen && (
                <div
                  role="dialog"
                  aria-label="Ajustes rápidos do Escudo de Conteúdo"
                  className="velt-glass absolute right-0 top-[calc(100%+8px)] z-40 w-72 max-w-[calc(100vw-24px)] space-y-3 rounded-2xl border border-[#1a2d3f] bg-[#0a131d]/95 p-3.5 shadow-2xl"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#e6f1f8]">
                      <ShieldCheck className="h-4 w-4 text-[#06d6f0]" aria-hidden="true" />
                      <span>Escudo de Conteúdo</span>
                    </div>
                    <Tooltip content={TOOLTIPS.closeShieldPanel}>
                      <button
                        type="button"
                        onClick={() => setShieldPopoverOpen(false)}
                        aria-label={TOOLTIPS.closeShieldPanel}
                        className="rounded-md p-0.5 text-[#6d849b] hover:text-[#e6f1f8]"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </Tooltip>
                  </div>

                  <div className="space-y-2 text-xs">
                    <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[#172839] bg-[#0c1723] px-2.5 py-2">
                      <span className="text-[#cfe2f2]">Ocultar spoilers (||texto||)</span>
                      <input
                        type="checkbox"
                        checked={profile.contentShield.hideSpoilers}
                        onChange={(e) =>
                          updateContentShield({ hideSpoilers: e.target.checked })
                        }
                        className="accent-[#06d6f0]"
                      />
                    </label>
                    <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[#172839] bg-[#0c1723] px-2.5 py-2">
                      <span className="text-[#cfe2f2]">Termos técnicos avançados</span>
                      <input
                        type="checkbox"
                        checked={profile.contentShield.blurUnknownTechnicalTerms}
                        onChange={(e) =>
                          updateContentShield({ blurUnknownTechnicalTerms: e.target.checked })
                        }
                        className="accent-[#06d6f0]"
                      />
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-[#8ba1b8]">
                      Gatilhos / palavras filtradas
                    </span>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={newKeyword}
                        onChange={(e) => setNewKeyword(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddShieldKeyword();
                          }
                        }}
                        placeholder="Adicionar palavra..."
                        aria-label="Adicionar palavra ao Escudo de Conteúdo"
                        className="min-w-0 flex-1 rounded-lg border border-[#1d3043] bg-[#070d14] px-2.5 py-1 text-xs text-[#e6f1f8] placeholder:text-[#5c7288] focus:border-[#06d6f0] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleAddShieldKeyword}
                        disabled={!newKeyword.trim()}
                        className="shrink-0 rounded-lg bg-[#06d6f0] px-2.5 py-1 text-xs font-bold text-[#041016] disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                    {profile.contentShield.mutedKeywords.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {profile.contentShield.mutedKeywords.map((kw) => (
                          <button
                            key={kw}
                            type="button"
                            onClick={() => handleRemoveShieldKeyword(kw)}
                            title={`Remover "${kw}"`}
                            className="inline-flex items-center gap-1 rounded-full border border-[#1f3448] bg-[#0e1b29] px-2 py-0.5 text-[11px] text-[#9db2c7] hover:border-velt-error/50 hover:text-velt-error"
                          >
                            <span>{kw}</span>
                            <X className="h-2.5 w-2.5" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        setShieldPopoverOpen(false);
                        onOpenSettings();
                      }}
                      className="w-full rounded-xl border border-[#1f3448] bg-[#0e1a28] py-1.5 text-center text-[11px] font-semibold text-[#06d6f0] transition hover:border-[#06d6f0]/50"
                    >
                      Ajustar em Privacidade & Segurança
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {typeof onlineCount === 'number' && (
            <span className="hidden md:inline-flex items-center gap-1.5 text-[#4ade80]">
              <span className="h-2 w-2 rounded-full bg-[#22c55e]" aria-hidden="true" />
              <span>{onlineInServerCount(onlineCount)}</span>
            </span>
          )}
          <Tooltip content={EXPORT_COPY.tooltip}>
            <button
              type="button"
              onClick={() => void exportConversation()}
              disabled={exporting || !token}
              aria-label={exporting ? EXPORT_COPY.exporting : EXPORT_COPY.button}
              aria-busy={exporting}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8ba1b8] transition-colors hover:bg-white/5 hover:text-[#e6f1f8] disabled:opacity-50"
            >
              {exporting ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </Tooltip>
          {onOpenSearch && (
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Buscar mensagens e canais"
              title="Buscar (Ctrl+K)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8ba1b8] transition-colors hover:bg-white/5 hover:text-[#e6f1f8]"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      {/* Corpo: Mini-Sidebar Contextual + Área do Chat */}
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        {/* Mini-Sidebar Contextual de Canais do Servidor */}
        <aside
          aria-label="Canais do servidor"
          className="w-full shrink-0 border-b border-[#15212e] bg-[#090e15] sm:w-56 sm:overflow-y-auto sm:border-b-0 sm:border-r sm:p-3"
        >
          <div className="flex items-center justify-between gap-2 px-3 py-2 sm:hidden">
            <span className="min-w-0 truncate text-xs font-medium text-[#9db2c7]">
              #{channel.name}{' '}
              <span className="text-[#5c7288]">
                • {textChannels.length} texto / {effectiveVoiceChannels.length} voz
              </span>
            </span>
            <button
              type="button"
              onClick={() => setMobileChannelsOpen((open) => !open)}
              aria-expanded={mobileChannelsOpen}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#1a2c3e] bg-[#0e1824] px-2.5 py-1 text-[11px] font-semibold text-[#06d6f0] transition hover:border-[#06d6f0]/50"
            >
              <span>Canais</span>
              <ChevronDown
                className={cn('h-3 w-3 transition-transform', mobileChannelsOpen && 'rotate-180')}
                aria-hidden="true"
              />
            </button>
          </div>

          <div
            className={cn(
              mobileChannelsOpen
                ? 'max-h-36 space-y-3 overflow-y-auto px-3 pb-2.5 velt-scroll'
                : 'hidden',
              'sm:block sm:max-h-none sm:space-y-4 sm:overflow-visible sm:p-0',
            )}
          >
            <nav aria-label="Canais de texto">
              <h2 className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-[#5c7288]">
                Canais de Texto
              </h2>
              <ul className="space-y-1">
                {textChannels.map((ch) => {
                  const active = ch.id === channel.id;
                  return (
                    <li key={ch.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setMobileChannelsOpen(false);
                          onSelectTextChannel(ch);
                        }}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors',
                          active
                            ? 'bg-[#06d6f0]/[0.12] text-[#06d6f0]'
                            : 'text-[#9db2c7] hover:bg-white/5 hover:text-[#e6f1f8]',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <Hash
                            className={cn(
                              'h-3.5 w-3.5 shrink-0',
                              active ? 'text-[#06d6f0]' : 'text-[#5c7288]',
                            )}
                            aria-hidden="true"
                          />
                          <span className="truncate">{ch.name}</span>
                        </span>
                        {active && (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#06d6f0]"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>

            {effectiveVoiceChannels.length > 0 && (
              <div className="border-t border-[#15212e] pt-3">
                <h2 className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-[#5c7288]">
                  Canais de Voz
                </h2>
                <ul className="space-y-1">
                  {effectiveVoiceChannels.map((vc) => {
                    const isLive = liveVoiceChannel?.id === vc.id || activeVoiceId === vc.id;
                    return (
                      <li key={vc.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setMobileChannelsOpen(false);
                            onEnterVoice(vc);
                          }}
                          className={cn(
                            'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors',
                            isLive
                              ? 'bg-[#0c1926] text-[#e6f1f8] ring-1 ring-[#06d6f0]/20 hover:bg-[#102233]'
                              : 'text-[#8ba1b8] hover:bg-white/5 hover:text-[#e6f1f8]',
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <Volume2
                              className={cn(
                                'h-3.5 w-3.5 shrink-0',
                                isLive ? 'text-[#06d6f0]' : 'text-[#5c7288]',
                              )}
                              aria-hidden="true"
                            />
                            <span className="truncate">{vc.name}</span>
                          </span>
                          {isLive && (
                            <span className="shrink-0 rounded bg-[#f97316] px-1.5 py-0.5 text-[10px] font-bold leading-none text-[#090e15]">
                              AO VIVO
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        </aside>

        {/* Área do Chat + Co-Piloto / Contexto + Banner Flutuante de Voz + Compositor */}
        <ChannelChatArea
          channel={channel}
          chat={chat}
          connection={socketStatus}
          liveVoiceChannel={liveVoiceChannel}
          liveVoiceCount={liveCount}
          onEnterVoice={onEnterVoice}
          toast={toast}
          onDismissToast={() => setToast(null)}
          contentShield={profile.contentShield}
          hotTopic={hotTopic}
          showHotTopicPill={showHotTopicPill && dismissedTopicKey !== hotTopic.topic}
          activeContextRoomTopic={activeContextRoom?.topic ?? null}
          activeContextRoomTitle={activeContextRoom?.title ?? null}
          onHotTopicAction={handleHotTopicAction}
          onDismissHotTopic={() => setDismissedTopicKey(hotTopic.topic)}
          showFrictionBanner={showFrictionBanner}
          frictionSuggestion={friction.suggestion}
          onOpenMediationCall={handleOpenMediationCall}
          onDismissFriction={() => setDismissedFrictionKey(frictionKey)}
          showTldrCard={showTldrCard}
          tldr={tldr}
          tldrPinned={tldrPinned}
          onToggleTldrPinned={onToggleTldrPinned}
          onCloseTldr={() => {
            if (tldrPinned) onToggleTldrPinned();
            setTldrOpen(false);
          }}
          onboarding={!onboardingDismissed ? onboarding : null}
          currentChannelId={channel.id}
          onSelectRecommendation={handleOnboardingRecommendation}
          onDismissOnboarding={onDismissOnboarding}
        />
      </div>
    </div>
  );
}

interface ChannelChatAreaProps {
  channel: Channel;
  chat: ReturnType<typeof useVeltChannelMessages>;
  connection: ChatSocketStatus;
  liveVoiceChannel: Channel | null;
  liveVoiceCount: number;
  onEnterVoice: (channel: Channel) => void;
  toast: { id: number; text: string } | null;
  onDismissToast: () => void;
  contentShield: ReturnType<typeof useProfileEngine>['profile']['contentShield'];
  hotTopic: ReturnType<ReturnType<typeof useContextRooms>['suggestTopicFromMessages']>;
  showHotTopicPill: boolean;
  activeContextRoomTopic: string | null;
  activeContextRoomTitle: string | null;
  onHotTopicAction: () => void;
  onDismissHotTopic: () => void;
  showFrictionBanner: boolean;
  frictionSuggestion: string;
  onOpenMediationCall: () => void;
  onDismissFriction: () => void;
  showTldrCard: boolean;
  tldr: ReturnType<typeof useCommunityCopilot>['tldr'];
  tldrPinned: boolean;
  onToggleTldrPinned: () => void;
  onCloseTldr: () => void;
  onboarding: ReturnType<typeof useCommunityCopilot>['onboarding'] | null;
  currentChannelId: string;
  onSelectRecommendation: (rec: OnboardingRecommendation) => void;
  onDismissOnboarding: () => void;
}

function ChannelChatArea({
  channel,
  chat,
  connection,
  liveVoiceChannel,
  liveVoiceCount,
  onEnterVoice,
  toast,
  onDismissToast,
  contentShield,
  hotTopic,
  showHotTopicPill,
  activeContextRoomTopic,
  activeContextRoomTitle,
  onHotTopicAction,
  onDismissHotTopic,
  showFrictionBanner,
  frictionSuggestion,
  onOpenMediationCall,
  onDismissFriction,
  showTldrCard,
  tldr,
  tldrPinned,
  onToggleTldrPinned,
  onCloseTldr,
  onboarding,
  currentChannelId,
  onSelectRecommendation,
  onDismissOnboarding,
}: ChannelChatAreaProps) {
  const { user } = useAuth();
  const { messages, pending, status, hasMore, loadingOlder, olderError, loadOlder } = chat;

  // ---- Scroll ---------------------------------------------------------------
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const previous = useRef<{ first: string | null; last: string | null; height: number }>({
    first: null,
    last: null,
    height: 0,
  });
  const [atBottom, setAtBottom] = useState(true);
  const [unread, setUnread] = useState(0);

  const firstKey = messages[0]?.id ?? pending[0]?.localId ?? null;
  const lastPending = pending[pending.length - 1];
  const lastMessage = messages[messages.length - 1];
  const lastKey = lastPending?.localId ?? lastMessage?.id ?? null;
  const lastIsMine =
    lastPending !== undefined || (lastMessage !== undefined && lastMessage.userId === user?.id);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const before = previous.current;
    const prepended =
      before.first !== null && firstKey !== before.first && lastKey === before.last;
    if (prepended) {
      el.scrollTop += el.scrollHeight - before.height;
    } else if (lastKey !== before.last) {
      if (before.last === null || stickToBottom.current || lastIsMine) {
        el.scrollTop = el.scrollHeight;
        setUnread(0);
      } else {
        setUnread((count) => count + 1);
      }
    }
    previous.current = { first: firstKey, last: lastKey, height: el.scrollHeight };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstKey, lastKey]);

  const scrollToBottom = useCallback((): void => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'auto'
        : 'smooth',
    });
  }, []);

  const handleScroll = (event: UIEvent<HTMLDivElement>): void => {
    const el = event.currentTarget;
    const near = isNearBottom(el);
    stickToBottom.current = near;
    setAtBottom((current) => (current === near ? current : near));
    if (near) setUnread(0);
    if (el.scrollTop < LOAD_OLDER_PX) loadOlder();
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || status !== 'ready' || !hasMore || loadingOlder || olderError) return;
    if (el.scrollHeight <= el.clientHeight + LOAD_OLDER_PX) loadOlder();
  }, [status, hasMore, loadingOlder, olderError, messages.length, loadOlder]);

  // ---- Composer -------------------------------------------------------------
  const [text, setText] = useState('');
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const length = [...text].length;
  const tooLong = length > CHAT_LIMITS.messageMax;
  const canSend = text.trim() !== '' && !tooLong;

  useLayoutEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_HEIGHT_PX)}px`;
  }, [text]);

  useEffect(() => {
    if (status === 'ready') composerRef.current?.focus();
  }, [status]);

  const submit = (): void => {
    if (!canSend) return;
    chat.send(text);
    setText('');
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  const composerId = `chat-composer-${channel.id}`;
  const empty = messages.length === 0 && pending.length === 0;
  const hasSwarmPanels =
    showHotTopicPill || showFrictionBanner || showTldrCard || onboarding !== null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-[#070b10]">
      <ConnectionBanner status={connection} />

      {toast && (
        <div
          role="alert"
          className="absolute inset-x-4 top-3 z-10 mx-auto flex w-max max-w-full animate-fade-in items-start gap-2 rounded-xl border border-[#06d6f0]/35 bg-[#0c131d] px-3 py-2 text-xs text-[#e6f1f8] shadow-lg motion-reduce:animate-none"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#06d6f0]" aria-hidden="true" />
          <span className="min-w-0 break-words">{toast.text}</span>
          <Tooltip content={TOOLTIPS.dismissToast}>
            <button
              type="button"
              onClick={onDismissToast}
              aria-label={TOOLTIPS.dismissToast}
              className="shrink-0 rounded-sm text-[#6d849b] transition-colors hover:text-[#e6f1f8]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      )}

      {/* Faixa Inteligente do Swarm (Features 1 & 2) */}
      {hasSwarmPanels && (
        <div className="max-h-[62%] shrink-0 space-y-1.5 overflow-y-auto border-b border-[#13202d] bg-[#080e16]/95 px-3 py-2 sm:max-h-[46%] sm:space-y-2 sm:px-4 sm:py-2.5 velt-scroll">
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-1.5 sm:gap-2">
            {/* Sugestão de Sala Efêmera por Tópico Quente (Feature 1) */}
            {showHotTopicPill && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#06d6f0]/30 bg-[#0b1824] px-2.5 py-1.5 sm:px-3">
                <div className="flex min-w-0 items-center gap-2 text-xs text-[#cfe2f2]">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#06d6f0]" aria-hidden="true" />
                  <span className="truncate">
                    Tópico detectado no chat:{' '}
                    <strong className="text-[#e6f1f8]">{hotTopic.title}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onHotTopicAction}
                    className="inline-flex items-center gap-1 rounded-full bg-[#06d6f0]/16 px-2.5 py-1 text-[11px] font-semibold text-[#06d6f0] transition hover:bg-[#06d6f0]/25"
                  >
                    {!activeContextRoomTopic ? (
                      <>
                        <Plus className="h-3 w-3" aria-hidden="true" />
                        <span>{createTemporaryRoomFor(hotTopic.title)}</span>
                      </>
                    ) : activeContextRoomTopic !== hotTopic.topic ? (
                      <>
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        <span>Renomear sala ativa para {hotTopic.title}</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                        <span>Entrar na sala {activeContextRoomTitle ?? hotTopic.title}</span>
                      </>
                    )}
                  </button>
                  <Tooltip content={TOOLTIPS.dismissRoomSuggestion}>
                    <button
                      type="button"
                      onClick={onDismissHotTopic}
                      aria-label={TOOLTIPS.dismissRoomSuggestion}
                      className="rounded-md p-1 text-[#6d849b] transition hover:text-[#e6f1f8]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
              </div>
            )}

            {/* Mediação de Conflitos (Feature 2) */}
            {showFrictionBanner && (
              <div
                role="region"
                aria-label="Mediação de Conflitos do Co-Piloto"
                className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-400/40 bg-gradient-to-r from-[#1a160c] via-[#101c28] to-[#0b1926] px-3 py-2 sm:gap-3 sm:px-3.5 sm:py-2.5"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-xs font-semibold text-[#fef3c7]">
                    Ei pessoal, percebi que o debate esquentou. Que tal movermos isso para uma call privada para resolver?
                  </p>
                  {frictionSuggestion && (
                    <p className="text-[11px] text-[#cbd5e1]">{frictionSuggestion}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenMediationCall}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#06d6f0] px-3 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110"
                  >
                    <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Abrir call de mediação</span>
                  </button>
                  <Tooltip content={TOOLTIPS.dismissCallSuggestion}>
                    <button
                      type="button"
                      onClick={onDismissFriction}
                      aria-label={TOOLTIPS.dismissCallSuggestion}
                      className="rounded-lg p-1 text-[#9db2c7] transition hover:bg-white/5 hover:text-[#e6f1f8]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
              </div>
            )}

            {/* Curadoria Automática — TL;DR gerado pelo Swarm (Feature 2) */}
            {showTldrCard && (
              <section
                aria-label={SUMMARY_COPY.title}
                className="space-y-1.5 rounded-xl border border-[#06d6f0]/35 bg-[#0a1622] p-2.5 sm:space-y-2 sm:p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#06d6f0]">
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{SUMMARY_COPY.title}</span>
                    {tldr && (
                      <span className="rounded-full bg-[#06d6f0]/12 px-2 py-0.5 font-mono text-[10px] text-[#7fe7f6]">
                        {tldr.messageCount} msgs
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {tldr && (
                      <button
                        type="button"
                        onClick={onToggleTldrPinned}
                        aria-pressed={tldrPinned}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition',
                          tldrPinned
                            ? 'border-[#06d6f0]/50 bg-[#06d6f0]/15 text-[#06d6f0]'
                            : 'border-[#1d3043] bg-[#0d1926] text-[#9db2c7] hover:text-[#e6f1f8]',
                        )}
                      >
                        {tldrPinned ? (
                          <>
                            <PinOff className="h-3 w-3" aria-hidden="true" />
                            <span>Desafixar</span>
                          </>
                        ) : (
                          <>
                            <Pin className="h-3 w-3" aria-hidden="true" />
                            <span>Fixar</span>
                          </>
                        )}
                      </button>
                    )}
                    <Tooltip content={TOOLTIPS.hideSummary}>
                      <button
                        type="button"
                        onClick={onCloseTldr}
                        aria-label={TOOLTIPS.hideSummary}
                        className="rounded-lg p-1 text-[#6d849b] transition hover:text-[#e6f1f8]"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </Tooltip>
                  </div>
                </div>

                {tldr ? (
                  <>
                    <p className="text-xs leading-relaxed text-[#dceaf5]">{tldr.summaryLine}</p>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {tldr.keyTopics.map((topic) => (
                        <span
                          key={topic}
                          className="rounded-full border border-[#06d6f0]/30 bg-[#0d2030] px-2 py-0.5 font-medium text-[#7fe7f6]"
                        >
                          {topic}
                        </span>
                      ))}
                      {tldr.participants.slice(0, 4).map((person) => (
                        <span
                          key={person}
                          className="rounded-full border border-[#1a2d3f] bg-[#0d1722] px-2 py-0.5 text-[#9db2c7]"
                        >
                          @{person}
                        </span>
                      ))}
                      <span className="rounded-full border border-[#1a2d3f] bg-[#0b141e] px-2 py-0.5 font-mono text-[#8ba1b8]">
                        {tldr.linksCount} {tldr.linksCount === 1 ? 'link' : 'links'} • {tldr.questionCount}{' '}
                        {tldr.questionCount === 1 ? 'pergunta' : 'perguntas'}
                      </span>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-[#8ba1b8]">
                    {SUMMARY_COPY.needsMessages}
                  </p>
                )}
              </section>
            )}

            {/* Onboarding Inteligente (Feature 2) */}
            {onboarding && (
              <section
                aria-label="Onboarding Inteligente"
                className="space-y-1.5 rounded-xl border border-[#1b3348] bg-gradient-to-r from-[#0a1623] to-[#09121c] p-2.5 sm:space-y-2 sm:p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#06d6f0]">
                        <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{onboarding.greeting}</span>
                      </span>
                      <span className="text-xs font-medium text-[#e6f1f8]">
                        {onboarding.headline}
                      </span>
                      {onboarding.matchedTags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full border border-[#06d6f0]/35 bg-[#06d6f0]/10 px-2 py-0.5 text-[10px] font-semibold text-[#7fe7f6]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                    <p className="text-[11px] text-[#9db2c7]">{onboarding.summary}</p>
                  </div>
                  <Tooltip content={TOOLTIPS.dismissTips}>
                    <button
                      type="button"
                      onClick={onDismissOnboarding}
                      aria-label={TOOLTIPS.dismissTips}
                      className="shrink-0 rounded-lg p-1 text-[#6d849b] transition hover:text-[#e6f1f8]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>

                {onboarding.recommendations.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {onboarding.recommendations.map((rec) => {
                      const isCurrentText =
                        rec.kind === 'text_channel' && rec.targetId === currentChannelId;
                      return (
                        <button
                          key={`${rec.kind}-${rec.targetId}`}
                          type="button"
                          onClick={() => onSelectRecommendation(rec)}
                          title={rec.reason}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition',
                            isCurrentText
                              ? 'border-[#06d6f0]/50 bg-[#06d6f0]/15 text-[#06d6f0]'
                              : 'border-[#1d3145] bg-[#0e1926] text-[#cfe2f2] hover:border-[#06d6f0]/50 hover:text-[#06d6f0]',
                          )}
                        >
                          {rec.kind === 'voice_channel' ? (
                            <Volume2 className="h-3 w-3 text-[#06d6f0]" aria-hidden="true" />
                          ) : rec.kind === 'context_room' ? (
                            <Sparkles className="h-3 w-3 text-[#06d6f0]" aria-hidden="true" />
                          ) : (
                            <Hash className="h-3 w-3 text-[#06d6f0]" aria-hidden="true" />
                          )}
                          <span>{rec.label}</span>
                          {isCurrentText && (
                            <span className="text-[10px] text-[#7fe7f6]">(atual)</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      )}

      {/* Feed de Mensagens */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        role="log"
        aria-label={`Mensagens de #${channel.name}`}
        aria-busy={loadingOlder}
        className="min-h-[140px] flex-1 overflow-y-auto overscroll-contain px-4 py-4 [overflow-anchor:none]"
      >
        {status === 'loading' && empty && (
          <p
            className="flex h-full items-center justify-center gap-2 text-xs text-[#8ba1b8]"
            role="status"
          >
            <LoaderCircle
              className="h-4 w-4 animate-spin text-[#06d6f0] motion-reduce:animate-none"
              aria-hidden="true"
            />
            Carregando mensagens...
          </p>
        )}

        {status === 'error' && empty && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <p role="alert" className="max-w-sm text-sm text-velt-error">
              {chat.error}
            </p>
            <Button variant="secondary" onClick={chat.reload}>
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Tentar de novo
            </Button>
          </div>
        )}

        {status === 'ready' && empty && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#15212e] bg-[#0c131d] text-[#06d6f0]">
              <MessageSquareDashed className="h-6 w-6" aria-hidden="true" />
            </div>
            <h3 className="text-base font-semibold text-[#e6f1f8]">{textChannelEmpty(channel.name).title}</h3>
            <p className="max-w-sm text-xs text-[#8ba1b8]">{textChannelEmpty(channel.name).body}</p>
          </div>
        )}

        {!empty && (
          <div className="mx-auto w-full max-w-4xl">
            <HistoryEdge
              channelName={channel.name}
              hasMore={hasMore}
              loading={loadingOlder}
              error={olderError}
              onRetry={loadOlder}
            />
            <ul className="flex flex-col gap-1 pb-2">
              {messages.map((message) => (
                <ChannelMessageItem
                  key={message.id}
                  message={message}
                  contentShield={contentShield}
                />
              ))}
              {user &&
                pending.map((item) => (
                  <PendingMessageItem
                    key={item.localId}
                    pending={item}
                    author={user}
                    onRetry={chat.retry}
                    onDiscard={chat.discard}
                  />
                ))}
            </ul>
          </div>
        )}
      </div>

      {/* Rodapé: Typing + Jump-to-bottom + Banner Flutuante de Voz + Compositor */}
      <div className="relative shrink-0 space-y-2.5 px-4 pb-4 pt-1">
        {!atBottom && !empty && (
          <button
            type="button"
            onClick={scrollToBottom}
            className="absolute bottom-full right-6 mb-2 inline-flex items-center gap-1.5 rounded-full border border-[#06d6f0]/40 bg-[#0c1824] px-3 py-1.5 text-xs font-medium text-[#06d6f0] shadow-lg transition-colors hover:bg-[#102233]"
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {unread > 0
                ? `${unread} ${unread === 1 ? 'nova mensagem' : 'novas mensagens'}`
                : 'Ir para o fim'}
            </span>
          </button>
        )}

        {chat.typingLabel && (
          <div
            aria-live="polite"
            className="mx-auto max-w-4xl truncate px-1 text-[11px] text-[#8ba1b8]"
          >
            {chat.typingLabel}
          </div>
        )}

        {/* Banner Flutuante de Voz AO VIVO */}
        {liveVoiceChannel && (
          <div
            role="region"
            aria-label={`Sala de voz ${liveVoiceChannel.name} ao vivo`}
            className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#06d6f0]/40 bg-gradient-to-r from-[#0b1b29] to-[#0e2233] p-3 shadow-[0_0_24px_rgba(6,214,240,0.08)]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center gap-0.5 rounded-xl bg-[#06d6f0]/[0.14]"
                aria-hidden="true"
              >
                <span className="wave-bar h-3 w-1 rounded-full bg-[#06d6f0]" />
                <span className="wave-bar h-5 w-1 rounded-full bg-[#06d6f0]" />
                <span className="wave-bar h-4 w-1 rounded-full bg-[#06d6f0]" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-[#e6f1f8]">
                  {liveVoiceChannel.name} está <span className="text-[#fb923c]">AO VIVO</span>
                  <span className="mx-1.5 text-[#5c7288]">•</span>
                  <span className="font-mono text-[#9db2c7]">
                    {liveVoiceCount} {liveVoiceCount === 1 ? 'pessoa' : 'pessoas'}
                  </span>
                </div>
                <div className="truncate text-[11px] text-[#8ba1b8]">
                  Chamada ativa neste servidor
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onEnterVoice(liveVoiceChannel)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#06d6f0] px-4 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110"
            >
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
              <span>Entrar</span>
            </button>
          </div>
        )}

        {/* Compositor Arredondado (#0c141f + botão enviar ciano) */}
        <div className="mx-auto w-full max-w-4xl">
          <div
            className={cn(
              'flex items-end gap-2 rounded-xl border border-[#1a2a3b] bg-[#0c141f] p-2 pl-3 transition-colors focus-within:border-[#06d6f0]/60',
              tooLong && 'border-velt-error focus-within:border-velt-error',
            )}
          >
            <label htmlFor={composerId} className="sr-only">
              Mensagem para #{channel.name}
            </label>
            <textarea
              id={composerId}
              ref={composerRef}
              value={text}
              rows={1}
              placeholder={`Envie uma mensagem em #${channel.name}...`}
              aria-invalid={tooLong}
              aria-describedby={length >= COUNTER_FROM ? `${composerId}-count` : undefined}
              onChange={(event) => {
                setText(event.target.value);
                if (event.target.value.trim() !== '') chat.notifyTyping();
              }}
              onKeyDown={handleKeyDown}
              className={cn(
                'min-h-[32px] w-full resize-none bg-transparent py-1 text-sm text-[#e6f1f8]',
                'placeholder:text-[#5c7288] focus:outline-none',
                tooLong && 'text-velt-error',
              )}
            />
            <Tooltip content={TOOLTIPS.sendMessage}>
              <button
                type="button"
                onClick={submit}
                disabled={!canSend}
                aria-label={TOOLTIPS.sendMessage}
                className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#06d6f0] px-3 text-xs font-bold text-[#041016] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SendHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Enviar</span>
              </button>
            </Tooltip>
          </div>

          {length >= COUNTER_FROM && (
            <p
              id={`${composerId}-count`}
              className={cn(
                'mt-1 text-right font-mono text-[11px]',
                tooLong ? 'text-velt-error' : 'text-[#6d849b]',
              )}
            >
              {length}/{CHAT_LIMITS.messageMax}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function HistoryEdge({
  channelName,
  hasMore,
  loading,
  error,
  onRetry,
}: {
  channelName: string;
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  if (loading) {
    return (
      <p className="flex items-center justify-center gap-2 py-3 text-xs text-[#6d849b]" role="status">
        <LoaderCircle
          className="h-3.5 w-3.5 animate-spin text-[#06d6f0] motion-reduce:animate-none"
          aria-hidden="true"
        />
        Carregando mensagens antigas...
      </p>
    );
  }
  if (error) {
    return (
      <div className="flex flex-col items-center gap-2 py-3 text-center">
        <p role="alert" className="text-xs text-velt-error">
          {error}
        </p>
        <Button size="sm" variant="secondary" onClick={onRetry}>
          <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          Tentar de novo
        </Button>
      </div>
    );
  }
  if (!hasMore) {
    return (
      <p className="px-4 py-4 text-center font-mono text-[11px] text-[#5c7288]">
        Início de #{channelName}
      </p>
    );
  }
  return <div className="h-4" aria-hidden="true" />;
}

function ConnectionBanner({ status }: { status: ChatSocketStatus }) {
  if (status === 'reconnecting') {
    return (
      <p
        role="status"
        className="flex shrink-0 items-center gap-2 border-b border-velt-warning/30 bg-velt-warning/10 px-4 py-1.5 text-xs text-velt-warning"
      >
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
        {ERRORS.textChatReconnecting}
      </p>
    );
  }
  if (status === 'failed') {
    return (
      <p
        role="alert"
        className="flex shrink-0 items-center gap-2 border-b border-velt-error/30 bg-velt-error/10 px-4 py-1.5 text-xs text-velt-error"
      >
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
        O tempo real foi recusado pelo servidor. Saia e entre de novo para receber mensagens na hora.
      </p>
    );
  }
  return null;
}
