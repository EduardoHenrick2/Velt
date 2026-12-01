// client/src/App.tsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';

import { AudioTestDialog } from './components/AudioTestDialog';
import { DeviceSelector } from './components/DeviceSelector';
import type { CurrentDevices, DeviceKind } from './components/DeviceSelector';
import type { PttControls } from './components/ControlsBar';
import { MediaIssueNotice } from './components/MediaIssueNotice';
import { PreCallLobby } from './components/PreCallLobby';
import type { LobbyDeviceKind } from './components/PreCallLobby';
import { PushToTalkSettings } from './components/PushToTalkSettings';
import { RoomView, WRONG_PASSWORD_MESSAGE } from './components/RoomView';
import { usePushToTalk } from './hooks/usePushToTalk';
import { GLOBAL_SHORTCUT_LABELS, useTauriIntegration } from './hooks/useTauriIntegration';
import { useVeltMedia } from './hooks/useVeltMedia';
import { browserStorage, loadLobbyPrefs, saveLobbyPrefs } from './services/lobbyPrefs';
import type { LobbyPrefs } from './services/lobbyPrefs';
import { isTransmitting, pttAriaKey, pttKeyLabel, pttVisualState } from './services/pushToTalk';
import { validateRoomPassword } from './services/signalingUrl';

