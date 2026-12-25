// client/src/components/RoomView.tsx
import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  ArrowLeft,
  Code2,
  Info,
  LoaderCircle,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorPlay,
  MonitorUp,
  PenTool,
  TriangleAlert,
  X,
} from 'lucide-react';

import { debugLog } from '../lib/debugLog';
import { cn } from '../lib/utils';
import { useCallChat } from '../hooks/useCallChat';
import { useLiveKitMedia } from '../hooks/useLiveKitMedia';
import { useScreenShare } from '../hooks/useScreenShare';
import { useSignaling } from '../hooks/useSignaling';
import { useVoiceActivity } from '../hooks/useVoiceActivity';
import { useWebRTC } from '../hooks/useWebRTC';
import { EMPTY_STATS, useWebRTCStats } from '../hooks/useWebRTCStats';
import {
  collabReducer,
  createInitialCollabState,
  type CollabSessionState,
} from '../services/collabWorkspace';
import type { MediaStatus } from '../services/mediaRecovery';
import {
  parseCollabPacket,
  serializeCollabPacket,
  type CollabMode,
  type CollabPacket,
  type CollabStroke,
} from '../services/peerMesh';
import { MAX_ROOM_USERS, shouldShowLargeCallNotice } from '../services/roomLimits';
import { audioHint, shareBanner } from '../services/screenShare';
import { iceLoadOptions, loadIceServers } from '../services/webrtcConfig';
import { useVeltCallStore } from '../store/useVeltCallStore';
import { veltSwarmBus } from '../swarm';
import { CloseCode } from '../types/protocol';
import { ChatComposer } from './chat/ChatComposer';
import { ChatMessageList } from './chat/ChatMessageList';
import { CallConnectionStatus } from './ConnectionStatus';
import { ControlsBar } from './ControlsBar';
import type { PttControls } from './ControlsBar';
import { ParticipantVolume } from './ParticipantVolume';
import { QualityIndicator } from './QualityIndicator';
import { Avatar } from './ui/Avatar';
import { Button } from './ui/Button';
import { Tooltip } from './ui/Tooltip';
import { peerMuted, TOOLTIPS } from '../copy/tooltips';
import { CALL_CHAT_NOTICE, CALL_CHAT_SAVED_NOTICE, LARGE_CALL_NOTICE, SCREEN_SHARE_COPY, inCallCount, inCallCountAria, LABELS } from '../copy/labels';
import { ERRORS, roomFull } from '../copy/errors';
import type { GridParticipant } from './VideoGrid';

const VideoGrid = lazy(() =>
  import('./VideoGrid').then((mod) => ({ default: mod.VideoGrid })),
);

const CollabWorkspace = lazy(() =>
  import('./CollabWorkspace').then((mod) => ({ default: mod.CollabWorkspace })),
);

type WorkspaceMode = 'stage' | CollabMode;

export interface RoomViewProps {
  room: string;
  nickname: string;
  /** Senha da sala ('' = sala aberta). Vai para o servidor em cada (re)conexão. */
  password?: string;
  /**
   * JWT da conta. Com ele, o servidor identifica quem entra e usa o apelido da
   * conta (o `nickname` abaixo só vale no modo anônimo).
   */
  token?: string;
  /** Nome exibido no cabeçalho no lugar do nome da sala (ex.: o nome do canal de voz). */
  roomLabel?: string;
  /** O servidor recusou o token (4005): a sessão de login acabou (mantém mídia/WebRTC na chamada ativa). */
  onSessionExpired?: () => void;
  /** Legado: fallback quando `onSessionExpired` não for informado. */
  onUnauthorized?: () => void;
  localStream: MediaStream;
  micOn: boolean;
  camOn: boolean;
  /** deviceId da saída de áudio dos vídeos remotos (null = padrão do sistema). */
  audioOutputId: string | null;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onOpenDevices: () => void;
  onLeave: () => void;
  /** Atalhos globais ativos no desktop, exibidos nos tooltips. */
  globalShortcuts?: { mute?: string; camera?: string };
  /** Esconde a janela na bandeja (só no desktop). */
  onHideToTray?: () => void;
  /**
   * O servidor recusou a senha (4004). Sem este callback, a sala mostra o aviso
   * com o botão Voltar, como nas outras recusas.
   */
  onWrongPassword?: () => void;
  /**
   * O áudio local está saindo (mute manual + PTT + microfone disponível).
   * O quadro local mostra "mutado" quando não está. Padrão: micOn.
   */
  transmitting?: boolean;
  /** Microfone desconectado (track terminou). Padrão: true. */
  micAvailable?: boolean;
  /** Push-to-Talk na barra de controles. Sem ele, só o microfone convencional. */
  ptt?: PttControls;
  /** Modo foco (Acessibilidade v4): HUD mínimo na sala (só AO VIVO e essenciais). */
  focusMode?: boolean;
  /** Voltar à tela do servidor mantendo a chamada ativa em segundo plano. */
  onBack?: () => void;
  /**
   * Foto de cada conta (userId → avatarUrl), da lista de membros. Com conta, o
   * userId da sinalização é o da conta; anônimos ficam com as iniciais.
   */
  memberAvatars?: ReadonlyMap<string, string | null>;
}

interface RemotePeer {
  nickname: string | null;
  stream: MediaStream | null;
  connectionState: RTCPeerConnectionState | undefined;
  /** Estado da mídia com a recuperação automática (useWebRTC). */
  media: { status: MediaStatus; attempt: number; maxAttempts: number };
  /** Tela compartilhada pelo peer (null = não compartilha). */
  screen: MediaStream | null;
}

type QualityPresetId = '1080p60' | '1080p30' | '720p60';

interface QualityPreset {
  id: QualityPresetId;
  optionLabel: string;
  stageLabel: string;
  maxBitrate: number;
  maxFramerate: number;
}

