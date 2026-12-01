// client/src/components/RoomView.tsx
import { useState } from 'react';
import { Mic, MicOff, PhoneOff, TriangleAlert, Users, Video, VideoOff } from 'lucide-react';

import { cn } from '../lib/utils';
import { useSignaling } from '../hooks/useSignaling';
import type { SignalingStatus } from '../hooks/useSignaling';
import { useWebRTC } from '../hooks/useWebRTC';
import { CloseCode } from '../types/protocol';
import { VideoGrid } from './VideoGrid';
import type { GridParticipant } from './VideoGrid';

export interface RoomViewProps {
  room: string;
  userId: string;
  nickname: string;
  localStream: MediaStream;
  onLeave: () => void;
}

interface RemotePeer {
  nickname: string | null;
  stream: MediaStream | null;
  connectionState: RTCPeerConnectionState | undefined;
}

const STATUS_UI: Record<SignalingStatus, { label: string; dot: string; text: string }> = {
  connecting: { label: 'Conectando...', dot: 'velt-status-connecting', text: 'text-velt-accent' },
  reconnecting: { label: 'Reconectando...', dot: 'velt-status-connecting', text: 'text-velt-accent' },
  connected: { label: 'Conectado', dot: 'velt-status-connected', text: 'text-velt-text-secondary' },
  closed: { label: 'Desconectado', dot: 'velt-status-disconnected', text: 'text-velt-error' },
  rejected: { label: 'Recusado', dot: 'velt-status-disconnected', text: 'text-velt-error' },
};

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

/** Sala: liga os hooks de sinalização/WebRTC à grade de vídeo e aos controles. */
export function RoomView({ room, userId, nickname, localStream, onLeave }: RoomViewProps) {
  const [peers, setPeers] = useState<Map<string, RemotePeer>>(new Map());
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);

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

  const toggleMic = (): void => {
    const next = !micOn;
    localStream.getAudioTracks().forEach((track) => {
      track.enabled = next;
    });
    setMicOn(next);
  };

  const toggleCam = (): void => {
    const next = !camOn;
    localStream.getVideoTracks().forEach((track) => {
      track.enabled = next;
    });
    setCamOn(next);
  };

  const participants: GridParticipant[] = [
    {
      userId,
      nickname,
      stream: localStream,
      isMuted: !micOn,
      isCameraOff: !camOn,
    },
    ...[...peers.entries()].map(([peerId, peer]) => ({
      userId: peerId,
      nickname: peer.nickname ?? `Participante ${peerId.slice(0, 4)}`,
      stream: peer.stream,
      connectionState: peer.connectionState,
      peerConnection: getPeerConnection(peerId),
    })),
  ];

  const status = STATUS_UI[signaling.connectionStatus];
  const rejected = signaling.connectionStatus === 'rejected';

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
        <div className="flex items-center gap-4 text-sm">
          <span className="flex items-center gap-1.5 text-velt-text-secondary" aria-label={`${participants.length} participantes`}>
            <Users className="h-4 w-4" aria-hidden="true" />
            <span className="font-mono tabular-nums">{participants.length}/6</span>
          </span>
          <span className={cn('flex items-center gap-2', status.text)} role="status">
            <span className={status.dot} aria-hidden="true" />
            {status.label}
          </span>
        </div>
      </header>

      {rejected && (
        <div
          role="alert"
          className="mx-4 mt-4 flex items-center gap-3 rounded-md border border-velt-error/30 bg-velt-error/10 px-4 py-3 text-sm text-velt-error"
        >
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{rejectionMessage(signaling.closeCode)}</span>
          <button type="button" className="velt-btn-secondary py-1 text-xs" onClick={onLeave}>
            Voltar
          </button>
        </div>
      )}

      <main className="min-h-0 flex-1">
        <VideoGrid participants={participants} localUserId={userId} />
      </main>

      <footer className="flex h-20 shrink-0 items-center justify-center gap-3 border-t border-velt-border">
        <button
          type="button"
          onClick={toggleMic}
          aria-pressed={!micOn}
          aria-label={micOn ? 'Desligar microfone' : 'Ligar microfone'}
          title={micOn ? 'Desligar microfone' : 'Ligar microfone'}
          className={cn('velt-btn-secondary p-3', !micOn && 'border-velt-error text-velt-error hover:border-velt-error hover:text-velt-error')}
        >
          {micOn ? <Mic className="h-5 w-5" aria-hidden="true" /> : <MicOff className="h-5 w-5" aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={toggleCam}
          aria-pressed={!camOn}
          aria-label={camOn ? 'Desligar câmera' : 'Ligar câmera'}
          title={camOn ? 'Desligar câmera' : 'Ligar câmera'}
          className={cn('velt-btn-secondary p-3', !camOn && 'border-velt-error text-velt-error hover:border-velt-error hover:text-velt-error')}
        >
          {camOn ? <Video className="h-5 w-5" aria-hidden="true" /> : <VideoOff className="h-5 w-5" aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={onLeave}
          aria-label="Sair da sala"
          title="Sair da sala"
          className="velt-btn-danger flex items-center gap-2 p-3"
        >
          <PhoneOff className="h-5 w-5" aria-hidden="true" />
          <span className="hidden text-sm sm:inline">Sair</span>
        </button>
      </footer>
    </div>
  );
}