/** Campo de preferência de cada dispositivo. */
const PREF_KEY: Record<LobbyDeviceKind, 'audioInputId' | 'videoInputId' | 'audioOutputId'> = {
  audioinput: 'audioInputId',
  videoinput: 'videoInputId',
  audiooutput: 'audioOutputId',
};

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
  // Escolhas do lobby (microfone/câmera, dispositivos, apelido, sala) salvas entre sessões.
  const [prefs, setPrefs] = useState<LobbyPrefs>(() => loadLobbyPrefs(browserStorage()));
  const [room, setRoom] = useState(prefs.room);
  const [nickname, setNickname] = useState(prefs.nickname);
  const [password, setPassword] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joinQueued, setJoinQueued] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [audioOutputId, setAudioOutputId] = useState<string | null>(prefs.audioOutputId);
  // Teste de áudio do lobby: o microfone e a saída escolhidos nele valem para a chamada.
  const [audioTestOpen, setAudioTestOpen] = useState(false);

  const media = useVeltMedia();
  const { stop, toggleMic, toggleCam, switchDevice, setTransmitGate, setMic, setCamera, preferDevice } = media;

  const updatePrefs = useCallback((patch: Partial<LobbyPrefs>): void => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveLobbyPrefs(browserStorage(), next);
      return next;
    });
  }, []);

  // Lobby: ao abrir o app (e ao voltar por senha errada), liga só o que o
  // usuário escolheu da última vez. Na primeira vez a câmera fica desligada e
  // nada pede permissão de câmera. Depois de "Sair" o lobby NÃO religa nada:
  // sair libera câmera e microfone; as escolhas continuam salvas e os
  // dispositivos preferidos são usados quando o usuário ligar de novo.
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const autoOpenRef = useRef(true);
  useEffect(() => {
    if (session) return;
    const saved = prefsRef.current;
    preferDevice('audioinput', saved.audioInputId);
    preferDevice('videoinput', saved.videoInputId);
    if (!autoOpenRef.current) return;
    if (saved.micOn) void setMic(true);
    if (saved.camOn) void setCamera(true);
  }, [session, preferDevice, setMic, setCamera]);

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

  const handleJoin = (): void => {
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
    // Dispositivo ainda abrindo (aguardando permissão): entra assim que terminar.
    if (media.pending.audioinput || media.pending.videoinput) {
      setJoinQueued(true);
      return;
    }
    setJoinQueued(false);
    setError(null);
    setAudioTestOpen(false);
    // Entra com o que o lobby já abriu (sem pedir permissão de novo). Sem
    // câmera nem microfone, entra só ouvindo e pode ligar os dois na sala.
    media.ensureStream();
    media.clearLastIssue();
    updatePrefs({ room: trimmedRoom, nickname: nickname.trim() });
    const finalNickname = nickname.trim() || `user-${userId.slice(0, 4)}`;
    setRoom(trimmedRoom);
    setNickname(finalNickname);
    setSession({ room: trimmedRoom, nickname: finalNickname, password });
  };

  // Entrada pedida enquanto um dispositivo abria: conclui quando ele termina
  // (aberto ou recusado — sem permissão, entra sem ele).
  const handleJoinRef = useRef(handleJoin);
  handleJoinRef.current = handleJoin;
  const devicesPending = media.pending.audioinput || media.pending.videoinput;
  useEffect(() => {
    if (joinQueued && !devicesPending) handleJoinRef.current();
  }, [joinQueued, devicesPending]);

  // Lobby: ligar/desligar libera o dispositivo de verdade (luz da câmera apaga).
  const handleLobbyToggleMic = (): void => {
    const next = !media.micOn;
    updatePrefs({ micOn: next });
    void setMic(next, { release: true });
  };
  const handleLobbyToggleCam = (): void => {
    const next = !media.camOn;
    updatePrefs({ camOn: next });
    void setCamera(next, { release: true });
  };

  const handleLobbyDeviceChange = (kind: LobbyDeviceKind, deviceId: string | null): void => {
    updatePrefs({ [PREF_KEY[kind]]: deviceId });
    if (kind === 'audiooutput') {
      setAudioOutputId(deviceId);
      return;
    }
    preferDevice(kind, deviceId);
    const on = kind === 'audioinput' ? media.micOn : media.camOn;
    if (!on) return; // vale quando o usuário ligar
    if (deviceId) {
      switchDevice(kind, deviceId).catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Não foi possível trocar o dispositivo.'),
      );
    } else {
      // "Padrão do sistema": reabre sem deviceId.
      const reopen = kind === 'audioinput' ? setMic : setCamera;
      void reopen(false, { release: true }).then(() => reopen(true));
    }
  };

  const handleLeave = useCallback((): void => {
    // Desmontar o RoomView fecha o WebSocket e as RTCPeerConnections nos hooks.
    // O PTT solta antes de parar as tracks: nada fica transmitindo na saída.
    releasePtt();
    autoOpenRef.current = false; // saiu: o lobby não religa câmera nem microfone
    setDevicesOpen(false);
    setSession(null);
    setPassword('');
    stop();
  }, [stop, releasePtt]);

  // O servidor recusou a senha (4004): volta à tela de entrada com o erro,
  // mantendo sala e apelido, e libera câmera e microfone. O lobby reabre as
  // escolhas do usuário: ele ainda está entrando.
  const handleWrongPassword = useCallback((): void => {
    releasePtt();
    autoOpenRef.current = true;
    setDevicesOpen(false);
    setSession(null);
    setPassword('');
    stop();
    setError(WRONG_PASSWORD_MESSAGE);
  }, [stop, releasePtt]);

  const handleDeviceChange = useCallback(
    async (kind: DeviceKind, deviceId: string): Promise<void> => {
      updatePrefs({ [PREF_KEY[kind]]: deviceId });
      if (kind === 'audiooutput') {
        setAudioOutputId(deviceId);
        return;
      }
      await switchDevice(kind, deviceId);
    },
    [switchDevice, updatePrefs],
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
          {/* Falha ao ligar câmera/microfone ou dispositivo desconectado durante a chamada. */}
          <MediaIssueNotice issue={media.lastIssue} onDismiss={media.clearLastIssue} />
        </>
      ) : (
        <PreCallLobby
          room={room}
          nickname={nickname}
          password={password}
          onRoomChange={setRoom}
          onNicknameChange={setNickname}
          onPasswordChange={setPassword}
          onSubmit={handleJoin}
          isJoining={joinQueued}
          error={error}
          stream={localStream}
          micOn={media.micOn}
          camOn={media.camOn}
          pending={media.pending}
          issues={media.issues}
          onToggleMic={handleLobbyToggleMic}
          onToggleCam={handleLobbyToggleCam}
          devices={{
            audioinput: media.selectedDevices.audioinput,
            videoinput: media.selectedDevices.videoinput,
            audiooutput: audioOutputId,
          }}
          onDeviceChange={handleLobbyDeviceChange}
          onOpenAudioTest={() => setAudioTestOpen(true)}
        />
      )}
      {/* Só no lobby: fechar o modal (ou entrar na sala) libera o microfone do teste. */}
      <AudioTestDialog
        open={audioTestOpen && !session}
        onOpenChange={setAudioTestOpen}
        audioInputId={prefs.audioInputId}
        audioOutputId={audioOutputId}
        onAudioInputChange={(deviceId) => handleLobbyDeviceChange('audioinput', deviceId)}
        onAudioOutputChange={(deviceId) => handleLobbyDeviceChange('audiooutput', deviceId)}
      />
    </MotionConfig>
  );
}
