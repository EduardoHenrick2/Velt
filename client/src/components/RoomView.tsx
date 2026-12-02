// client/src/components/RoomView.tsx
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { ChevronLeft, LoaderCircle, MonitorOff, TriangleAlert, Users, X } from 'lucide-react';

import { debugLog } from '../lib/debugLog';
import { useRoomChat } from '../hooks/useRoomChat';
import { useScreenShare } from '../hooks/useScreenShare';
import { useSignaling } from '../hooks/useSignaling';
import { useWebRTC } from '../hooks/useWebRTC';
import type { MediaStatus } from '../services/mediaRecovery';
import { audioHint } from '../services/screenShare';
import { loadIceServers } from '../services/webrtcConfig';
import { useVeltCallStore } from '../store/useVeltCallStore';
import { CloseCode } from '../types/protocol';
import { ChatToggleButton } from './chat/ChatToggleButton';
import { ControlsBar } from './ControlsBar';
import type { PttControls } from './ControlsBar';
import { Button } from './ui/Button';
import { VeltLogo } from './ui/VeltLogo';
import { MAX_ROOM_USERS } from '../services/roomLimits';
import type { GridParticipant } from './VideoGrid';

const VideoGrid = lazy(() =>
  import('./VideoGrid').then((mod) => ({ default: mod.VideoGrid })),
);
const ChatPanel = lazy(() =>
  import('./chat/ChatPanel').then((mod) => ({ default: mod.ChatPanel })),
);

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
  /** O servidor recusou o token (4005): a sessão de login acabou. */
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

/** Quanto tempo o aviso "compartilhamento encerrado pelo sistema" fica na tela. */
const ENDED_NOTICE_MS = 6000;

/** Quanto tempo o aviso "fulano foi para outro canal" fica na tela. */
const MOVED_NOTICE_MS = 4000;

/**
 * Troca de canal sem ninguém na sala nova: nada de mídia para esperar, então o
 * aviso "Migrando..." some pouco depois da confirmação do servidor (um piscar
 * mais curto que isso pareceria falha).
 */
const EMPTY_ROOM_SETTLE_MS = 400;

/** Teto do aviso "Migrando...": se a mídia de um peer demora mais, a troca já valeu. */
const TRANSITION_PEER_WAIT_MS = 3000;

/** Teto absoluto, para o aviso nunca ficar preso (ex.: sinalização fora do ar durante a troca). */
const TRANSITION_HARD_CAP_MS = 8000;

const INITIAL_MEDIA: RemotePeer['media'] = { status: 'connecting', attempt: 0, maxAttempts: 0 };

/**
 * O servidor não diz se a senha estava errada, faltando ou sobrando (sala
 * aberta), de propósito. A mensagem cobre os três casos.
 */
export const WRONG_PASSWORD_MESSAGE =
  'Senha incorreta. Se a sala não tem senha, deixe o campo em branco.';