const QUALITY_PRESETS: readonly QualityPreset[] = [
  {
    id: '1080p60',
    optionLabel: 'Qualidade: 1080p60 (8 Mbps)',
    stageLabel: `1080p60 • 8.0 Mbps • ${LABELS.directConnection}`,
    maxBitrate: 8_000_000,
    maxFramerate: 60,
  },
  {
    id: '1080p30',
    optionLabel: 'Qualidade: 1080p30 (4 Mbps)',
    stageLabel: `1080p30 • 4.0 Mbps • ${LABELS.directConnection}`,
    maxBitrate: 4_000_000,
    maxFramerate: 30,
  },
  {
    id: '720p60',
    optionLabel: 'Qualidade: 720p60 (3 Mbps)',
    stageLabel: `720p60 • 3.0 Mbps • ${LABELS.directConnection}`,
    maxBitrate: 3_000_000,
    maxFramerate: 60,
  },
];

const ENDED_NOTICE_MS = 6000;
const MOVED_NOTICE_MS = 4000;
const EMPTY_ROOM_SETTLE_MS = 400;
const TRANSITION_PEER_WAIT_MS = 3000;
const TRANSITION_HARD_CAP_MS = 8000;

const INITIAL_MEDIA: RemotePeer['media'] = { status: 'connecting', attempt: 0, maxAttempts: 0 };

export const WRONG_PASSWORD_MESSAGE = ERRORS.joinWrongPassword;

/** Some sozinho depois disto. */
const LARGE_CALL_NOTICE_MS = 10_000;


function rejectionMessage(code: number | null): string {
  switch (code) {
    case CloseCode.RoomFull:
      return roomFull(MAX_ROOM_USERS);
    case CloseCode.DuplicateUser:
      return ERRORS.joinDuplicateSession;
    case CloseCode.InvalidProtocol:
      return ERRORS.joinInvalidData;
    case CloseCode.WrongPassword:
      return WRONG_PASSWORD_MESSAGE;
    case CloseCode.Unauthorized:
      return ERRORS.sessionExpired;
    case CloseCode.SessionReplaced:
      return ERRORS.sessionReplaced;
    case CloseCode.ChannelRemoved:
      // Sala ou servidor excluído durante a chamada.
      return ERRORS.serverNotFound;
    default:
      return ERRORS.joinRefused;
  }
}

