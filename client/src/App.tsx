// client/src/App.tsx
//
// Layout principal do Velt (rota /app, só com login): servidores à esquerda,
// canais no meio e, à direita, a tela do canal selecionado. Num canal de voz,
// a área central mostra o lobby e, depois, a sala com a grade de vídeo.
//
// A chamada (mídia, push-to-talk, atalhos) vive aqui, acima das colunas, para
// continuar de pé enquanto a lista de canais atualiza. Servidor e canal vêm da
// URL: /app/:serverId/:channelId.
//
// A chamada também sobrevive à navegação: a sala fica montada (escondida quando
// outro canal está na tela) e o painel da chamada, na coluna de canais, leva de
// volta a ela ou encerra. Clicar noutro canal de voz com a chamada ativa move a
// MESMA conexão para o canal novo (channel_switch): câmera, microfone e mute
// seguem como estavam e não passa pelo lobby.
import { useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { TriangleAlert } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { AudioTestDialog } from './components/AudioTestDialog';
import { DeviceSelector } from './components/DeviceSelector';
import type { CurrentDevices, DeviceKind } from './components/DeviceSelector';
import type { PttControls } from './components/ControlsBar';
import { CallStatusBar } from './components/layout/CallStatusBar';
import { ChannelSidebar } from './components/layout/ChannelSidebar';
import { CommandSearch } from './components/layout/CommandSearch';
import { CreateServerDialog } from './components/layout/CreateServerDialog';
import { HomeOverview } from './components/layout/HomeOverview';
import { InviteModal } from './components/layout/InviteModal';
import { MainContentArea } from './components/layout/MainContentArea';
import { MemberList } from './components/layout/MemberList';
import { ServerSidebar } from './components/layout/ServerSidebar';
import { TopNavBar } from './components/layout/TopNavBar';
import type { TopViewMode } from './components/layout/TopNavBar';
import { MediaIssueNotice } from './components/MediaIssueNotice';
import { PreCallLobby } from './components/PreCallLobby';
import type { LobbyDeviceKind } from './components/PreCallLobby';
import { PushToTalkSettings } from './components/PushToTalkSettings';
import { RoomView } from './components/RoomView';
import { SettingsModal } from './components/SettingsModal';
import { Button } from './components/ui/Button';
import { useAuth } from './hooks/useAuth';
import { usePushToTalk } from './hooks/usePushToTalk';
import { GLOBAL_SHORTCUT_LABELS, useTauriIntegration } from './hooks/useTauriIntegration';
import { useMembers, usePresence } from './hooks/useVeltMembers';
import { useChannels, useCreateServer, useServers } from './hooks/useVeltServers';
import { useVeltMedia } from './hooks/useVeltMedia';
import {
  applyA11yPrefs,
  DEFAULT_A11Y_PREFS,
  getBrowserA11yStorage,
  loadA11yPrefs,
  saveA11yPrefs,
} from './services/a11yPrefs';
import type { A11yPrefs } from './services/a11yPrefs';
import { browserStorage, loadLobbyPrefs, saveLobbyPrefs } from './services/lobbyPrefs';
import type { LobbyPrefs } from './services/lobbyPrefs';
import { isTransmitting, pttAriaKey, pttKeyLabel, pttVisualState } from './services/pushToTalk';
import { useVeltCallStore } from './store/useVeltCallStore';
import type { Channel } from './types/api';

/** Campo de preferência de cada dispositivo. */
const PREF_KEY: Record<LobbyDeviceKind, 'audioInputId' | 'videoInputId' | 'audioOutputId'> = {
  audioinput: 'audioInputId',
  videoinput: 'videoInputId',
  audiooutput: 'audioOutputId',
};

/** Chamada em andamento: o canal de voz, que também é o nome da sala no servidor. */
interface Session {
  channelId: string;
  serverId: string;
  serverName: string;
  channelName: string;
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

const noop = (): void => undefined;

export function App() {
  const { user, token, logout } = useAuth();
  const navigate = useNavigate();

  // /app/:serverId/:channelId, lido da rota curinga.
  const [serverId, channelId] = (useParams()['*'] ?? '').split('/');
  const serversQuery = useServers();
  const servers = serversQuery.data;
  const selectedServer = servers?.find((s) => s.id === serverId) ?? null;
  const channelsQuery = useChannels(selectedServer?.id);
  const channels = channelsQuery.data;
  const selectedChannel = channels?.find((c) => c.id === channelId) ?? null;
  const createServer = useCreateServer();
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [viewMode, setViewMode] = useState<TopViewMode>('server');

  // Preferências de acessibilidade v4 (escala de texto, alto contraste, movimento, alvos, foco).
  const [a11y, setA11y] = useState<A11yPrefs>(() => loadA11yPrefs(getBrowserA11yStorage()));
  useEffect(() => {
    applyA11yPrefs(a11y);
  }, [a11y]);
  const updateA11y = useCallback((patch: Partial<A11yPrefs>): void => {
    setA11y((prev) => {
      const next = { ...prev, ...patch };
      saveA11yPrefs(getBrowserA11yStorage(), next);
      return next;
    });
  }, []);
  const resetA11y = useCallback((): void => {
    const next = { ...DEFAULT_A11Y_PREFS };
    saveA11yPrefs(getBrowserA11yStorage(), next);
    setA11y(next);
  }, []);

  // Atalho global Ctrl+K / Cmd+K para a busca rápida (Tela 6 · v4).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Presença: a conexão fica aberta enquanto o app está aberto e mantém a lista de online em dia.
  const presenceConnected = usePresence();
  const membersQuery = useMembers(selectedServer?.id);

  // Escolhas do lobby (microfone/câmera, dispositivos) salvas entre sessões.
  const [prefs, setPrefs] = useState<LobbyPrefs>(() => loadLobbyPrefs(browserStorage()));
  const [session, setSession] = useState<Session | null>(null);
  // Canal de voz para onde o clique acabou de levar a chamada, até a URL chegar lá.
  // Evita um quadro com o canal antigo na tela entre o clique e a navegação.
  const [navTarget, setNavTarget] = useState<string | null>(null);
  const transition = useVeltCallStore((state) => state.transition);
  const beginTransition = useVeltCallStore((state) => state.beginTransition);
  const resetTransition = useVeltCallStore((state) => state.reset);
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

  // --- Seleção de servidor e canal (URL) -----------------------------------

  // Sem servidor na URL: abre o primeiro. Servidor que não existe mais: volta ao início.
  const firstServerId = servers?.[0]?.id;
  const serversLoaded = serversQuery.isSuccess;
  useEffect(() => {
    if (!serversLoaded) return;
    if (serverId && !selectedServer) navigate('/app', { replace: true });
    else if (!serverId && firstServerId) navigate(`/app/${firstServerId}`, { replace: true });
  }, [serversLoaded, serverId, selectedServer, firstServerId, navigate]);

  // Sem canal na URL: abre o primeiro (o servidor entrega por posição). Canal que não existe: idem.
  const firstChannelId = channels?.[0]?.id;
  const channelsLoaded = channelsQuery.isSuccess;
  useEffect(() => {
    if (!selectedServer || !channelsLoaded) return;
    if (channelId && !selectedChannel) navigate(`/app/${selectedServer.id}`, { replace: true });
    else if (!channelId && firstChannelId) navigate(`/app/${selectedServer.id}/${firstChannelId}`, { replace: true });
  }, [selectedServer, channelsLoaded, channelId, selectedChannel, firstChannelId, navigate]);

  const handleSelectServer = (id: string): void => {
    setViewMode('server');
    if (id !== selectedServer?.id) navigate(`/app/${id}`);
  };
  const handleSelectChannel = (channel: Channel): void => {
    if (!selectedServer) return;
    setViewMode('server');
    // Já em chamada, escolher outro canal de voz leva a chamada junto, sem passar pelo lobby.
    if (session && media.stream && channel.type === 'voice' && channel.id !== session.channelId) {
      beginTransition(channel.id, channel.name);
      setNavTarget(channel.id);
      setSession({
        channelId: channel.id,
        serverId: selectedServer.id,
        serverName: selectedServer.name,
        channelName: channel.name,
      });
    }
    navigate(`/app/${selectedServer.id}/${channel.id}`);
  };
  // O canal da URL mudou (ou o clique caiu na mesma URL): o navTarget cumpriu o papel.
  const selectedChannelId = selectedChannel?.id ?? null;
  useEffect(() => {
    setNavTarget(null);
  }, [selectedChannelId]);
  const handleCreateServer = async (name: string): Promise<void> => {
    const server = await createServer.mutateAsync(name);
    navigate(`/app/${server.id}`);
  };

  // --- Lobby e dispositivos ------------------------------------------------

  // Lobby: ao abrir um canal de voz (e ao voltar a ele), liga só o que o
  // usuário escolheu da última vez. Na primeira vez a câmera fica desligada e
  // nada pede permissão de câmera. Depois de "Sair" o lobby NÃO religa nada:
  // sair libera câmera e microfone; as escolhas continuam salvas e os
  // dispositivos preferidos são usados quando o usuário ligar de novo.
  // Fora de um canal de voz (chat, sem canal), nada fica aberto.
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const autoOpenRef = useRef(true);
  const lobbyVisible = selectedChannel?.type === 'voice';
  useEffect(() => {
    if (session) return;
    if (!lobbyVisible) {
      stop();
      return;
    }
    const saved = prefsRef.current;
    preferDevice('audioinput', saved.audioInputId);
    preferDevice('videoinput', saved.videoInputId);
    if (!autoOpenRef.current) return;
    if (saved.micOn) void setMic(true);
    if (saved.camOn) void setCamera(true);
  }, [session, lobbyVisible, stop, preferDevice, setMic, setCamera]);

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
    if (!selectedServer || selectedChannel?.type !== 'voice') return;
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
    // "Entrar" com uma chamada em outro canal (voltou no histórico, por exemplo): é uma troca.
    if (session && session.channelId !== selectedChannel.id) {
      beginTransition(selectedChannel.id, selectedChannel.name);
    }
    setSession({
      channelId: selectedChannel.id,
      serverId: selectedServer.id,
      serverName: selectedServer.name,
      channelName: selectedChannel.name,
    });
  };

  // Entrada pedida enquanto um dispositivo abria: conclui quando ele termina
  // (aberto ou recusado: sem permissão, entra sem ele).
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
    setJoinQueued(false);
    setNavTarget(null);
    resetTransition();
    setSession(null);
    stop();
  }, [stop, releasePtt, resetTransition]);

  // Voltar à tela da chamada (o painel da chamada, na coluna de canais).
  const handleReturnToCall = (): void => {
    if (session) {
      setViewMode('server');
      navigate(`/app/${session.serverId}/${session.channelId}`);
    }
  };

  // Pedido de entrada que ficou para trás (o usuário trocou de canal enquanto o dispositivo abria).
  useEffect(() => {
    if (joinQueued && !lobbyVisible) setJoinQueued(false);
  }, [joinQueued, lobbyVisible]);

  const handleLogout = (): void => {
    handleLeave();
    logout();
  };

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
    if (!session || !localStream || devicesOpen || searchOpen || settingsOpen) return;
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
  }, [session, localStream, devicesOpen, searchOpen, settingsOpen, toggleMic, toggleCam]);

  const currentDevices: CurrentDevices = {
    audioinput: media.selectedDevices.audioinput,
    videoinput: media.selectedDevices.videoinput,
    audiooutput: audioOutputId,
  };

  // O ProtectedRoute garante o login; isto só estreita o tipo.
  if (!user || !token) return null;

  // Só dono e admins gerenciam convites (o servidor confere de novo).
  const canInvite = selectedServer?.role === 'owner' || selectedServer?.role === 'admin';

  // Chamada ativa: a sala fica montada enquanto durar, mesmo com outro canal na tela.
  const callActive = session !== null && localStream !== null;
  const viewingCall =
    viewMode === 'server' &&
    callActive &&
    (selectedChannel?.id === session.channelId || navTarget === session.channelId);
  const callContent = callActive ? (
    <>
      <RoomView
        room={session.channelId}
        roomLabel={`${session.serverName} / ${session.channelName}`}
        nickname={user.username}
        token={token}
        onUnauthorized={logout}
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
        focusMode={a11y.focusMode}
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
  ) : null;

  const lobbyContent = (
    <PreCallLobby
      room={selectedChannel?.id ?? ''}
      nickname={user.username}
      password=""
      onRoomChange={noop}
      onNicknameChange={noop}
      onPasswordChange={noop}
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
      channel={
        selectedServer && selectedChannel
          ? { serverName: selectedServer.name, channelName: selectedChannel.name }
          : undefined
      }
    />
  );

  return (
    <MotionConfig reducedMotion={a11y.reducedMotion ? 'always' : 'user'}>
      <div className="velt-ambient flex h-dvh min-h-0 text-velt-text-primary">
        <ServerSidebar
          servers={servers ?? []}
          selectedServerId={selectedServer?.id ?? null}
          callServerId={session?.serverId ?? null}
          isLoading={serversQuery.isPending}
          onSelect={handleSelectServer}
          onCreate={() => setCreateOpen(true)}
        />
        <ChannelSidebar
          server={selectedServer}
          channels={channels ?? []}
          isLoading={selectedServer !== null && channelsQuery.isPending}
          error={channelsQuery.isError ? channelsQuery.error.message : null}
          selectedChannelId={viewMode === 'server' ? (selectedChannel?.id ?? null) : null}
          callChannelId={session?.channelId ?? null}
          user={user}
          onSelect={handleSelectChannel}
          onLogout={handleLogout}
          onOpenSettings={() => setSettingsOpen(true)}
          callSlot={
            callActive ? (
              <CallStatusBar
                label={`${session.serverName} / ${session.channelName}`}
                migratingTo={transition?.channelName ?? null}
                viewingCall={viewingCall}
                onReturn={handleReturnToCall}
                onLeave={handleLeave}
              />
            ) : undefined
          }
          onInvite={canInvite ? () => setInviteOpen(true) : undefined}
          membersSlot={
            <MemberList
              members={membersQuery.data ?? []}
              isLoading={membersQuery.isPending}
              error={membersQuery.isError ? membersQuery.error.message : null}
              currentUserId={user.id}
              stale={!presenceConnected}
            />
          }
        />
        <div className="flex min-w-0 flex-1 flex-col">
          {!viewingCall && (
            <TopNavBar
              viewMode={viewMode}
              onChangeView={setViewMode}
              selectedServer={selectedServer}
              user={user}
              presenceConnected={presenceConnected}
              onOpenSearch={() => setSearchOpen(true)}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          )}
          {serversQuery.isError && (
            <div
              role="alert"
              className="m-4 flex items-center gap-3 rounded-sm border border-velt-error/40 bg-velt-error/10 px-4 py-3 text-sm text-velt-error"
            >
              <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="flex-1">{serversQuery.error.message}</span>
              <Button size="sm" shape="cut" onClick={() => void serversQuery.refetch()}>
                Tentar de novo
              </Button>
            </div>
          )}
          <div className="relative min-h-0 flex-1">
            {viewMode === 'home' ? (
              <HomeOverview
                selectedServer={selectedServer}
                servers={servers ?? []}
                channels={channels ?? []}
                members={membersQuery.data ?? []}
                callChannelId={session?.channelId ?? null}
                micOn={prefs.micOn}
                camOn={prefs.camOn}
                canInvite={canInvite}
                onToggleMic={() => updatePrefs({ micOn: !prefs.micOn })}
                onToggleCam={() => updatePrefs({ camOn: !prefs.camOn })}
                onSelectChannel={handleSelectChannel}
                onSelectServer={handleSelectServer}
                onCreateServer={() => setCreateOpen(true)}
                onInvite={canInvite ? () => setInviteOpen(true) : undefined}
              />
            ) : (
              <MainContentArea
                server={selectedServer}
                channel={selectedChannel}
                hasServers={(servers?.length ?? 0) > 0}
                onCreateServer={() => setCreateOpen(true)}
                voice={viewingCall ? null : lobbyContent}
              />
            )}
            {/*
              A sala é irmã (não filha) do conteúdo do canal, então não desmonta ao navegar:
              o WebSocket, as conexões P2P e o áudio seguem. Escondida (display: none), os
              <video> continuam tocando.
            */}
            {callActive && (
              <div className={viewingCall ? 'absolute inset-0 z-10' : 'hidden'}>{callContent}</div>
            )}
          </div>
        </div>
      </div>

      <CreateServerDialog open={createOpen} onOpenChange={setCreateOpen} onCreate={handleCreateServer} />
      {selectedServer && canInvite && (
        <InviteModal
          open={inviteOpen}
          onOpenChange={setInviteOpen}
          serverId={selectedServer.id}
          serverName={selectedServer.name}
        />
      )}

      <CommandSearch
        open={searchOpen}
        onOpenChange={setSearchOpen}
        selectedServer={selectedServer}
        servers={servers ?? []}
        channels={channels ?? []}
        members={membersQuery.data ?? []}
        callChannelId={session?.channelId ?? null}
        onSelectServer={handleSelectServer}
        onSelectChannel={handleSelectChannel}
        onCreateServer={() => setCreateOpen(true)}
        onJoinInvite={() => navigate('/entrar')}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <SettingsModal
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        user={user}
        prefs={prefs}
        onUpdatePrefs={updatePrefs}
        onDeviceChange={handleLobbyDeviceChange}
        stream={localStream}
        onOpenAudioTest={!session ? () => setAudioTestOpen(true) : undefined}
        ptt={{
          mode: ptt.mode,
          onModeChange: ptt.setMode,
          code: ptt.code,
          onCodeChange: ptt.setCode,
          isDesktop: desktop.isDesktop,
        }}
        a11y={a11y}
        onUpdateA11y={updateA11y}
        onResetA11y={resetA11y}
        onLogout={handleLogout}
      />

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