function rejectionMessage(code: number | null): string {
  switch (code) {
    case CloseCode.RoomFull:
      return `A sala está cheia (máximo de ${MAX_ROOM_USERS} participantes).`;
    case CloseCode.DuplicateUser:
      // Improvável: cada conexão usa um id aleatório novo.
      return 'Conflito de sessão com o servidor. Saia e entre novamente.';
    case CloseCode.InvalidProtocol:
      return 'O servidor recusou os dados de entrada (sala, apelido ou senha inválidos).';
    case CloseCode.WrongPassword:
      return WRONG_PASSWORD_MESSAGE;
    case CloseCode.Unauthorized:
      return 'Sua sessão expirou. Entre de novo para continuar.';
    case CloseCode.SessionReplaced:
      return 'Você entrou nesta sala em outro lugar (outra aba ou dispositivo). Esta conexão foi encerrada.';
    default:
      return 'O servidor recusou a conexão.';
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

function formatElapsed(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

/** Sala: liga os hooks de sinalização/WebRTC à grade de vídeo e à barra de controles. */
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
  onUnauthorized,
  onWrongPassword,
  transmitting = micOn,
  micAvailable = true,
  ptt,
  focusMode = false,
  onBack,
}: RoomViewProps) {
  const [peers, setPeers] = useState<Map<string, RemotePeer>>(new Map());
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    setElapsedSeconds(0);
    const id = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [room]);

  // STUN/TURN vêm do servidor (credencial TURN temporária). A sinalização só
  // abre depois da primeira busca (ou da falha/timeout dela), para os peers já
  // nascerem com o TURN. A credencial é renovada antes de expirar.
  const [iceReady, setIceReady] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let renewTimer: number | undefined;
    const load = (): void => {
      void loadIceServers(controller.signal).then((ttlSeconds) => {
        if (controller.signal.aborted) return;
        setIceReady(true);
        if (ttlSeconds > 0) {
          // Renova com 80% da validade (limitado ao máximo do setTimeout).
          renewTimer = window.setTimeout(load, Math.min(ttlSeconds * 800, 2_147_483_647));
        }
      });
    };
    load();
    return () => {
      controller.abort();
      window.clearTimeout(renewTimer);
    };
  }, []);

  // O userId é gerado pelo useSignaling e muda a cada (re)conexão.
  const signaling = useSignaling({ room, nickname, password, token, enabled: iceReady });
  const { userId } = signaling;

  // Chat da sala (components/chat): painel lateral no desktop, tela cheia no celular.
  // Carregado sob demanda na primeira abertura e mantido montado depois (guarda rascunho/scroll).
  const chat = useRoomChat(signaling);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMounted, setChatMounted] = useState(false);
  const chatToggleRef = useRef<HTMLButtonElement>(null);
  const openChat = (): void => {
    setChatMounted(true);
    setChatOpen(true);
  };
  const closeChat = (): void => {
    setChatOpen(false);
    chatToggleRef.current?.focus();
  };

  // Senha recusada: volta para a tela de entrada, onde o usuário corrige a senha.
  const wrongPassword =
    signaling.connectionStatus === 'rejected' && signaling.closeCode === CloseCode.WrongPassword;
  const onWrongPasswordRef = useRef(onWrongPassword);
  onWrongPasswordRef.current = onWrongPassword;
  useEffect(() => {
    if (wrongPassword) onWrongPasswordRef.current?.();
  }, [wrongPassword]);

  // Token recusado: a sessão de login acabou, quem chamou decide (em geral, sair da conta).
  const unauthorized =
    signaling.connectionStatus === 'rejected' && signaling.closeCode === CloseCode.Unauthorized;
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;
  useEffect(() => {
    if (unauthorized) onUnauthorizedRef.current?.();
  }, [unauthorized]);

  // Compartilhamento de tela. Vive na sala: sair (desmontar) encerra a captura,
  // inclusive com o seletor nativo ainda aberto.
  const share = useScreenShare();
  const { stop: stopShare } = share;
  const screenStream = share.state.stream;
  const isSharing = screenStream !== null;

  // A sala foi recusada (cheia, senha...): nada deve continuar capturando.
  const rejected = signaling.connectionStatus === 'rejected';
  useEffect(() => {
    if (rejected) stopShare();
  }, [rejected, stopShare]);

  // A tela compartilhada não acompanha a troca de canal: quem mostrava a tela
  // para um canal não a mostra, sem querer, para outro (talvez de outro
  // servidor). Câmera e microfone seguem como estavam.
  const previousRoomRef = useRef(room);
  useEffect(() => {
    if (previousRoomRef.current === room) return;
    previousRoomRef.current = room;
    stopShare();
  }, [room, stopShare]);

  // Aviso curto quando alguém sai da sala indo para outro canal (channel_switch).
  const [movedNotice, setMovedNotice] = useState<string | null>(null);
  useEffect(() => {
    if (movedNotice === null) return;
    const timer = window.setTimeout(() => setMovedNotice(null), MOVED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [movedNotice]);

  // Aviso de fim pelo sistema/navegador some sozinho.
  const { dismiss: dismissShareNotice } = share;
  const endedBySystem = share.state.endedBy === 'ended';
  useEffect(() => {
    if (!endedBySystem) return;
    const timer = window.setTimeout(dismissShareNotice, ENDED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [endedBySystem, dismissShareNotice]);

  const { getPeerConnection, retryPeer } = useWebRTC({
    localStream,
    screenStream,
    signaling,
    onRemoteStream: (peerId, stream) => {
      setPeers((prev) => updatePeer(prev, peerId, { stream }));
    },
    onRemoteScreen: (peerId, screen) => {
      setPeers((prev) => (prev.has(peerId) || screen ? updatePeer(prev, peerId, { screen }) : prev));
    },
    onPeerJoin: (peerId, peerNickname) => {
      // Uma nova sessão do mesmo peer começa sem stream.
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
    onPeerSwitched: (_peerId, peerNickname) => {
      setMovedNotice(`${peerNickname} foi para outro canal.`);
    },
    onPeerMediaStatusChange: (peerId, status, attempt, maxAttempts) => {
      setPeers((prev) => (prev.has(peerId) ? updatePeer(prev, peerId, { media: { status, attempt, maxAttempts } }) : prev));
    },
    onPeerLeave: (peerId) => {
      setPeers((prev) => {
        if (!prev.has(peerId)) return prev;
        const next = new Map(prev);
        next.delete(peerId);
        return next;
      });
    },
    onPeerConnectionStateChange: (peerId, state) => {
      setPeers((prev) => updatePeer(prev, peerId, { connectionState: state }));
    },
  });

  // --- Troca de canal: quando o aviso "Migrando..." termina -----------------
  // A troca começa no clique (App) e termina quando a mídia do canal novo flui:
  // o primeiro peer conectado, ou, se a sala está vazia, logo depois de o
  // servidor confirmar. Só vale depois de a troca ter sido vista em andamento
  // no sinalizador: antes disso `peers` ainda é da sala antiga.
  const transition = useVeltCallStore((state) => state.transition);
  const endTransition = useVeltCallStore((state) => state.endTransition);
  const switching = signaling.isSwitching;
  const signalingUp = signaling.connectionStatus === 'connected';
  const anyPeerConnected = [...peers.values()].some((peer) => peer.connectionState === 'connected');
  const peerCount = peers.size;
  const transitionStartedAt = transition?.startedAt ?? null;
  // Início da troca para a qual o sinalizador já esteve "trocando" (identifica a troca).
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
      // Mostra o que os outros ouvem: com o PTT solto, o quadro local aparece mutado.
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
      onRetryMedia: retryPeer, // estável: não quebra o memo do VideoTile
      screenStream: peer.screen,
    })),
  ];

  const isLiveConnected = iceReady && signaling.connectionStatus === 'connected';

  return (
    <div className="velt-ambient relative flex h-full min-h-0 flex-col">
      {/* HUD flutuante em pílulas de vidro (Tela 3 · v4) */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 pb-1 pt-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          {!focusMode &&
            (onBack ? (
              <button
                type="button"
                onClick={onBack}
                aria-label="Voltar ao servidor mantendo a chamada"
                className="velt-glass flex min-h-control-sm max-w-[300px] items-center gap-1.5 rounded-full px-3.5 text-left transition-colors hover:border-velt-accent"
              >
                <ChevronLeft className="h-4 w-4 shrink-0 text-velt-text-secondary" aria-hidden="true" />
                <VeltLogo variant="glyph" size={18} decorative />
                <span className="truncate font-display text-sm font-bold text-velt-text-primary" title={roomLabel ?? room}>
                  {roomLabel ?? room}
                </span>
              </button>
            ) : (
              <div className="velt-glass flex min-h-control-sm max-w-[300px] items-center gap-2 rounded-full px-3.5">
                <VeltLogo variant="glyph" size={18} decorative />
                <span className="truncate font-display text-sm font-bold text-velt-text-primary" title={roomLabel ?? room}>
                  {roomLabel ?? room}
                </span>
              </div>
            ))}
        </div>

        <div
          role="status"
          className={
            isLiveConnected
              ? 'velt-glass flex min-h-control-sm items-center gap-2 rounded-full border-velt-live px-3.5 text-velt-live'
              : 'velt-glass flex min-h-control-sm items-center gap-2 rounded-full border-velt-accent/60 px-3.5 text-velt-accent'
          }
        >
          <span
            aria-hidden="true"
            className={
              isLiveConnected
                ? 'h-2 w-2 shrink-0 rounded-full bg-velt-live'
                : 'h-2 w-2 shrink-0 animate-pulse rounded-full bg-velt-accent'
            }
          />
          <span className="font-mono text-xs font-bold tracking-[0.08em]">
            {isLiveConnected ? 'AO VIVO' : 'CONECTANDO'}
          </span>
          {isLiveConnected && <span className="velt-data text-velt-live">{formatElapsed(elapsedSeconds)}</span>}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {!focusMode && (
            <span
              className="velt-glass flex min-h-control-sm items-center gap-1.5 rounded-full px-3.5 text-sm text-velt-text-primary"
              aria-label={`${participants.length} de ${MAX_ROOM_USERS} participantes`}
            >
              <Users className="h-4 w-4 text-velt-text-secondary" aria-hidden="true" />
              <span className="velt-data">
                {participants.length}/{MAX_ROOM_USERS}
              </span>
            </span>
          )}
          <div className="velt-glass flex min-h-control-sm items-center rounded-full px-1">
            <ChatToggleButton
              ref={chatToggleRef}
              open={chatOpen}
              unread={chat.unread}
              onToggle={() => (chatOpen ? closeChat() : openChat())}
              panelId="velt-chat-panel"
            />
          </div>
        </div>
      </header>

      {/* Região "polite" sempre montada: leitores de tela anunciam o texto quando ele aparece. */}
      <div role="status" aria-live="polite" className="empty:hidden">
        {transition && (
          <div className="velt-glass mx-4 mt-2 flex animate-fade-in items-center gap-3 rounded-full px-4 py-2 text-sm text-velt-text-secondary motion-reduce:animate-none">
            <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-velt-accent motion-reduce:animate-none" aria-hidden="true" />
            <span className="min-w-0 truncate">Migrando para o canal {transition.channelName}...</span>
          </div>
        )}
        {!transition && movedNotice && (
          <div className="velt-glass mx-4 mt-2 flex animate-fade-in items-center gap-3 rounded-full px-4 py-2 text-sm text-velt-text-secondary motion-reduce:animate-none">
            <span className="min-w-0 truncate">{movedNotice}</span>
          </div>
        )}
      </div>

      {signaling.connectionStatus === 'rejected' && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-center gap-3 rounded-sm border border-velt-error/40 bg-velt-error/10 px-4 py-3 text-sm text-velt-error"
        >
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{rejectionMessage(signaling.closeCode)}</span>
          <Button size="sm" shape="cut" onClick={onLeave}>
            Voltar
          </Button>
        </div>
      )}

      {share.state.error && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-center gap-3 rounded-sm border border-velt-error/40 bg-velt-error/10 px-4 py-3 text-sm text-velt-error"
        >
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{share.state.error}</span>
          <button type="button" onClick={share.dismiss} aria-label="Fechar aviso" className="rounded-sm p-1 hover:bg-velt-error/10">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {endedBySystem && (
        <div
          role="status"
          className="velt-glass mx-4 mt-3 flex items-center gap-3 rounded-sm px-4 py-3 text-sm text-velt-text-secondary"
        >
          <MonitorOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">O compartilhamento de tela foi encerrado pelo navegador ou pelo sistema.</span>
          <button type="button" onClick={share.dismiss} aria-label="Fechar aviso" className="rounded-sm p-1 hover:bg-velt-bg-primary">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* pb reserva o espaço do dock flutuante. */}
      <div className="flex min-h-0 flex-1 pb-24 sm:pb-28">
        <main className="min-h-0 min-w-0 flex-1">
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center gap-2 text-sm text-velt-text-secondary" role="status">
                <LoaderCircle className="h-4 w-4 animate-spin text-velt-accent" aria-hidden="true" />
                Carregando grade de vídeo...
              </div>
            }
          >
            <VideoGrid participants={participants} localUserId={userId} audioOutputId={audioOutputId} />
          </Suspense>
        </main>
        {chatMounted && (
          <Suspense fallback={null}>
            <ChatPanel id="velt-chat-panel" chat={chat} open={chatOpen} onClose={closeChat} />
          </Suspense>
        )}
      </div>

      <ControlsBar
        isMuted={!micOn}
        isCameraOff={!camOn}
        onToggleMute={onToggleMute}
        onToggleCamera={onToggleCamera}
        onOpenDevices={onOpenDevices}
        onLeave={onLeave}
        connectionStatus={iceReady ? signaling.connectionStatus : 'connecting'}
        globalShortcuts={globalShortcuts}
        onHideToTray={onHideToTray}
        ptt={ptt}
        micUnavailable={!micAvailable}
        isScreenSharing={isSharing}
        onToggleScreenShare={share.supported ? () => (isSharing ? share.stop() : void share.start()) : undefined}
        onReplaceScreenShare={share.supported ? () => void share.start() : undefined}
        screenSharePicking={share.state.status === 'picking'}
        screenShareHint={audioHint(share.audio)}
      />
    </div>
  );
}
