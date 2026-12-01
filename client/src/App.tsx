// client/src/App.tsx
import { useCallback, useEffect, useState } from 'react';
import { MotionConfig } from 'framer-motion';

import { AudioTestDialog } from './components/AudioTestDialog';
import { DeviceSelector } from './components/DeviceSelector';
import type { CurrentDevices, DeviceKind } from './components/DeviceSelector';
import type { PttControls } from './components/ControlsBar';
import { LoginScreen } from './components/LoginScreen';
import { PushToTalkSettings } from './components/PushToTalkSettings';
import { RoomView, WRONG_PASSWORD_MESSAGE } from './components/RoomView';
import { usePushToTalk } from './hooks/usePushToTalk';
import { GLOBAL_SHORTCUT_LABELS, useTauriIntegration } from './hooks/useTauriIntegration';
import { useVeltMedia } from './hooks/useVeltMedia';
import { isTransmitting, pttAriaKey, pttKeyLabel, pttVisualState } from './services/pushToTalk';
import { validateRoomPassword } from './services/signalingUrl';

const DEFAULT_ROOM = 'sala-teste';

interface Session {
  room: string;
  nickname: string;
  /** Só em memória, enquanto a sessão existir (necessária para reconectar). */
  password: string;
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
  // Só para o apelido padrão. A identidade na sala é gerada por conexão (useSignaling).
  const [userId] = useState<string>(() => crypto.randomUUID());
  const [room, setRoom] = useState(DEFAULT_ROOM);
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [isJoining, setIsJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [audioOutputId, setAudioOutputId] = useState<string | null>(null);
  // Teste de áudio do lobby: o microfone escolhido nele é o preferido ao entrar.
  const [audioTestOpen, setAudioTestOpen] = useState(false);
  const [preferredMicId, setPreferredMicId] = useState<string | null>(null);

  const media = useVeltMedia();
  const { start, stop, toggleMic, toggleCam, switchDevice, setTransmitGate } = media;

  const localStream = media.stream;

  // Push-to-Talk: abre/fecha o portão do áudio no próprio evento de tecla/ponteiro.
  // O mute manual (media.micOn) continua valendo por cima.
  const ptt = usePushToTalk({ active: session !== null && localStream !== null, onGateChange: setTransmitGate });
  const { releaseAll: releasePtt } = ptt;
  const transmitInput = {
    mode: ptt.mode,
    held: ptt.held,
    manualMuted: !media.micOn,
    micAvailable: media.micAvailable,
  };
  const transmitting = isTransmitting(transmitInput);
  const pttControls: PttControls = {
    mode: ptt.mode,
    onToggleMode: () => ptt.setMode(ptt.mode === 'ptt' ? 'normal' : 'ptt'),
    state: pttVisualState(transmitInput),
    keyLabel: pttKeyLabel(ptt.code),
    ariaKey: pttAriaKey(ptt.code),
    onPress: ptt.press,
    onRelease: ptt.release,
  };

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
    // A senha não é aparada: o servidor compara exatamente o que foi digitado.
    const passwordError = validateRoomPassword(password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    setError(null);
    setIsJoining(true);
    try {
      await start({ audioInputId: preferredMicId });
      const finalNickname = nickname.trim() || `user-${userId.slice(0, 4)}`;
      setRoom(trimmedRoom);
      setNickname(finalNickname);
      setSession({ room: trimmedRoom, nickname: finalNickname, password });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao acessar a mídia.');
    } finally {
      setIsJoining(false);
    }
  };

  const handleLeave = useCallback((): void => {
    // Desmontar o RoomView fecha o WebSocket e as RTCPeerConnections nos hooks.
    // O PTT solta antes de parar as tracks: nada fica transmitindo na saída.
    releasePtt();
    setDevicesOpen(false);
    setSession(null);
    setPassword('');
    stop();
  }, [stop, releasePtt]);

  // O servidor recusou a senha (4004): volta à tela de entrada com o erro,
  // mantendo sala e apelido, e libera câmera e microfone.
  const handleWrongPassword = useCallback((): void => {
    releasePtt();
    setDevicesOpen(false);
    setSession(null);
    setPassword('');
    stop();
    setError(WRONG_PASSWORD_MESSAGE);
  }, [stop, releasePtt]);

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
            nickname={session.nickname}
            password={session.password}
            onWrongPassword={handleWrongPassword}
            localStream={localStream}
            micOn={media.micOn}
            camOn={media.camOn}
            audioOutputId={audioOutputId}
            onToggleMute={toggleMic}
            onToggleCamera={toggleCam}
            onOpenDevices={() => setDevicesOpen(true)}
            onLeave={handleLeave}
            globalShortcuts={globalShortcuts}
            onHideToTray={desktop.hideToTray ?? undefined}
            transmitting={transmitting}
            micAvailable={media.micAvailable}
            ptt={pttControls}
          />
          <DeviceSelector
            open={devicesOpen}
            onOpenChange={setDevicesOpen}
            currentDevices={currentDevices}
            onDeviceChange={handleDeviceChange}
            previewStream={localStream}
            extraSettings={
              <PushToTalkSettings
                mode={ptt.mode}
                onModeChange={ptt.setMode}
                code={ptt.code}
                onCodeChange={ptt.setCode}
                isDesktop={desktop.isDesktop}
              />
            }
          />
        </>
      ) : (
        <LoginScreen
          room={room}
          nickname={nickname}
          password={password}
          onRoomChange={setRoom}
          onNicknameChange={setNickname}
          onPasswordChange={setPassword}
          onSubmit={() => void handleJoin()}
          isJoining={isJoining}
          error={error}
          onOpenAudioTest={() => setAudioTestOpen(true)}
        />
      )}
      {/* Só no lobby: fechar o modal (ou entrar na sala) libera o microfone do teste. */}
      <AudioTestDialog
        open={audioTestOpen && !session}
        onOpenChange={setAudioTestOpen}
        audioInputId={preferredMicId}
        audioOutputId={audioOutputId}
        onAudioInputChange={setPreferredMicId}
        onAudioOutputChange={setAudioOutputId}
      />
    </MotionConfig>
  );
}
