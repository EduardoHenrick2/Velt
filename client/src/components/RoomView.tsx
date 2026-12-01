// client/src/components/RoomView.tsx
import { useEffect, useRef, useState } from 'react';
import { TriangleAlert, Users } from 'lucide-react';

import { useRoomChat } from '../hooks/useRoomChat';
import { useSignaling } from '../hooks/useSignaling';
import { useWebRTC } from '../hooks/useWebRTC';
import type { MediaStatus } from '../services/mediaRecovery';
import { loadIceServers } from '../services/webrtcConfig';
import { CloseCode } from '../types/protocol';
import { ChatPanel } from './chat/ChatPanel';
import { ChatToggleButton } from './chat/ChatToggleButton';
import { ControlsBar } from './ControlsBar';
import type { PttControls } from './ControlsBar';
import { Button } from './ui/Button';
import { VideoGrid } from './VideoGrid';
import type { GridParticipant } from './VideoGrid';

export interface RoomViewProps {
  room: string;
  nickname: string;
  /** Senha da sala ('' = sala aberta). Vai para o servidor em cada (re)conexão. */
  password?: string;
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
}

interface RemotePeer {
  nickname: string | null;
  stream: MediaStream | null;
  connectionState: RTCPeerConnectionState | undefined;
  /** Estado da mídia com a recuperação automática (useWebRTC). */
  media: { status: MediaStatus; attempt: number; maxAttempts: number };
}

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
      return 'A sala está cheia (máximo de 6 participantes).';
    case CloseCode.DuplicateUser:
      // Improvável: cada conexão usa um id aleatório novo.
      return 'Conflito de sessão com o servidor. Saia e entre novamente.';
    case CloseCode.InvalidProtocol:
      return 'O servidor recusou os dados de entrada (sala, apelido ou senha inválidos).';
    case CloseCode.WrongPassword:
      return WRONG_PASSWORD_MESSAGE;
    default:
      return 'O servidor recusou a conexão.';
  }
}

function updatePeer(
  peers: Map<string, RemotePeer>,
  id: string,
  patch: Partial<RemotePeer>,
): Map<string, RemotePeer> {
  const current = peers.get(id) ?? { nickname: null, stream: null, connectionState: undefined, media: INITIAL_MEDIA };
  return new Map(peers).set(id, { ...current, ...patch });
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
  onWrongPassword,
  transmitting = micOn,
  micAvailable = true,
  ptt,
}: RoomViewProps) {
  const [peers, setPeers] = useState<Map<string, RemotePeer>>(new Map());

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
  const signaling = useSignaling({ room, nickname, password, enabled: iceReady });
  const { userId } = signaling;

  // Chat da sala (components/chat): painel lateral no desktop, tela cheia no celular.
  const chat = useRoomChat(signaling);
  const [chatOpen, setChatOpen] = useState(false);
  const chatToggleRef = useRef<HTMLButtonElement>(null);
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

  const { getPeerConnection, retryPeer } = useWebRTC({
    localStream,
    signaling,
    onRemoteStream: (peerId, stream) => {
      setPeers((prev) => updatePeer(prev, peerId, { stream }));
    },
    onPeerJoin: (peerId, peerNickname) => {
      // Uma nova sessão do mesmo peer começa sem stream.
      setPeers((prev) =>
        updatePeer(prev, peerId, {
          nickname: peerNickname,
          stream: null,
          connectionState: undefined,
          media: INITIAL_MEDIA,
        }),
      );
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

  const participants: GridParticipant[] = [
    {
      userId,
      nickname,
      stream: localStream,
      // Mostra o que os outros ouvem: com o PTT solto, o quadro local aparece mutado.
      isMuted: !transmitting,
      isCameraOff: !camOn,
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
    })),
  ];

  return (
    <div className="flex h-dvh flex-col bg-velt-bg-primary">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-velt-border px-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="text-lg font-semibold tracking-tight">
            Velt<span className="text-velt-accent">.</span>
          </span>
          <span className="truncate font-mono text-sm text-velt-text-secondary" title={room}>
            {room}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span
            className="flex items-center gap-1.5 text-sm text-velt-text-secondary"
            aria-label={`${participants.length} de 6 participantes`}
          >
            <Users className="h-4 w-4" aria-hidden="true" />
            <span className="font-mono tabular-nums">{participants.length}/6</span>
          </span>
          <ChatToggleButton
            ref={chatToggleRef}
            open={chatOpen}
            unread={chat.unread}
            onToggle={() => (chatOpen ? closeChat() : setChatOpen(true))}
            panelId="velt-chat-panel"
          />
        </div>
      </header>

      {signaling.connectionStatus === 'rejected' && (
        <div
          role="alert"
          className="mx-4 mt-4 flex items-center gap-3 rounded-md border border-velt-error/30 bg-velt-error/10 px-4 py-3 text-sm text-velt-error"
        >
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{rejectionMessage(signaling.closeCode)}</span>
          <Button size="sm" onClick={onLeave}>
            Voltar
          </Button>
        </div>
      )}

      {/* pb reserva o espaço da ControlsBar fixa. */}
      <div className="flex min-h-0 flex-1 pb-16 sm:pb-20">
        <main className="min-h-0 min-w-0 flex-1">
          <VideoGrid participants={participants} localUserId={userId} audioOutputId={audioOutputId} />
        </main>
        <ChatPanel id="velt-chat-panel" chat={chat} open={chatOpen} onClose={closeChat} />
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
      />
    </div>
  );
}