function updatePeer(
  peers: Map<string, RemotePeer>,
  id: string,
  patch: Partial<RemotePeer>,
): Map<string, RemotePeer> {
  const current = peers.get(id) ?? {
    nickname: null,
    stream: null,
    connectionState: undefined,
    media: INITIAL_MEDIA,
    screen: null,
  };
  return new Map(peers).set(id, { ...current, ...patch });
}

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState === 'visible',
  );
  useEffect(() => {
    const update = (): void => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return visible;
}

/** Telemetria P2P isolada no cabeçalho para não re-renderizar a sala inteira a cada segundo. */
const RoomTelemetry = memo(function RoomTelemetry({
  peerConnection,
  connected,
}: {
  peerConnection: RTCPeerConnection | null;
  connected: boolean;
}) {
  const stats = useWebRTCStats({ peerConnection });
  return (
    <QualityIndicator
      stats={connected ? stats : EMPTY_STATS}
      variant="telemetry"
      networkLabel={connected ? LABELS.directShort : LABELS.status.connecting}
      showDetails={Boolean(peerConnection)}
    />
  );
});

/** Latência individual de um peer na aba Participantes. */
const PeerLatencyBadge = memo(function PeerLatencyBadge({
  peerConnection,
  isLocal,
}: {
  peerConnection?: RTCPeerConnection | null;
  isLocal: boolean;
}) {
  const stats = useWebRTCStats({ peerConnection: isLocal ? null : (peerConnection ?? null) });
  if (isLocal) {
    return <span className="font-mono text-[11px] text-[#4ade80]">Local</span>;
  }
  if (!peerConnection || stats.latency <= 0) {
    return <span className="font-mono text-[11px] text-[#8ba1b8]">{LABELS.directShort}</span>;
  }
  const ms = Math.round(stats.latency);
  const color = ms <= 40 ? 'text-[#4ade80]' : ms <= 80 ? 'text-[#06d6f0]' : ms <= 150 ? 'text-[#facc15]' : 'text-[#f87171]';
  return <span className={cn('font-mono text-[11px] tabular-nums', color)}>{ms}ms</span>;
});

/** Cartão compacto da faixa superior de participantes com anel ciano reativo à voz. */
const ParticipantStripCard = memo(function ParticipantStripCard({
  participant,
  isLocal,
}: {
  participant: GridParticipant;
  isLocal: boolean;
}) {
  const live = isLocal || participant.mediaStatus === 'connected' || participant.connectionState === 'connected' || Boolean(participant.stream);
  const detectedSpeaking = useVoiceActivity({
    stream: participant.stream,
    isLocal,
    peerConnection: participant.peerConnection,
    enabled: live,
  });
  const speaking = detectedSpeaking && !participant.isMuted;

  return (
    <div
      data-speaking={speaking || undefined}
      className={cn(
        'flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-all duration-200',
        speaking
          ? 'border-[#06d6f0] bg-[#0c1824] shadow-[0_0_0_1px_#06d6f0,0_0_18px_rgba(6,214,240,0.28)]'
          : 'border-[#1a2838] bg-[#0c131d]',
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <Avatar
          name={participant.nickname}
          size={32}
          decorative
          className={cn(
            'border-[#0c131d] transition-[box-shadow]',
            speaking && 'ring-2 ring-[#06d6f0]',
          )}
        />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-[#e6f1f8]">
              {participant.nickname}
            </span>
            {participant.screenStream && (
              <MonitorUp className="h-3 w-3 shrink-0 text-[#06d6f0]" aria-label="Compartilhando tela" />
            )}
          </div>
          {isLocal && (
            <span className="block text-[10px] text-[#6d849b]">Você</span>
          )}
        </div>
      </div>

      <span
        className={cn(
          'flex h-6 w-6 shrink-0 items-center justify-center rounded-lg',
          participant.isMuted ? 'text-[#f87171]' : 'text-[#4ade80]',
        )}
        aria-label={participant.isMuted ? 'Microfone mutado' : 'Microfone ativo'}
      >
        {participant.isMuted ? (
          <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Mic className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </span>
    </div>
  );
});

/** Sala de chamada (voz + compartilhamento de tela 1080p60) — layout Cyber Ciano. */
export function RoomView({
  room,
  nickname,
  localStream,
  micOn,
  camOn,
  audioOutputId,
  onToggleMute,
  onToggleCamera,
  onOpenDevices,
  onLeave,
  globalShortcuts,
  onHideToTray,
  password = '',
  token = '',
  roomLabel,
  onSessionExpired,
  onUnauthorized,
  onWrongPassword,
  transmitting = micOn,
  micAvailable = true,
  ptt,
  focusMode = false,
  onBack,
  memberAvatars,
}: RoomViewProps) {
  const [peers, setPeers] = useState<Map<string, RemotePeer>>(new Map());
  const peersRef = useRef(peers);
  peersRef.current = peers;
  const containerRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [qualityId, setQualityId] = useState<QualityPresetId>('1080p60');

  // Workspace Colaborativo (Whiteboard Infinito, Live Code Sync e Session Replay)
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('stage');
  const workspaceModeRef = useRef<WorkspaceMode>(workspaceMode);
  workspaceModeRef.current = workspaceMode;
  const [hasOpenedCollab, setHasOpenedCollab] = useState(false);
  const [collabState, dispatchCollab] = useReducer(collabReducer, nickname, (authorName) =>
    createInitialCollabState({ authorName }),
  );
  const collabStateRef = useRef<CollabSessionState>(collabState);
  collabStateRef.current = collabState;
  const [previewStrokes, setPreviewStrokes] = useState<Record<string, CollabStroke>>({});
  const [openCollabPeers, setOpenCollabPeers] = useState<ReadonlySet<string>>(() => new Set());
  const sendCollabRef = useRef<(raw: string) => number>(() => 0);

  const selectedQuality = useMemo(
    () => QUALITY_PRESETS.find((q) => q.id === qualityId) ?? QUALITY_PRESETS[0],
    [qualityId],
  );

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = (): void => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback((): void => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
      void el.requestFullscreen().catch(() => {});
    }
  }, []);

  // STUN/TURN vêm do servidor (credencial TURN temporária).
  const [iceReady, setIceReady] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let renewTimer: number | undefined;
    // Primeira carga com 1 tentativa (não segura a entrada); renovações com as tentativas completas.
    const load = (initial: boolean): void => {
      void loadIceServers(controller.signal, iceLoadOptions(initial)).then((ttlSeconds) => {
        if (controller.signal.aborted) return;
        setIceReady(true);
        if (ttlSeconds > 0) {
          renewTimer = window.setTimeout(() => load(false), Math.min(ttlSeconds * 800, 2_147_483_647));
        }
      });
    };
    load(true);
    return () => {
      controller.abort();
      window.clearTimeout(renewTimer);
    };
  }, []);

  const signaling = useSignaling({ room, nickname, password, token, enabled: iceReady });
  const { userId } = signaling;

  // Painel lateral recolhível com abas Chat / Participantes (recolhido por padrão abaixo de lg).
  // Com conta: histórico salvo no canal de voz (T7). Sem conta: efêmero pela sinalização.
  const chat = useCallChat(signaling, room, token || null);
  const [sidePanelOpen, setSidePanelOpen] = useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 1024,
  );
  const [sideTab, setSideTab] = useState<'chat' | 'participants'>('chat');
  const [chatAtBottom, setChatAtBottom] = useState(true);
  const pageVisible = usePageVisible();
  const chatToggleRef = useRef<HTMLButtonElement>(null);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const { setViewing } = chat;

  const viewingChat = sidePanelOpen && sideTab === 'chat' && chatAtBottom && pageVisible;
  useEffect(() => {
    setViewing(viewingChat);
  }, [viewingChat, setViewing]);
  useEffect(() => () => setViewing(false), [setViewing]);

  const toggleSidePanel = (): void => {
    setSidePanelOpen((prev) => {
      const next = !prev;
      if (next && sideTab === 'chat' && window.matchMedia?.('(pointer: fine)').matches) {
        window.setTimeout(() => chatInputRef.current?.focus(), 0);
      }
      return next;
    });
  };

  const closeSidePanel = (): void => {
    setSidePanelOpen(false);
    chatToggleRef.current?.focus();
  };

  const openParticipantsTab = (): void => {
    setSideTab('participants');
    setSidePanelOpen(true);
  };

  // Senha recusada
  const wrongPassword =
    signaling.connectionStatus === 'rejected' && signaling.closeCode === CloseCode.WrongPassword;
  const onWrongPasswordRef = useRef(onWrongPassword);
  onWrongPasswordRef.current = onWrongPassword;
  useEffect(() => {
    if (wrongPassword) onWrongPasswordRef.current?.();
  }, [wrongPassword]);

  // Token recusado (4005): notifica expiração sem encerrar localStream/mídia enquanto a chamada estiver ativa.
  const unauthorized =
    signaling.connectionStatus === 'rejected' && signaling.closeCode === CloseCode.Unauthorized;
  const onSessionExpiredRef = useRef(onSessionExpired ?? onUnauthorized);
  onSessionExpiredRef.current = onSessionExpired ?? onUnauthorized;
  useEffect(() => {
    if (unauthorized) onSessionExpiredRef.current?.();
  }, [unauthorized]);

  // Compartilhamento de tela
  const share = useScreenShare();
  const { stop: stopShare } = share;
  const screenStream = share.state.stream;
  const isSharing = screenStream !== null;

  const rejected = signaling.connectionStatus === 'rejected';
  useEffect(() => {
    if (rejected) stopShare();
  }, [rejected, stopShare]);

  const previousRoomRef = useRef(room);
  useEffect(() => {
    if (previousRoomRef.current === room) return;
    previousRoomRef.current = room;
    stopShare();
    setOpenCollabPeers(new Set());
    setPreviewStrokes({});
  }, [room, stopShare]);

  const [movedNotice, setMovedNotice] = useState<string | null>(null);
  useEffect(() => {
    if (movedNotice === null) return;
    const timer = window.setTimeout(() => setMovedNotice(null), MOVED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [movedNotice]);

  const { dismiss: dismissShareNotice, notice: shareNotice, dismissNotice: dismissShareStartNotice } = share;
  // Aviso depois de tentar compartilhar (cancelou, navegador sem áudio, áudio não marcado): some sozinho.
  useEffect(() => {
    if (shareNotice === null) return;
    const timer = window.setTimeout(dismissShareStartNotice, ENDED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [shareNotice, dismissShareStartNotice]);
  const endedBySystem = share.state.endedBy === 'ended';
  useEffect(() => {
    if (!endedBySystem) return;
    const timer = window.setTimeout(dismissShareNotice, ENDED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [endedBySystem, dismissShareNotice]);

  const mediaCallbacks = {
    onRemoteStream: (peerId: string, stream: MediaStream) => {
      setPeers((prev) => updatePeer(prev, peerId, { stream }));
    },
    onRemoteScreen: (peerId: string, screen: MediaStream | null) => {
      setPeers((prev) => (prev.has(peerId) || screen ? updatePeer(prev, peerId, { screen }) : prev));
    },
    onPeerJoin: (peerId: string, peerNickname: string) => {
      setPeers((prev) =>
        updatePeer(prev, peerId, {
          nickname: peerNickname,
          stream: null,
          connectionState: undefined,
          media: INITIAL_MEDIA,
          screen: null,
        }),
      );
    },
    onPeerMediaStatusChange: (peerId: string, status: MediaStatus, attempt: number, maxAttempts: number) => {
      setPeers((prev) => (prev.has(peerId) ? updatePeer(prev, peerId, { media: { status, attempt, maxAttempts } }) : prev));
    },
    onPeerLeave: (peerId: string) => {
      setPeers((prev) => {
        if (!prev.has(peerId)) return prev;
        const next = new Map(prev);
        next.delete(peerId);
        return next;
      });
      setOpenCollabPeers((prev) => {
        if (!prev.has(peerId)) return prev;
        const next = new Set(prev);
        next.delete(peerId);
        return next;
      });
      setPreviewStrokes((prev) => {
        if (!(peerId in prev)) return prev;
        const next = { ...prev };
        delete next[peerId];
        return next;
      });
      dispatchCollab({ type: 'PRUNE_PEER', userId: peerId });
    },
    onPeerConnectionStateChange: (peerId: string, state: RTCPeerConnectionState) => {
      setPeers((prev) => updatePeer(prev, peerId, { connectionState: state }));
    },
    onCollabOpen: (peerId: string) => {
      setOpenCollabPeers((prev) => {
        if (prev.has(peerId)) return prev;
        const next = new Set(prev);
        next.add(peerId);
        return next;
      });
      const current = collabStateRef.current;
      if (current.dirty || current.strokes.length > 0 || current.notes.length > 0) {
        sendCollabRef.current(
          serializeCollabPacket({
            kind: 'sync:state',
            strokes: current.strokes,
            notes: current.notes,
            code: current.code,
            language: current.language,
            version: current.codeVersion,
            authorName: nickname,
            ts: Date.now(),
          }),
        );
      }
      if (workspaceModeRef.current !== 'stage') {
        sendCollabRef.current(
          serializeCollabPacket({
            kind: 'workspace:mode',
            mode: workspaceModeRef.current,
            authorName: nickname,
            ts: Date.now(),
          }),
        );
      }
    },
    onCollabData: (peerId: string, raw: string) => {
      const packet = parseCollabPacket(raw);
      if (!packet) return;
      const peerNickname =
        peersRef.current.get(peerId)?.nickname ?? `Participante ${peerId.slice(0, 4)}`;

      if (packet.kind === 'wb:stroke' && packet.preview) {
        setPreviewStrokes((prev) => ({
          ...prev,
          [peerId]: {
            ...packet.stroke,
            authorId: peerId,
            authorName: peerNickname,
          },
        }));
        return;
      }

      if (packet.kind === 'wb:stroke' || packet.kind === 'wb:clear') {
        setPreviewStrokes((prev) => {
          if (packet.kind === 'wb:clear') return {};
          if (!(peerId in prev)) return prev;
          const next = { ...prev };
          delete next[peerId];
          return next;
        });
      }

      dispatchCollab({
        type: 'APPLY_REMOTE_PACKET',
        userId: peerId,
        packet,
        fallbackName: peerNickname,
        receivedAt: Date.now(),
        localId: signaling.getUserId(),
      });
    },
  };

  const livekit = useLiveKitMedia({
    room,
    token: token || null,
    localStream,
    screenStream,
    ...mediaCallbacks,
  });

  const webrtc = useWebRTC({
    localStream,
    screenStream,
    signaling,
    enabled: livekit.mode === 'fallback',
    onPeerSwitched: (_peerId, peerNickname) => {
      setMovedNotice(`${peerNickname} foi para outro canal.`);
    },
    ...mediaCallbacks,
  });

  const getPeerConnection = webrtc.getPeerConnection;
  const retryPeer = useCallback(
    (peerId: string): void => {
      if (livekit.mode === 'livekit') {
        livekit.retry();
        return;
      }
      webrtc.retryPeer(peerId);
    },
    [livekit, webrtc],
  );
  const sendCollabData = useCallback(
    (raw: string): number =>
      livekit.mode === 'livekit' ? livekit.sendCollabData(raw) : webrtc.sendCollabData(raw),
    [livekit, webrtc],
  );
  sendCollabRef.current = sendCollabData;

  const sendCollabPacket = useCallback(
    (packet: CollabPacket): number => sendCollabData(serializeCollabPacket(packet)),
    [sendCollabData],
  );

  const switchWorkspaceMode = useCallback(
    (nextMode: WorkspaceMode): void => {
      setWorkspaceMode(nextMode);
      if (nextMode !== 'stage') {
        setHasOpenedCollab(true);
        sendCollabPacket({
          kind: 'workspace:mode',
          mode: nextMode,
          authorName: nickname,
          ts: Date.now(),
        });
      }
      const modeLabel =
        nextMode === 'stage'
          ? 'Palco / Mídia'
          : nextMode === 'whiteboard'
            ? 'Whiteboard'
            : 'Live Code';
      veltSwarmBus.publish(
        'ui.layout.requested',
        'AgentUIOrchestrator',
        `Modo da sala alterado para ${modeLabel}`,
        {
          room,
          workspaceMode: nextMode,
          focusPanel: 'call',
          density: nextMode === 'stage' ? 'comfortable' : 'compact',
        },
      );
    },
    [nickname, room, sendCollabPacket],
  );

  // Aplica o preset de qualidade selecionado aos senders de vídeo ativos.
  useEffect(() => {
    for (const peerId of peers.keys()) {
      const pc = getPeerConnection(peerId);
      if (!pc) continue;
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind !== 'video') continue;
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.encodings[0].maxBitrate = selectedQuality.maxBitrate;
          params.encodings[0].maxFramerate = selectedQuality.maxFramerate;
          void sender.setParameters(params).catch(() => {});
        } catch {
          // Alguns navegadores restringem setParameters em estados intermediários.
        }
      }
    }
  }, [peers, getPeerConnection, selectedQuality, screenStream]);

  // Troca de canal: quando o aviso "Migrando..." termina
  const transition = useVeltCallStore((state) => state.transition);
  const endTransition = useVeltCallStore((state) => state.endTransition);
  const switching = signaling.isSwitching;
  const signalingUp = signaling.connectionStatus === 'connected';
  const anyPeerConnected = [...peers.values()].some((peer) => peer.connectionState === 'connected');
  const peerCount = peers.size;
  const transitionStartedAt = transition?.startedAt ?? null;
  const switchSeenRef = useRef<number | null>(null);

  useEffect(() => {
    if (switching && transitionStartedAt !== null) switchSeenRef.current = transitionStartedAt;
  }, [switching, transitionStartedAt]);

  useEffect(() => {
    if (transitionStartedAt === null || switching || !signalingUp) return;
    if (switchSeenRef.current !== transitionStartedAt) return;
    const finish = (): void => {
      const elapsed = endTransition();
      if (elapsed !== null) debugLog(`[Velt] Call: channel switch took ${Math.round(elapsed)}ms`);
    };
    if (anyPeerConnected) {
      finish();
      return;
    }
    const timer = window.setTimeout(finish, peerCount === 0 ? EMPTY_ROOM_SETTLE_MS : TRANSITION_PEER_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [transitionStartedAt, switching, signalingUp, anyPeerConnected, peerCount, endTransition]);

  useEffect(() => {
    if (transitionStartedAt === null) return;
    const timer = window.setTimeout(() => endTransition(), TRANSITION_HARD_CAP_MS);
    return () => window.clearTimeout(timer);
  }, [transitionStartedAt, endTransition]);

  const participants: GridParticipant[] = [
    {
      userId,
      nickname,
      stream: localStream,
      isMuted: !transmitting,
      isCameraOff: !camOn,
      screenStream,
      screenSurface: share.state.surface,
      screenHasAudio: share.state.hasAudio,
    },
    ...[...peers.entries()].map(([peerId, peer]) => ({
      userId: peerId,
      nickname: peer.nickname ?? `Participante ${peerId.slice(0, 4)}`,
      stream: peer.stream,
      connectionState: peer.connectionState,
      peerConnection: getPeerConnection(peerId),
      mediaStatus: peer.media.status,
      recoveryAttempt: peer.media.attempt,
      recoveryMaxAttempts: peer.media.maxAttempts,
      onRetryMedia: retryPeer,
      screenStream: peer.screen,
    })),
  ];

  const isLiveConnected = iceReady && signaling.connectionStatus === 'connected';
  const primaryPeerConnection = useMemo(() => {
    for (const [peerId, peer] of peers.entries()) {
      if (peer.connectionState === 'connected') return getPeerConnection(peerId);
    }
    const firstId = peers.keys().next().value;
    return firstId ? getPeerConnection(firstId) : null;
  }, [peers, getPeerConnection]);

  // Mais de 4 pessoas: aviso não bloqueante, uma vez por sessão de chamada (T29).
  const [largeCallShown, setLargeCallShown] = useState(false);
  const [largeCallVisible, setLargeCallVisible] = useState(false);
  useEffect(() => {
    if (!shouldShowLargeCallNotice(participants.length, largeCallShown)) return;
    setLargeCallShown(true);
    setLargeCallVisible(true);
  }, [participants.length, largeCallShown]);
  useEffect(() => {
    if (!largeCallVisible) return;
    const timer = window.setTimeout(() => setLargeCallVisible(false), LARGE_CALL_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [largeCallVisible]);

  // Faixa superior mostra até 4 cartões + botão "+N Ver mais" quando há mais de 4 participantes.
  const maxStripVisible = participants.length > 4 ? 4 : participants.length;
  const visibleStripParticipants = participants.slice(0, maxStripVisible);
  const hiddenStripCount = participants.length - visibleStripParticipants.length;

  const remoteInWhiteboard = Object.values(collabState.remoteModes).some((m) => m.mode === 'whiteboard');
  const remoteInCode = Object.values(collabState.remoteModes).some((m) => m.mode === 'code');

  const onSidePanelKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      closeSidePanel();
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative flex h-full min-h-0 flex-col bg-[#070b10] text-[#e6f1f8]"
    >
      {/* Header compacto da sala com seletor de workspace colaborativo, telemetria P2P e tela cheia */}
      <header className="flex min-h-[3rem] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#15212e] bg-[#0a1017] px-3 py-1.5 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          {!focusMode && onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Voltar ao hub mantendo a chamada"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#8ba1b8] transition-colors hover:bg-white/5 hover:text-[#e6f1f8]"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Hub</span>
            </button>
          )}

          <div className="flex min-w-0 items-center gap-2 text-sm font-semibold">
            <span className="truncate" title={roomLabel ?? room}>
              {roomLabel ?? room}
            </span>
            {!focusMode && (
              <span
                className="shrink-0 rounded bg-[#13202e] px-2 py-0.5 font-mono text-xs tabular-nums text-[#9db2c7]"
                aria-label={inCallCountAria(participants.length, MAX_ROOM_USERS)}
              >
                {inCallCount(participants.length, MAX_ROOM_USERS)}
              </span>
            )}
            {/* T15: status da conexão (verde/amarelo/vermelho + Reconectar) no lugar dos avisos no chat */}
            <CallConnectionStatus mediaReady={iceReady} className="font-normal" />
          </div>
        </div>

        {/* Alternador de Modo do Palco (Palco / Mídia | Whiteboard | Live Code) orquestrado por AgentUIOrchestrator */}
        <div
          role="tablist"
          aria-label="Modo do espaço da chamada"
          className="order-3 flex w-full items-center justify-center rounded-xl border border-[#192b3d] bg-[#0c131d] p-0.5 text-[11px] sm:order-none sm:w-auto sm:text-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === 'stage'}
            onClick={() => switchWorkspaceMode('stage')}
            className={cn(
              'inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 font-medium transition-colors sm:flex-initial',
              workspaceMode === 'stage'
                ? 'bg-[#06d6f0] text-[#041016] shadow-[0_0_12px_rgba(6,214,240,0.28)]'
                : 'text-[#8ba1b8] hover:text-[#e6f1f8]',
            )}
          >
            <MonitorPlay className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Palco / Mídia</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === 'whiteboard'}
            onClick={() => switchWorkspaceMode('whiteboard')}
            className={cn(
              'relative inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 font-medium transition-colors sm:flex-initial',
              workspaceMode === 'whiteboard'
                ? 'bg-[#06d6f0] text-[#041016] shadow-[0_0_12px_rgba(6,214,240,0.28)]'
                : 'text-[#8ba1b8] hover:text-[#e6f1f8]',
            )}
          >
            <PenTool className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Whiteboard</span>
            {remoteInWhiteboard && workspaceMode !== 'whiteboard' && (
              <span className="h-1.5 w-1.5 rounded-full bg-[#06d6f0]" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === 'code'}
            onClick={() => switchWorkspaceMode('code')}
            className={cn(
              'relative inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 font-medium transition-colors sm:flex-initial',
              workspaceMode === 'code'
                ? 'bg-[#06d6f0] text-[#041016] shadow-[0_0_12px_rgba(6,214,240,0.28)]'
                : 'text-[#8ba1b8] hover:text-[#e6f1f8]',
            )}
          >
            <Code2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Live Code</span>
            {remoteInCode && workspaceMode !== 'code' && (
              <span className="h-1.5 w-1.5 rounded-full bg-[#a855f7]" aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-2 text-xs">
          <RoomTelemetry peerConnection={primaryPeerConnection} connected={isLiveConnected} />

          {!focusMode && (
            <select
              aria-label="Qualidade da transmissão"
              value={qualityId}
              onChange={(e) => setQualityId(e.target.value as QualityPresetId)}
              className="hidden cursor-pointer rounded-lg border border-[#1f3247] bg-[#0f1824] px-2.5 py-1 text-xs text-[#e6f1f8] outline-none transition-colors hover:border-[#06d6f0]/50 focus-visible:border-[#06d6f0] sm:block"
            >
              {QUALITY_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.optionLabel}
                </option>
              ))}
            </select>
          )}

          <Tooltip content={isFullscreen ? TOOLTIPS.fullscreenExit : TOOLTIPS.fullscreenEnter}>
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? TOOLTIPS.fullscreenExit : TOOLTIPS.fullscreenEnter}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#1f3247] bg-[#0f1824] text-[#9db2c7] transition-colors hover:border-[#06d6f0]/60 hover:text-[#e6f1f8]"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </Tooltip>
        </div>
      </header>

      {/* Avisos de status (migração, troca de canal, erros, fim de captura) */}
      <div role="status" aria-live="polite" className="empty:hidden">
        {transition && (
          <div className="mx-4 mt-2 flex items-center gap-2.5 rounded-xl border border-[#192b3d] bg-[#0c131d] px-3.5 py-2 text-xs text-[#9db2c7]">
            <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-[#06d6f0] motion-reduce:animate-none" aria-hidden="true" />
            <span className="min-w-0 truncate">Migrando para o canal {transition.channelName}...</span>
          </div>
        )}
        {!transition && movedNotice && (
          <div className="mx-4 mt-2 flex items-center gap-2.5 rounded-xl border border-[#192b3d] bg-[#0c131d] px-3.5 py-2 text-xs text-[#9db2c7]">
            <span className="min-w-0 truncate">{movedNotice}</span>
          </div>
        )}
      </div>

      {largeCallVisible && (
        <div
          role="status"
          className="mx-4 mt-2.5 flex items-center gap-3 rounded-xl border border-velt-warning/40 bg-velt-warning/10 px-4 py-2 text-xs text-[#facc15]"
        >
          <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{LARGE_CALL_NOTICE}</span>
          <button
            type="button"
            onClick={() => setLargeCallVisible(false)}
            aria-label={TOOLTIPS.dismissNotice}
            title={TOOLTIPS.dismissNotice}
            className="shrink-0 rounded-md p-0.5 hover:bg-velt-warning/15"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {signaling.connectionStatus === 'rejected' && (
        <div
          role="alert"
          className="mx-4 mt-2.5 flex items-center gap-3 rounded-xl border border-velt-error/40 bg-velt-error/10 px-4 py-2.5 text-xs text-velt-error"
        >
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{rejectionMessage(signaling.closeCode)}</span>
          <Button size="sm" onClick={onLeave}>
            Voltar
          </Button>
        </div>
      )}

      {/* Quem está compartilhando a tela (T37): você, com "Parar", ou os outros. */}
      {(() => {
        const banner = shareBanner(
          isSharing,
          participants.filter((p) => p.userId !== userId && p.screenStream).map((p) => p.nickname),
        );
        if (!banner) return null;
        return (
          <div
            role="status"
            className={cn(
              'mx-4 mt-2.5 flex items-center gap-3 rounded-xl border px-4 py-2 text-xs',
              banner.kind === 'self'
                ? 'border-velt-live/60 bg-velt-live/10 text-[#fdba74]'
                : 'border-[#1d3347] bg-[#0c131d] text-[#9db2c7]',
            )}
          >
            <MonitorUp className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">
              {banner.kind === 'self'
                ? SCREEN_SHARE_COPY.youAreSharing
                : banner.names.map((name) => SCREEN_SHARE_COPY.someoneSharing(name)).join(' · ')}
            </span>
            {banner.kind === 'self' && (
              <Button size="sm" variant="danger" onClick={share.stop}>
                <MonitorOff className="h-3.5 w-3.5" aria-hidden="true" />
                {SCREEN_SHARE_COPY.stop}
              </Button>
            )}
          </div>
        );
      })()}

      {shareNotice && (
        <div
          role="status"
          className="mx-4 mt-2.5 flex items-center gap-3 rounded-xl border border-[#192b3d] bg-[#0c131d] px-4 py-2 text-xs text-[#9db2c7]"
        >
          <Info className="h-4 w-4 shrink-0 text-[#06d6f0]" aria-hidden="true" />
          <span className="flex-1">
            {shareNotice === 'cancelled'
              ? SCREEN_SHARE_COPY.pickerCancelled
              : shareNotice === 'audio-unsupported'
                ? SCREEN_SHARE_COPY.systemAudioUnsupported
                : audioHint(share.audio)}
          </span>
          <Tooltip content={TOOLTIPS.dismissNotice}>
            <button type="button" onClick={dismissShareStartNotice} aria-label={TOOLTIPS.dismissNotice} className="rounded p-1 hover:bg-white/5">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      )}

      {share.state.error && (
        <div
          role="alert"
          className="mx-4 mt-2.5 flex items-center gap-3 rounded-xl border border-velt-error/40 bg-velt-error/10 px-4 py-2.5 text-xs text-velt-error"
        >
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{share.state.error}</span>
          <Tooltip content={TOOLTIPS.dismissNotice}>
            <button type="button" onClick={share.dismiss} aria-label={TOOLTIPS.dismissNotice} className="rounded p-1 hover:bg-velt-error/10">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      )}

      {endedBySystem && (
        <div
          role="status"
          className="mx-4 mt-2.5 flex items-center gap-3 rounded-xl border border-[#192b3d] bg-[#0c131d] px-4 py-2.5 text-xs text-[#9db2c7]"
        >
          <MonitorOff className="h-4 w-4 shrink-0 text-[#06d6f0]" aria-hidden="true" />
          <span className="flex-1">O compartilhamento de tela foi encerrado pelo navegador ou pelo sistema.</span>
          <Tooltip content={TOOLTIPS.dismissNotice}>
            <button type="button" onClick={share.dismiss} aria-label={TOOLTIPS.dismissNotice} className="rounded p-1 hover:bg-white/5">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      )}

      {/* Faixa horizontal superior de participantes */}
      {!focusMode && (
        <section
          aria-label="Participantes na sala"
          className="grid shrink-0 grid-cols-2 gap-2.5 px-4 pb-1 pt-3 sm:grid-cols-5"
        >
          {visibleStripParticipants.map((p) => (
            <ParticipantStripCard
              key={p.userId}
              participant={p}
              isLocal={p.userId === userId}
            />
          ))}
          {hiddenStripCount > 0 && (
            <button
              type="button"
              onClick={openParticipantsTab}
              className="flex flex-col items-center justify-center rounded-xl border border-[#1a2838] bg-[#0a1018] px-3 py-2 text-xs text-[#8ba1b8] transition-colors hover:border-[#06d6f0]/50 hover:bg-white/5"
            >
              <span className="text-sm font-bold text-[#e6f1f8]">+{hiddenStripCount}</span>
              <span>Ver mais</span>
            </button>
          )}
        </section>
      )}

      {/* Palco principal + Painel lateral recolhível (Chat / Participantes) */}
      <div className="flex min-h-0 flex-1 gap-3 px-4 pb-3 pt-2">
        <main className="relative min-h-0 min-w-0 flex-1">
          <div
            aria-hidden={workspaceMode !== 'stage'}
            className={cn(
              'h-full w-full',
              workspaceMode !== 'stage' && 'pointer-events-none invisible absolute inset-0 -z-10 opacity-0',
            )}
          >
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center gap-2 rounded-2xl border border-[#192b3d] bg-[#0a111a] text-sm text-[#8ba1b8]" role="status">
                  <LoaderCircle className="h-4 w-4 animate-spin text-[#06d6f0]" aria-hidden="true" />
                  Carregando palco da chamada...
                </div>
              }
            >
              <VideoGrid
                participants={participants}
                localUserId={userId}
                audioOutputId={audioOutputId}
                qualityHint={selectedQuality.stageLabel}
              />
            </Suspense>
          </div>

          {hasOpenedCollab && (
            <div
              aria-hidden={workspaceMode === 'stage'}
              className={cn(
                'h-full w-full',
                workspaceMode === 'stage' && 'pointer-events-none invisible absolute inset-0 -z-10 opacity-0',
              )}
            >
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center gap-2 rounded-2xl border border-[#192b3d] bg-[#0a111a] text-sm text-[#8ba1b8]" role="status">
                    <LoaderCircle className="h-4 w-4 animate-spin text-[#06d6f0]" aria-hidden="true" />
                    Carregando workspace colaborativo...
                  </div>
                }
              >
                <CollabWorkspace
                  mode={workspaceMode === 'code' ? 'code' : 'whiteboard'}
                  onModeChange={(nextCollabMode) => switchWorkspaceMode(nextCollabMode)}
                  localUserId={userId}
                  localNickname={nickname}
                  peerCount={peerCount}
                  dataChannelOpenCount={openCollabPeers.size}
                  state={collabState}
                  dispatch={dispatchCollab}
                  previewStrokes={previewStrokes}
                  onSendPacket={sendCollabPacket}
                />
              </Suspense>
            </div>
          )}
        </main>

        {/* Painel Lateral da Chamada (Chat / Participantes) */}
        <aside
          id="velt-call-side-panel"
          aria-label="Painel lateral da chamada"
          hidden={!sidePanelOpen}
          onKeyDown={onSidePanelKeyDown}
          className={cn(
            'flex flex-col overflow-hidden border-[#172433] bg-[#0a111a]',
            'fixed inset-0 z-50 h-dvh',
            'lg:static lg:z-auto lg:h-auto lg:w-72 lg:shrink-0 lg:rounded-2xl lg:border xl:w-80',
            !sidePanelOpen && 'hidden',
          )}
        >
          {/* Abas Chat / Participantes */}
          <div className="flex shrink-0 items-center border-b border-[#172433] text-xs font-semibold">
            <button
              type="button"
              role="tab"
              aria-selected={sideTab === 'chat'}
              onClick={() => setSideTab('chat')}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 border-b-2 py-2.5 transition-colors',
                sideTab === 'chat'
                  ? 'border-[#06d6f0] text-[#06d6f0]'
                  : 'border-transparent text-[#8ba1b8] hover:text-[#e6f1f8]',
              )}
            >
              <span>Chat</span>
              {chat.unread > 0 && sideTab !== 'chat' && (
                <span className="rounded-full bg-[#06d6f0] px-1.5 py-0.2 font-mono text-[10px] font-bold text-[#041016]">
                  {chat.unread > 99 ? '99+' : chat.unread}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={sideTab === 'participants'}
              onClick={() => setSideTab('participants')}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 border-b-2 py-2.5 transition-colors',
                sideTab === 'participants'
                  ? 'border-[#06d6f0] text-[#06d6f0]'
                  : 'border-transparent text-[#8ba1b8] hover:text-[#e6f1f8]',
              )}
            >
              <span>Participantes ({participants.length})</span>
            </button>

            <Tooltip content={TOOLTIPS.closeSidePanel}>
              <button
                type="button"
                onClick={closeSidePanel}
                aria-label={TOOLTIPS.closeSidePanel}
                className="mr-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#8ba1b8] transition-colors hover:bg-white/5 hover:text-[#e6f1f8] lg:hidden"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Tooltip>
          </div>

          {/* Conteúdo da aba Chat (mantido montado para preservar rascunho/scroll) */}
          <div className={cn('min-h-0 flex-1 flex-col', sideTab === 'chat' ? 'flex' : 'hidden')}>
            {/* Aviso fixo (T15/T24/T7): diz se o chat fica salvo (com conta) ou some ao sair (anônimo). */}
            <p className="flex shrink-0 items-start gap-2 border-b border-[#172433] bg-[#0c131d] px-3 py-2 text-[11px] leading-snug text-[#9db2c7]">
              <Info className="mt-px h-3.5 w-3.5 shrink-0 text-[#06d6f0]" aria-hidden="true" />
              <span>{chat.mode === 'persisted' ? CALL_CHAT_SAVED_NOTICE : CALL_CHAT_NOTICE}</span>
            </p>
            {/* Erros do chat salvo (carga, envio, tempo real): visíveis no painel (T25). */}
            {chat.problem && (
              <div
                role="alert"
                className="flex shrink-0 items-start gap-2 border-b border-velt-error/30 bg-velt-error/10 px-3 py-2 text-[11px] leading-snug text-velt-error"
              >
                <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">{chat.problem.text}</span>
                {chat.problem.action === 'reload' ? (
                  <button
                    type="button"
                    onClick={chat.reload}
                    className="shrink-0 rounded-md px-1.5 py-0.5 font-semibold underline-offset-2 hover:underline"
                  >
                    {ERRORS.callChatLoadFailed.action}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={chat.dismissProblem}
                    aria-label={TOOLTIPS.dismissNotice}
                    title={TOOLTIPS.dismissNotice}
                    className="shrink-0 rounded-md p-0.5 hover:bg-velt-error/15"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
            <ChatMessageList
              entries={chat.entries}
              unread={chat.unread}
              active={sidePanelOpen && sideTab === 'chat'}
              onAtBottomChange={setChatAtBottom}
              onRetry={chat.retry}
              onDiscard={chat.discard}
            />
            <ChatComposer
              ref={chatInputRef}
              onSend={chat.send}
              connected={chat.connected}
              closed={chat.closed}
            />
          </div>

          {/* Conteúdo da aba Participantes (com ping P2P e controle de volume por peer) */}
          {sideTab === 'participants' && (
            <div className="flex-1 space-y-2 overflow-y-auto p-3 text-xs">
              {participants.map((p) => {
                const isLocal = p.userId === userId;
                return (
                  <div
                    key={p.userId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#152232] bg-[#0f1924] px-2.5 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Avatar
                        name={p.nickname}
                        size={24}
                        src={memberAvatars?.get(p.userId) ?? null}
                        decorative
                        className="border-[#0f1924]"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-medium text-[#e6f1f8]">
                            {p.nickname}
                            {isLocal ? ' (Você)' : ''}
                          </span>
                          {p.screenStream && (
                            <span className="rounded bg-[#06d6f0]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#06d6f0]">
                              Stream
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <PeerLatencyBadge peerConnection={p.peerConnection} isLocal={isLocal} />
                      {!isLocal && <ParticipantVolume nickname={p.nickname} />}
                      {p.isMuted && (
                        <Tooltip content={TOOLTIPS.participantMuted}>
                          <span role="img" aria-label={peerMuted(p.nickname)} className="inline-flex">
                            <MicOff className="h-3.5 w-3.5 text-[#f87171]" aria-hidden="true" />
                          </span>
                        </Tooltip>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>
      </div>

      {/* Dock centralizado de controles */}
      <ControlsBar
        isMuted={!micOn}
        isCameraOff={!camOn}
        onToggleMute={onToggleMute}
        onToggleCamera={onToggleCamera}
        onOpenDevices={onOpenDevices}
        onLeave={onLeave}
        globalShortcuts={globalShortcuts}
        onHideToTray={onHideToTray}
        ptt={ptt}
        micUnavailable={!micAvailable}
        isScreenSharing={isSharing}
        onToggleScreenShare={share.supported ? () => (isSharing ? share.stop() : void share.start()) : undefined}
        onReplaceScreenShare={share.supported ? () => void share.start() : undefined}
        screenSharePicking={share.state.status === 'picking'}
        screenShareHint={audioHint(share.audio)}
        chatOpen={sidePanelOpen}
        chatUnread={chat.unread}
        onToggleChat={toggleSidePanel}
        chatPanelId="velt-call-side-panel"
        chatToggleRef={chatToggleRef}
      />
    </div>
  );
}
