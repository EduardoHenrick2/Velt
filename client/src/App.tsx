// client/src/App.tsx
// Smoke Test App (Fase 2.5): valida Go Server <-> WebSocket <-> P2P <-> mídia.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';

import { QualityIndicator } from './components/QualityIndicator';
import { useSignaling } from './hooks/useSignaling';
import type { SignalingApi } from './hooks/useSignaling';
import { useWebRTC } from './hooks/useWebRTC';
import { useWebRTCStats } from './hooks/useWebRTCStats';
import { MessageType } from './types/protocol';
import type { OutgoingSignal, SignalMessage } from './types/protocol';

const MAX_LOGS = 200;
const DEFAULT_ROOM = 'sala-teste';

const MEDIA_CONSTRAINTS: MediaStreamConstraints = {
  video: {
    width: { ideal: 1920 },
    height: { ideal: 1080 },
    frameRate: { ideal: 60 },
  },
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
};

function shortId(id: string): string {
  return id.slice(0, 8);
}

function describeMediaError(error: unknown): string {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
        return 'Permissão de câmera/microfone negada. Libere o acesso nas configurações do navegador.';
      case 'NotFoundError':
        return 'Nenhuma câmera ou microfone encontrado.';
      case 'NotReadableError':
        return 'Câmera/microfone em uso por outro aplicativo.';
      case 'OverconstrainedError':
        return 'O dispositivo não suporta as restrições de mídia pedidas.';
      default:
        return `Erro ao acessar mídia: ${error.name} - ${error.message}`;
    }
  }
  if (error instanceof Error) return `Erro ao acessar mídia: ${error.message}`;
  return 'Erro desconhecido ao acessar mídia.';
}

function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/** <video> que liga o srcObject sem recriar o elemento. */
function StreamVideo({
  stream,
  muted,
  mirrored = false,
}: {
  stream: MediaStream;
  muted: boolean;
  mirrored?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch((error: unknown) => {
      console.warn('[Velt] App: video.play() rejected', error);
    });
    return () => {
      el.srcObject = null;
    };
  }, [stream]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      style={{
        width: 320,
        height: 180,
        background: '#000',
        transform: mirrored ? 'scaleX(-1)' : undefined,
      }}
    />
  );
}

interface RemoteTileProps {
  peerId: string;
  nickname: string | undefined;
  stream: MediaStream;
  connectionState: RTCPeerConnectionState | undefined;
  peerConnection: RTCPeerConnection | null;
}

function RemoteTile({ peerId, nickname, stream, connectionState, peerConnection }: RemoteTileProps) {
  const stats = useWebRTCStats({ peerConnection });
  return (
    <div className="border" style={{ padding: 8 }}>
      <div>
        {nickname ?? 'peer'} ({shortId(peerId)}) - {connectionState ?? 'unknown'}
      </div>
      <StreamVideo stream={stream} muted={false} />
      <QualityIndicator stats={stats} />
      <div style={{ fontFamily: 'monospace', fontSize: 12 }}>
        {(stats.bitrate / 1_000_000).toFixed(2)} Mbps | {stats.latency.toFixed(0)} ms RTT |{' '}
        {stats.fps.toFixed(0)} fps | loss {stats.packetLoss.toFixed(1)}%
        {stats.resolution ? ` | ${stats.resolution.width}x${stats.resolution.height}` : ''}
      </div>
    </div>
  );
}

interface RoomProps {
  room: string;
  userId: string;
  nickname: string;
  localStream: MediaStream;
  onLeave: () => void;
}

