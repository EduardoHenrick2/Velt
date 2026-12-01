// client/src/App.tsx
import { useCallback, useEffect, useState } from 'react';
import { MotionConfig } from 'framer-motion';

import { DeviceSelector } from './components/DeviceSelector';
import type { CurrentDevices, DeviceKind } from './components/DeviceSelector';
import { LoginScreen } from './components/LoginScreen';
import { RoomView } from './components/RoomView';
import { GLOBAL_SHORTCUT_LABELS, useTauriIntegration } from './hooks/useTauriIntegration';
import { useVeltMedia } from './hooks/useVeltMedia';

const DEFAULT_ROOM = 'sala-teste';

interface Session {
  room: string;
  nickname: string;
}

/** Aviso exibido na sala quando algum dispositivo de entrada não foi encontrado. */
function describeMediaFallback(hasAudio: boolean, hasVideo: boolean): string | null {
  if (hasAudio && hasVideo) return null;
  if (!hasAudio && !hasVideo) {
    return 'Nenhuma câmera ou microfone encontrado. Você entrou como espectador: pode ver e ouvir, mas não será visto nem ouvido.';
  }
  return hasAudio
    ? 'Câmera não encontrada. Você entrou só com áudio.'
    : 'Microfone não encontrado. Você entrou só com vídeo, sem áudio.';
}

/** Atalhos não disparam enquanto o usuário digita. */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

export function App() {
  // Inicializador do useState: o ID não muda em re-renders.
  const [userId] = useState<string>(() => crypto.randomUUID());
  const [room, setRoom] = useState(DEFAULT_ROOM);
  const [nickname, setNickname] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [isJoining, setIsJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [audioOutputId, setAudioOutputId] = useState<string | null>(null);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);

  const media = useVeltMedia();
  const { start, stop, toggleMic, toggleCam, switchDevice } = media;

  const localStream = media.stream;

  // Desktop: atalhos globais (Ctrl+Shift+M/C) e tooltip da bandeja. No navegador não faz nada.
  const desktop = useTauriIntegration({
    inCall: session !== null && localStream !== null,
    muted: !media.micOn,
    cameraOff: !media.camOn,
    onToggleMute: toggleMic,
    onToggleCamera: toggleCam,
  });
  const globalShortcuts = {
    mute: desktop.activeShortcuts.includes('mute') ? GLOBAL_SHORTCUT_LABELS.mute : undefined,
    camera: desktop.activeShortcuts.includes('camera') ? GLOBAL_SHORTCUT_LABELS.camera : undefined,
  };

  const handleJoin = async (): Promise<void> => {
    const trimmedRoom = room.trim();
    if (!trimmedRoom) {
      setError('Informe o nome da sala.');
      return;
    }
    setError(null);
    setIsJoining(true);
    try {
      const { hasAudio, hasVideo } = await start();
      setMediaNotice(describeMediaFallback(hasAudio, hasVideo));
      const finalNickname = nickname.trim() || `user-${userId.slice(0, 4)}`;
      setRoom(trimmedRoom);
      setNickname(finalNickname);
      setSession({ room: trimmedRoom, nickname: finalNickname });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao acessar a mídia.');
    } finally {
      setIsJoining(false);
    }
  };

  const handleLeave = useCallback((): void => {
    // Desmontar o RoomView fecha o WebSocket e as RTCPeerConnections nos hooks.
    setDevicesOpen(false);
    setSession(null);
    setMediaNotice(null);
    stop();
  }, [stop]);

  const handleDeviceChange = useCallback(
    async (kind: DeviceKind, deviceId: string): Promise<void> => {
      if (kind === 'audiooutput') {
        setAudioOutputId(deviceId);
        return;
      }
      await switchDevice(kind, deviceId);
    },
    [switchDevice],
  );

  // Atalhos globais da janela: M (microfone) e C (câmera).
  useEffect(() => {
    if (!session || !localStream || devicesOpen) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === 'm') {
        event.preventDefault();
        toggleMic();
      } else if (key === 'c') {
        event.preventDefault();
        toggleCam();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session, localStream, devicesOpen, toggleMic, toggleCam]);

  const currentDevices: CurrentDevices = {
    audioinput: media.selectedDevices.audioinput,
    videoinput: media.selectedDevices.videoinput,
    audiooutput: audioOutputId,
  };

  return (
    <MotionConfig reducedMotion="user">
      {session && localStream ? (
        <>
          <RoomView
            room={session.room}
            userId={userId}
            nickname={session.nickname}
            localStream={localStream}
            micOn={media.micOn}
            camOn={media.camOn}
            hasAudio={media.hasAudio}
            hasVideo={media.hasVideo}
            notice={mediaNotice}
            audioOutputId={audioOutputId}
            onToggleMute={toggleMic}
            onToggleCamera={toggleCam}
            onOpenDevices={() => setDevicesOpen(true)}
            onLeave={handleLeave}
            globalShortcuts={globalShortcuts}
            onHideToTray={desktop.hideToTray ?? undefined}
          />
          <DeviceSelector
            open={devicesOpen}
            onOpenChange={setDevicesOpen}
            currentDevices={currentDevices}
            onDeviceChange={handleDeviceChange}
            previewStream={localStream}
          />
        </>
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
