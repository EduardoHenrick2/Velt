// client/src/components/RoomView.tsx
import { useState } from 'react';
import { TriangleAlert, Users } from 'lucide-react';

import { useSignaling } from '../hooks/useSignaling';
import { useWebRTC } from '../hooks/useWebRTC';
import { CloseCode } from '../types/protocol';
import { ControlsBar } from './ControlsBar';
import { Button } from './ui/Button';
import { VideoGrid } from './VideoGrid';
import type { GridParticipant } from './VideoGrid';

export interface RoomViewProps {
  room: string;
  userId: string;
  nickname: string;
  localStream: MediaStream;
  micOn: boolean;
  camOn: boolean;
  /** A stream local tem track de áudio / vídeo. Sem ela, o botão correspondente fica desabilitado. */
  hasAudio: boolean;
  hasVideo: boolean;
  /** Aviso de entrada parcial (sem câmera e/ou microfone). */
  notice?: string | null;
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
}

interface RemotePeer {
  nickname: string | null;
  stream: MediaStream | null;
  connectionState: RTCPeerConnectionState | undefined;
}

function rejectionMessage(code: number | null): string {
  switch (code) {
    case CloseCode.RoomFull:
      return 'A sala está cheia (máximo de 6 participantes).';
    case CloseCode.DuplicateUser:
      return 'Esta sessão já está conectada à sala. Saia e entre novamente.';
    case CloseCode.InvalidProtocol:
      return 'O servidor recusou os dados de entrada (sala ou apelido inválidos).';
    default:
      return 'O servidor recusou a conexão.';
  }
}

function updatePeer(
  peers: Map<string, RemotePeer>,
  id: string,
  patch: Partial<RemotePeer>,
): Map<string, RemotePeer> {
  const current = peers.get(id) ?? { nickname: null, stream: null, connectionState: undefined };
  return new Map(peers).set(id, { ...current, ...patch });
}

/** Sala: liga os hooks de sinalização/WebRTC à grade de vídeo e à barra de controles. */
export function RoomView({
  room,
  userId,
  nickname,
  localStream,
  micOn,
  camOn,
  hasAudio,
  hasVideo,
  notice = null,
  audioOutputId,
  onToggleMute,
  onToggleCamera,
  onOpenDevices,
  onLeave,
  globalShortcuts,
  onHideToTray,
}: RoomViewProps) {
  const [peers, setPeers] = useState<Map<string, RemotePeer>>(new Map());

  const signaling = useSignaling({ room, userId, nickname });

  const { getPeerConnection } = useWebRTC({
    localStream,
    signaling,
    onRemoteStream: (peerId, stream) => {
      setPeers((prev) => updatePeer(prev, peerId, { stream }));
    },
    onPeerJoin: (peerId, peerNickname) => {
      // Uma nova sessão do mesmo peer começa sem stream.
      setPeers((prev) =>
        updatePeer(prev, peerId, { nickname: peerNickname, stream: null, connectionState: undefined }),
      );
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
      isMuted: !micOn,
      isCameraOff: !camOn || !hasVideo,
      cameraUnavailable: !hasVideo,
    },
    ...[...peers.entries()].map(([peerId, peer]) => ({
      userId: peerId,
      nickname: peer.nickname ?? `Participante ${peerId.slice(0, 4)}`,
      stream: peer.stream,
      connectionState: peer.connectionState,
      peerConnection: getPeerConnection(peerId),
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
        <span
          className="flex items-center gap-1.5 text-sm text-velt-text-secondary"
          aria-label={`${participants.length} de 6 participantes`}
        >
          <Users className="h-4 w-4" aria-hidden="true" />
          <span className="font-mono tabular-nums">{participants.length}/6</span>
        </span>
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

      {notice && (
        <div
          role="status"
          className="mx-4 mt-4 flex items-center gap-3 rounded-md border border-velt-warning/30 bg-velt-warning/10 px-4 py-3 text-sm text-velt-warning"
        >
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{notice}</span>
        </div>
      )}

      {/* pb reserva o espaço da ControlsBar fixa. */}
      <main className="min-h-0 flex-1 pb-16 sm:pb-20">
        <VideoGrid participants={participants} localUserId={userId} audioOutputId={audioOutputId} />
      </main>

      <ControlsBar
        isMuted={!micOn}
        isCameraOff={!camOn}
        micDisabled={!hasAudio}
        cameraDisabled={!hasVideo}
        onToggleMute={onToggleMute}
        onToggleCamera={onToggleCamera}
        onOpenDevices={onOpenDevices}
        onLeave={onLeave}
        connectionStatus={signaling.connectionStatus}
        globalShortcuts={globalShortcuts}
        onHideToTray={onHideToTray}
      />
    </div>
  );
}
