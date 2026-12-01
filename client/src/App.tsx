// client/src/App.tsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';

import { LoginScreen } from './components/LoginScreen';
import { RoomView } from './components/RoomView';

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

function describeMediaError(error: unknown): string {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
        return 'Permissão de câmera/microfone negada. Libere o acesso nas configurações do navegador.';
      case 'NotFoundError':
        return 'Nenhuma câmera ou microfone encontrado.';
      case 'NotReadableError':
        return 'Câmera ou microfone em uso por outro aplicativo.';
      case 'OverconstrainedError':
        return 'O dispositivo não suporta as configurações de mídia pedidas.';
      default:
        return `Erro ao acessar a mídia: ${error.name}.`;
    }
  }
  if (error instanceof Error) return `Erro ao acessar a mídia: ${error.message}`;
  return 'Erro desconhecido ao acessar a mídia.';
}

function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

interface Session {
  room: string;
  nickname: string;
  localStream: MediaStream;
}

export function App() {
  // Inicializador do useState: o ID não muda em re-renders.
  const [userId] = useState<string>(() => crypto.randomUUID());
  const [room, setRoom] = useState(DEFAULT_ROOM);
  const [nickname, setNickname] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [isJoining, setIsJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Espelho do stream para o cleanup de desmontagem. No StrictMode o cleanup
  // simulado roda com o ref ainda null, então nada é parado por engano.
  const streamRef = useRef<MediaStream | null>(null);
  useEffect(
    () => () => {
      stopStream(streamRef.current);
      streamRef.current = null;
    },
    [],
  );

  const handleJoin = async (): Promise<void> => {
    const trimmedRoom = room.trim();
    if (!trimmedRoom) {
      setError('Informe o nome da sala.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Câmera indisponível neste contexto. Abra o Velt via HTTPS ou localhost.');
      return;
    }

    setError(null);
    setIsJoining(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia(MEDIA_CONSTRAINTS);
      streamRef.current = stream;
      const finalNickname = nickname.trim() || `user-${userId.slice(0, 4)}`;
      setRoom(trimmedRoom);
      setNickname(finalNickname);
      setSession({ room: trimmedRoom, nickname: finalNickname, localStream: stream });
    } catch (err: unknown) {
      console.error('[Velt] App: getUserMedia failed', err);
      setError(describeMediaError(err));
    } finally {
      setIsJoining(false);
    }
  };

  const handleLeave = useCallback((): void => {
    // Desmontar o RoomView fecha o WebSocket e as RTCPeerConnections nos hooks.
    setSession(null);
    stopStream(streamRef.current);
    streamRef.current = null;
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      {session ? (
        <RoomView
          room={session.room}
          userId={userId}
          nickname={session.nickname}
          localStream={session.localStream}
          onLeave={handleLeave}
        />
      ) : (
        <LoginScreen
          room={room}
          nickname={nickname}
          onRoomChange={setRoom}
          onNicknameChange={setNickname}
          onSubmit={() => void handleJoin()}
          isJoining={isJoining}
          error={error}
        />
      )}
    </MotionConfig>
  );
}