function Room({ room, userId, nickname, localStream, onLeave }: RoomProps) {
  const [logs, setLogs] = useState<string[]>([]);
  const [remoteStreams, setRemoteStreams] = useState<Map<string, MediaStream>>(new Map());
  const [peerNames, setPeerNames] = useState<Map<string, string>>(new Map());
  const [peerStates, setPeerStates] = useState<Map<string, RTCPeerConnectionState>>(new Map());
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);

  const addLog = useCallback((text: string): void => {
    const line = `${new Date().toLocaleTimeString()} ${text}`;
    setLogs((prev) => [...prev.slice(-(MAX_LOGS - 1)), line]);
  }, []);

  const onMessage = useCallback(
    (message: SignalMessage): void => {
      if (message.type === MessageType.Chat) return;
      addLog(`<- ${message.type} from ${shortId(message.sender)}`);
    },
    [addLog],
  );

  const signaling = useSignaling({
    room,
    userId,
    nickname,
    onMessage,
    onOpen: () => addLog('WebSocket open'),
    onClose: (code, reason) => addLog(`WebSocket closed code=${code} reason="${reason}"`),
    onError: () => addLog('WebSocket error'),
  });

  // Envolve sendSignal para logar as mensagens enviadas. Referência estável:
  // useWebRTC reinicia a malha se sendSignal mudar.
  const baseSend = signaling.sendSignal;
  const sendSignal = useCallback(
    (signal: OutgoingSignal): boolean => {
      addLog(`-> ${signal.type}${signal.target ? ` to ${shortId(signal.target)}` : ''}`);
      return baseSend(signal);
    },
    [baseSend, addLog],
  );
  const loggedSignaling = useMemo<SignalingApi>(
    () => ({ ...signaling, sendSignal }),
    [signaling, sendSignal],
  );

  const { getPeerConnection } = useWebRTC({
    localStream,
    signaling: loggedSignaling,
    onRemoteStream: (peerId, stream) => {
      console.log(`[Velt] App: remote stream from ${peerId}`, stream.getTracks().map((t) => t.kind));
      addLog(`Stream added from ${shortId(peerId)} (${stream.getTracks().map((t) => t.kind).join('+')})`);
      setRemoteStreams((prev) => new Map(prev).set(peerId, stream));
    },
    onPeerJoin: (peerId, peerNickname) => {
      console.log(`[Velt] App: peer joined ${peerId} (${peerNickname})`);
      addLog(`Peer joined: ${peerNickname} (${shortId(peerId)})`);
      setPeerNames((prev) => new Map(prev).set(peerId, peerNickname));
    },
    onPeerLeave: (peerId) => {
      console.log(`[Velt] App: peer left ${peerId}`);
      addLog(`Peer left: ${shortId(peerId)}`);
      setRemoteStreams((prev) => {
        const next = new Map(prev);
        next.delete(peerId);
        return next;
      });
      setPeerStates((prev) => {
        const next = new Map(prev);
        next.delete(peerId);
        return next;
      });
    },
    onPeerConnectionStateChange: (peerId, state) => {
      console.log(`[Velt] App: peer ${peerId} connection state: ${state}`);
      addLog(`Peer ${shortId(peerId)} state: ${state}`);
      setPeerStates((prev) => new Map(prev).set(peerId, state));
    },
  });

  const toggleMic = (): void => {
    const next = !micOn;
    localStream.getAudioTracks().forEach((track) => {
      track.enabled = next;
    });
    setMicOn(next);
    addLog(`Mic ${next ? 'ON' : 'OFF'}`);
  };

  const toggleCam = (): void => {
    const next = !camOn;
    localStream.getVideoTracks().forEach((track) => {
      track.enabled = next;
    });
    setCamOn(next);
    addLog(`Camera ${next ? 'ON' : 'OFF'}`);
  };

  return (
    <div className="flex gap-4" style={{ padding: 16, flexWrap: 'wrap' }}>
      <div style={{ flex: '1 1 680px' }}>
        <div className="flex gap-4" style={{ alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
          <strong>
            Sala: {room} | Você: {nickname} ({shortId(userId)})
          </strong>
          <span>
            Signaling: {signaling.connectionStatus}
            {signaling.closeCode !== null ? ` (code ${signaling.closeCode})` : ''}
          </span>
          <button type="button" className="border" onClick={toggleMic}>
            {micOn ? 'Mute Mic' : 'Unmute Mic'}
          </button>
          <button type="button" className="border" onClick={toggleCam}>
            {camOn ? 'Desligar Câmera' : 'Ligar Câmera'}
          </button>
          <button type="button" className="border" onClick={onLeave}>
            Sair
          </button>
        </div>

        <div className="flex gap-4" style={{ flexWrap: 'wrap' }}>
          <div className="border" style={{ padding: 8 }}>
            <div>Local (mic {micOn ? 'on' : 'off'}, cam {camOn ? 'on' : 'off'})</div>
            <StreamVideo stream={localStream} muted mirrored />
          </div>

          {[...remoteStreams.entries()].map(([peerId, stream]) => (
            <RemoteTile
              key={peerId}
              peerId={peerId}
              nickname={peerNames.get(peerId)}
              stream={stream}
              connectionState={peerStates.get(peerId)}
              peerConnection={getPeerConnection(peerId)}
            />
          ))}
        </div>
        {remoteStreams.size === 0 && <p>Aguardando outros participantes...</p>}
      </div>

      <div style={{ flex: '1 1 360px' }}>
        <strong>Logs</strong>
        <pre
          className="border"
          style={{ height: 480, overflow: 'auto', fontSize: 11, padding: 8, margin: 0 }}
        >
          {logs.join('\n')}
        </pre>
      </div>
    </div>
  );
}

export function App() {
  // useState com inicializador preserva o ID durante toda a sessão do componente.
  const [userId] = useState<string>(() => crypto.randomUUID());
  const [room, setRoom] = useState(DEFAULT_ROOM);
  const [nickname, setNickname] = useState('');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Espelho do stream para o cleanup de desmontagem. Em StrictMode o cleanup
  // simulado roda com o stream ainda null, então nada é parado indevidamente.
  const streamRef = useRef<MediaStream | null>(null);
  useEffect(
    () => () => {
      stopStream(streamRef.current);
      streamRef.current = null;
    },
    [],
  );

  const handleJoin = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (joining) return;

    const trimmedRoom = room.trim();
    if (!trimmedRoom) {
      setError('Informe um Room ID.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('getUserMedia indisponível. Use HTTPS ou localhost.');
      return;
    }

    setError(null);
    setJoining(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia(MEDIA_CONSTRAINTS);
      streamRef.current = stream;
      setLocalStream(stream);
      setRoom(trimmedRoom);
      setNickname((n) => n.trim() || `user-${userId.slice(0, 4)}`);
      setJoined(true);
    } catch (err: unknown) {
      console.error('[Velt] App: getUserMedia failed', err);
      setError(describeMediaError(err));
    } finally {
      setJoining(false);
    }
  };

  const handleLeave = useCallback((): void => {
    // Desmontar Room fecha o WebSocket e as RTCPeerConnections dos hooks.
    setJoined(false);
    stopStream(streamRef.current);
    streamRef.current = null;
    setLocalStream(null);
  }, []);

  if (joined && localStream) {
    return (
      <Room
        room={room}
        userId={userId}
        nickname={nickname}
        localStream={localStream}
        onLeave={handleLeave}
      />
    );
  }

  return (
    <form
      onSubmit={(e) => void handleJoin(e)}
      className="flex gap-4"
      style={{ padding: 16, flexDirection: 'column', maxWidth: 360 }}
    >
      <h1>Velt - Smoke Test</h1>
      <label>
        Room ID
        <input
          className="border"
          style={{ display: 'block', width: '100%', color: '#000' }}
          value={room}
          onChange={(e) => setRoom(e.target.value)}
        />
      </label>
      <label>
        Nickname
        <input
          className="border"
          style={{ display: 'block', width: '100%', color: '#000' }}
          value={nickname}
          placeholder="Seu apelido"
          onChange={(e) => setNickname(e.target.value)}
        />
      </label>
      <button type="submit" className="border" disabled={joining}>
        {joining ? 'Solicitando permissão...' : 'Entrar na Sala'}
      </button>
      {error && (
        <p role="alert" style={{ color: '#FF3860' }}>
          {error}
        </p>
      )}
      <small>ID: {userId}</small>
    </form>
  );
}
