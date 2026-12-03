// client/src/App.tsx
//
// Layout v4 do Velt (rota /app, só com login):
// Sem trilho lateral e sem árvore de canais (wireframes-velt-v4.html · Telas 2, 3, 5, 6, 8):
// - Barra superior flutuante em vidro (Início, seletor de Servidor ▾, Busca Ctrl+K, Configurações, Perfil).
// - Visão "Início / Agora": fichas de sala, online agora e seus servidores.
// - Visão "Servidor": cabeçalho do servidor + "01 Voz" (fichas de sala com entrada direta) + "02 Texto".
// - Visão "Canal de texto": abas no topo + coluna de leitura centralizada.
// - Sala de chamada em tela cheia (HUD em pílulas + visor + dock flutuante) que sobrevive à navegação.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { Plus, Ticket, TriangleAlert } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AudioTestDialog } from './components/AudioTestDialog';
import { DeviceSelector } from './components/DeviceSelector';
import type { CurrentDevices, DeviceKind } from './components/DeviceSelector';
import type { PttControls } from './components/ControlsBar';
import { CallStatusBar } from './components/layout/CallStatusBar';
import { CommandSearch } from './components/layout/CommandSearch';
import { CreateServerDialog } from './components/layout/CreateServerDialog';
import { FriendsView } from './components/layout/FriendsView';
import { HomeOverview } from './components/layout/HomeOverview';
import { InviteModal } from './components/layout/InviteModal';
import { ServerHubView } from './components/layout/ServerHubView';
import { ServerSidebar } from './components/layout/ServerSidebar';
import { TextChannelView } from './components/layout/TextChannelView';
import { TopNavBar } from './components/layout/TopNavBar';
import type { TopViewMode } from './components/layout/TopNavBar';
import { MediaIssueNotice } from './components/MediaIssueNotice';
import type { LobbyDeviceKind } from './components/PreCallLobby';
import { PushToTalkSettings } from './components/PushToTalkSettings';
import { CallToast } from './components/CallToast';
import { OnboardingTour } from './components/onboarding/OnboardingTour';
import { RoomView } from './components/RoomView';
import { SessionExpiredModal } from './components/SessionExpiredModal';
import { SettingsModal } from './components/SettingsModal';
import { Button } from './components/ui/Button';
import { VeltLogo } from './components/ui/VeltLogo';
import { useAuth } from './hooks/useAuth';
import { usePushToTalk } from './hooks/usePushToTalk';
import { GLOBAL_SHORTCUT_LABELS, useTauriIntegration } from './hooks/useTauriIntegration';
import { useMembers, usePresence, useVoiceStateMap } from './hooks/useVeltMembers';
import {
  channelsKey,
  useChannels,
  useCreateServer,
  useDeleteServer,
  useServers,
  useUpdateServer,
} from './hooks/useVeltServers';
import { callStartedPlace, resolvePendingJoin } from './services/callNotices';
import type { CallNotice, PendingJoin } from './services/callNotices';
import { callEndsOnServerDelete, callServerGone } from './lib/serverActions';
import { useVeltMedia } from './hooks/useVeltMedia';
import { useVoiceStateNotices } from './hooks/useVoiceStateNotices';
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
import { occupantsFor } from './lib/voiceOccupancy';
import type { SelfInCall } from './lib/voiceOccupancy';
import { isTransmitting, pttAriaKey, pttKeyLabel, pttVisualState } from './services/pushToTalk';
import { useVeltCallStore } from './store/useVeltCallStore';
import { useUsageInsights } from './swarm';
import type { Channel } from './types/api';
import { EMPTY_STATES } from './copy/emptyStates';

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

export function App() {
  const { user, token, logout, sessionExpired, setCallActive, markSessionExpired } = useAuth();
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
  const deleteServer = useDeleteServer();
  const updateServer = useUpdateServer();

  const [createOpen, setCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [addFriendOpen, setAddFriendOpen] = useState(false);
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

  // Presença: mantém a lista de membros online atualizada em tempo real.
  const presenceConnected = usePresence();
  const membersQuery = useMembers(selectedServer?.id);
  // Ocupação das salas de voz do servidor aberto: fonte única dos contadores (T3).
  const voiceState = useVoiceStateMap(selectedServer?.id);

  // Escolhas de áudio/vídeo salvas entre sessões.
  const [prefs, setPrefs] = useState<LobbyPrefs>(() => loadLobbyPrefs(browserStorage()));
  const [session, setSession] = useState<Session | null>(null);
  const [callExpanded, setCallExpanded] = useState(false);
  // Membros do servidor DA CHAMADA (pode não ser o aberto na tela): fotos na lista de participantes.
  const callMembersQuery = useMembers(session?.serverId);
  // "Fulano começou uma chamada" para quem está fora dela (voice_state → CallToast).
  // Em qualquer servidor seu, não só no aberto (T25).
  const serverIds = useMemo(() => new Set((servers ?? []).map((s) => s.id)), [servers]);
  useVoiceStateNotices({
    selfId: user?.id ?? '',
    serverIds,
    myChannelId: session?.channelId ?? null,
  });
  const queryClient = useQueryClient();
  // "Entrar" num aviso de outro servidor: navega para ele e entra quando os canais chegarem.
  const [pendingJoin, setPendingJoin] = useState<PendingJoin | null>(null);
  const transition = useVeltCallStore((state) => state.transition);
  const beginTransition = useVeltCallStore((state) => state.beginTransition);
  const resetTransition = useVeltCallStore((state) => state.reset);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [audioOutputId, setAudioOutputId] = useState<string | null>(prefs.audioOutputId);
  const [audioTestOpen, setAudioTestOpen] = useState(false);
  const [hasAudioTested, setHasAudioTested] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('velt.audio_tested.v1') === '1';
    } catch {
      return false;
    }
  });

  const handleOpenAudioTest = useCallback((): void => {
    setAudioTestOpen(true);
    setHasAudioTested(true);
    try {
      window.localStorage.setItem('velt.audio_tested.v1', '1');
    } catch {
      // Storage indisponível.
    }
  }, []);

  const media = useVeltMedia();
  const { stop, toggleMic, toggleCam, switchDevice, setTransmitGate, setMic, setCamera, preferDevice } = media;

  const updatePrefs = useCallback((patch: Partial<LobbyPrefs>): void => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveLobbyPrefs(browserStorage(), next);
      return next;
    });
  }, []);

  // --- Seleção de servidor (URL) -------------------------------------------
  const firstServerId = servers?.[0]?.id;
  const serversLoaded = serversQuery.isSuccess;
  useEffect(() => {
    if (!serversLoaded) return;
    if (serverId && !selectedServer) navigate('/app', { replace: true });
    else if (!serverId && firstServerId) navigate(`/app/${firstServerId}`, { replace: true });
  }, [serversLoaded, serverId, selectedServer, firstServerId, navigate]);

  const handleSelectServer = (id: string): void => {
    setCallExpanded(false);
    setViewMode('server');
    navigate(`/app/${id}`);
  };

  // Entrada direta na sala de voz (Tela 2 · v4: sem lobby intermediário).
  const handleEnterVoiceDirect = useCallback(
    (channel: Channel): void => {
      if (!selectedServer || channel.type !== 'voice') return;
      setAudioTestOpen(false);

      // Já está nessa mesma sala? Apenas volta para a tela cheia da chamada.
      if (session && session.channelId === channel.id && media.stream) {
        setCallExpanded(true);
        return;
      }

      // Já está em outra sala? Migração suave (channel_switch) mantendo mídia e WebSocket.
      if (session && media.stream && session.channelId !== channel.id) {
        beginTransition(channel.id, channel.name);
        setSession({
          channelId: channel.id,
          serverId: selectedServer.id,
          serverName: selectedServer.name,
          channelName: channel.name,
        });
        setCallExpanded(true);
        return;
      }

      // Nova chamada: aplica dispositivos preferidos, abre stream conforme padrões do perfil e entra direto.
      preferDevice('audioinput', prefs.audioInputId);
      preferDevice('videoinput', prefs.videoInputId);
      media.ensureStream();
      media.clearLastIssue();
      if (prefs.micOn) void setMic(true);
      if (prefs.camOn) void setCamera(true);
      setSession({
        channelId: channel.id,
        serverId: selectedServer.id,
        serverName: selectedServer.name,
        channelName: channel.name,
      });
      setCallExpanded(true);
    },
    [selectedServer, session, media, beginTransition, preferDevice, prefs, setMic, setCamera],
  );

  // Aviso de outro servidor: o servidor abriu e os canais chegaram → entra na sala.
  useEffect(() => {
    if (!pendingJoin) return;
    const target = resolvePendingJoin(pendingJoin, selectedServer?.id, channels);
    if (target === 'wait') return;
    setPendingJoin(null);
    if (target !== 'drop') handleEnterVoiceDirect(target);
  }, [pendingJoin, selectedServer, channels, handleEnterVoiceDirect]);

  const handleOpenTextChannel = useCallback(
    (channel: Channel): void => {
      if (!selectedServer) return;
      setCallExpanded(false);
      setViewMode('channel');
      navigate(`/app/${selectedServer.id}/${channel.id}`);
    },
    [selectedServer, navigate],
  );

  const handleSelectChannel = useCallback(
    (channel: Channel): void => {
      if (channel.type === 'voice') handleEnterVoiceDirect(channel);
      else handleOpenTextChannel(channel);
    },
    [handleEnterVoiceDirect, handleOpenTextChannel],
  );

  const handleCreateServer = async (name: string): Promise<void> => {
    const server = await createServer.mutateAsync(name);
    setViewMode('server');
    navigate(`/app/${server.id}`);
  };

  const localStream = media.stream;

  // Push-to-Talk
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

  // Desktop Tauri: atalhos globais (Ctrl+Shift+M/C) e tray.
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

  const handleDevicePrefChange = useCallback(
    (kind: LobbyDeviceKind, deviceId: string | null): void => {
      updatePrefs({ [PREF_KEY[kind]]: deviceId });
      if (kind === 'audiooutput') {
        setAudioOutputId(deviceId);
        return;
      }
      preferDevice(kind, deviceId);
      const on = kind === 'audioinput' ? media.micOn : media.camOn;
      if (!on || !session) return;
      if (deviceId) {
        void switchDevice(kind, deviceId).catch(() => undefined);
      } else {
        const reopen = kind === 'audioinput' ? setMic : setCamera;
        void reopen(false, { release: true }).then(() => reopen(true));
      }
    },
    [updatePrefs, preferDevice, media.micOn, media.camOn, session, switchDevice, setMic, setCamera],
  );

  const handleLeave = useCallback((): void => {
    releasePtt();
    setDevicesOpen(false);
    setCallExpanded(false);
    resetTransition();
    setSession(null);
    stop();
  }, [stop, releasePtt, resetTransition]);

  const handleLogout = (): void => {
    handleLeave();
    logout();
  };

  // Servidor excluído por você: a chamada nele termina e a tela sai dele.
  // (O redirecionamento da URL também acontece sozinho quando ele some da lista.)
  const handleServerDeleted = useCallback(
    (deletedId: string): void => {
      if (callEndsOnServerDelete(session, deletedId)) handleLeave();
      if (serverId === deletedId) navigate('/app', { replace: true });
    },
    [session, handleLeave, serverId, navigate],
  );

  // Servidor excluído por outra pessoa (ou você saiu dele): a chamada nele termina.
  useEffect(() => {
    if (serversLoaded && callServerGone(session, servers)) handleLeave();
  }, [serversLoaded, session, servers, handleLeave]);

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

  // Atalhos da janela durante a chamada: M (microfone) e C (câmera).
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

  // Se o URL já aponta para um canal de texto, mostra o canal de texto; caso contrário, o hub do servidor.
  const activeTextChannel = selectedChannel?.type === 'text' ? selectedChannel : null;
  const effectiveView: TopViewMode =
    viewMode === 'home'
      ? 'home'
      : viewMode === 'friends'
        ? 'friends'
        : activeTextChannel
          ? 'channel'
          : 'server';

  const callActive = session !== null && localStream !== null;
  useEffect(() => {
    setCallActive(callActive);
    return () => setCallActive(false);
  }, [callActive, setCallActive]);
  const usageInsights = useUsageInsights(Boolean(user && token) && callActive);

  if (!user || !token) return null;

  const canInvite = selectedServer?.role === 'owner' || selectedServer?.role === 'admin';
  const viewingCall = callActive && callExpanded;

  const currentDevices: CurrentDevices = {
    audioinput: media.selectedDevices.audioinput,
    videoinput: media.selectedDevices.videoinput,
    audiooutput: audioOutputId,
  };

  const textChannels = (channels ?? []).filter((c) => c.type === 'text');
  const voiceChannels = (channels ?? []).filter((c) => c.type === 'voice');
  const primaryVoiceChannel = voiceChannels[0] ?? null;
  const onlineMembers = membersQuery.data ?? [];
  const onlineFriendsCount = onlineMembers.filter((m) => m.userId !== user.id).length;
  const showUnifiedSidebar = !viewingCall && effectiveView !== 'channel';
  const selfInCall: SelfInCall = {
    userId: user.id,
    username: user.username,
    avatarUrl: user.avatarUrl,
    channelId: session?.channelId ?? null,
  };
  // Sala mostrada como "ao vivo" no canal de texto: a sua chamada, ou a primeira sala de voz.
  const liveVoiceId = session?.serverId === selectedServer?.id ? session?.channelId : primaryVoiceChannel?.id;
  const liveVoiceCount = liveVoiceId ? occupantsFor(voiceState, liveVoiceId, selfInCall).length : 0;

  return (
    <MotionConfig reducedMotion={a11y.reducedMotion ? 'always' : 'user'}>
      <div className="velt-ambient relative flex h-dvh min-h-0 flex-col bg-velt-bg-primary text-velt-text-primary">
        {!viewingCall && (
          <TopNavBar
            viewMode={effectiveView}
            onGoHome={() => {
              setCallExpanded(false);
              setViewMode('home');
            }}
            onGoFriends={() => {
              setCallExpanded(false);
              setViewMode('friends');
            }}
            onGoServer={() => {
              setCallExpanded(false);
              setViewMode('server');
              if (selectedServer) navigate(`/app/${selectedServer.id}`);
            }}
            servers={servers ?? []}
            selectedServer={selectedServer}
            callServerId={session?.serverId ?? null}
            onSelectServer={handleSelectServer}
            onCreateServer={() => setCreateOpen(true)}
            user={user}
            presenceConnected={presenceConnected}
            onOpenSearch={() => setSearchOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onLogout={handleLogout}
            mobileSidebarOpen={mobileSidebarOpen}
            onToggleMobileSidebar={() => setMobileSidebarOpen((v) => !v)}
            onAddFriend={
              effectiveView === 'friends'
                ? () => setAddFriendOpen(true)
                : undefined
            }
          />
        )}

        {serversQuery.isError && !viewingCall && (
          <div
            role="alert"
            className="mx-auto mt-3 flex w-full max-w-6xl items-center gap-3 rounded-xl border border-velt-error/40 bg-velt-error/10 px-4 py-3 text-sm text-velt-error"
          >
            <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex-1">{serversQuery.error.message}</span>
            <Button size="sm" shape="cut" onClick={() => void serversQuery.refetch()}>
              Tentar de novo
            </Button>
          </div>
        )}

        <div className="relative flex min-h-0 flex-1">
          {showUnifiedSidebar && (
            <ServerSidebar
              viewMode={effectiveView}
              servers={servers ?? []}
              selectedServerId={selectedServer?.id ?? null}
              callServerId={session?.serverId ?? null}
              isLoading={serversQuery.isPending}
              onlineFriendsCount={onlineFriendsCount}
              user={user}
              presenceConnected={presenceConnected}
              onGoHome={() => {
                setCallExpanded(false);
                setViewMode('home');
              }}
              onGoFriends={() => {
                setCallExpanded(false);
                setViewMode('friends');
              }}
              onGoServers={() => {
                setCallExpanded(false);
                setViewMode('server');
                if (selectedServer) navigate(`/app/${selectedServer.id}`);
              }}
              onSelect={handleSelectServer}
              onCreate={() => setCreateOpen(true)}
              onOpenSettings={() => setSettingsOpen(true)}
              onDeleteServer={(id) => deleteServer.mutateAsync(id)}
              onServerDeleted={handleServerDeleted}
              mobileOpen={mobileSidebarOpen}
              onCloseMobile={() => setMobileSidebarOpen(false)}
              selectedServerChannels={channels ?? []}
              serverOnlineCount={onlineMembers.length}
            />
          )}

          <div className="relative min-h-0 min-w-0 flex-1">
            {!viewingCall && (
              <>
                {effectiveView === 'home' ? (
                  <HomeOverview
                    selectedServer={selectedServer}
                    servers={servers ?? []}
                    channels={channels ?? []}
                    members={onlineMembers}
                    callChannelId={session?.channelId ?? null}
                    callServerId={session?.serverId ?? null}
                    voiceState={voiceState}
                    self={selfInCall}
                    micOn={prefs.micOn}
                    camOn={prefs.camOn}
                    canInvite={canInvite}
                    user={user}
                    presenceConnected={presenceConnected}
                    isDesktop={desktop.isDesktop}
                    pttMode={ptt.mode}
                    hasAudioTested={hasAudioTested}
                    usageInsights={usageInsights}
                    onToggleMic={() => updatePrefs({ micOn: !prefs.micOn })}
                    onToggleCam={() => updatePrefs({ camOn: !prefs.camOn })}
                    onSelectChannel={handleSelectChannel}
                    onSelectServer={handleSelectServer}
                    onCreateServer={() => setCreateOpen(true)}
                    onInvite={canInvite ? () => setInviteOpen(true) : undefined}
                    onOpenFriends={() => setViewMode('friends')}
                    onOpenAudioTest={!session ? handleOpenAudioTest : undefined}
                    onOpenSettings={() => setSettingsOpen(true)}
                  />
                ) : effectiveView === 'friends' ? (
                  <FriendsView
                    currentUser={user}
                    members={onlineMembers}
                    primaryVoiceChannel={primaryVoiceChannel}
                    onStartCall={() => {
                      if (primaryVoiceChannel) handleEnterVoiceDirect(primaryVoiceChannel);
                    }}
                    addFriendOpen={addFriendOpen}
                    onAddFriendOpenChange={setAddFriendOpen}
                    servers={servers ?? []}
                    onSelectServer={handleSelectServer}
                    onInviteToServer={canInvite ? () => setInviteOpen(true) : undefined}
                    callChannelId={session?.channelId ?? null}
                    canInvite={canInvite}
                  />
                ) : !selectedServer ? (
                  <main className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
                    <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-velt-border bg-velt-bg-secondary">
                      <VeltLogo variant="glyph" size={32} decorative />
                    </div>
                    <h1 className="font-display text-velt-screen text-velt-text-primary">{EMPTY_STATES.noServers.title}</h1>
                    <p className="max-w-md text-velt-body text-velt-text-secondary">
                      {EMPTY_STATES.noServers.body}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
                      <Button
                        variant="primary"
                        size="control"
                        shape="cut"
                        data-tour="create-server"
                        onClick={() => setCreateOpen(true)}
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        {EMPTY_STATES.noServers.action}
                      </Button>
                      <Button asChild variant="outline" size="control" shape="cut">
                        <Link to="/entrar">
                          <Ticket className="h-4 w-4" aria-hidden="true" />
                          {EMPTY_STATES.noServers.secondaryAction}
                        </Link>
                      </Button>
                    </div>
                  </main>
                ) : effectiveView === 'channel' && activeTextChannel ? (
                  <TextChannelView
                    channel={activeTextChannel}
                    textChannels={textChannels}
                    primaryVoiceChannel={primaryVoiceChannel}
                    voiceLive={primaryVoiceChannel !== null && session?.channelId === primaryVoiceChannel.id}
                    server={selectedServer}
                    voiceChannels={voiceChannels}
                    callChannelId={session?.channelId ?? null}
                    members={onlineMembers}
                    onlineCount={onlineMembers.length}
                    voiceParticipantCount={liveVoiceCount}
                    onOpenSearch={() => setSearchOpen(true)}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onBackToServer={() => {
                      setViewMode('server');
                      navigate(`/app/${selectedServer.id}`);
                    }}
                    onSelectTextChannel={handleOpenTextChannel}
                    onEnterVoice={handleEnterVoiceDirect}
                  />
                ) : (
                  <ServerHubView
                    server={selectedServer}
                    channels={channels ?? []}
                    channelsLoading={channelsQuery.isPending}
                    channelsError={channelsQuery.isError ? channelsQuery.error.message : null}
                    members={onlineMembers}
                    membersLoading={membersQuery.isPending}
                    membersError={membersQuery.isError ? membersQuery.error.message : null}
                    currentUserId={user.id}
                    presenceConnected={presenceConnected}
                    callChannelId={session?.channelId ?? null}
                    voiceState={voiceState}
                    self={selfInCall}
                    micOn={prefs.micOn}
                    camOn={prefs.camOn}
                    canInvite={canInvite}
                    onToggleMic={() => updatePrefs({ micOn: !prefs.micOn })}
                    onToggleCam={() => updatePrefs({ camOn: !prefs.camOn })}
                    onEnterVoiceDirect={handleEnterVoiceDirect}
                    onOpenTextChannel={handleOpenTextChannel}
                    onOpenAudioTest={!session ? handleOpenAudioTest : undefined}
                    onInvite={canInvite ? () => setInviteOpen(true) : undefined}
                    onDeleteServer={() => deleteServer.mutateAsync(selectedServer.id)}
                    onRenameServer={async (name) => {
                      await updateServer.mutateAsync({ serverId: selectedServer.id, name });
                    }}
                    onServerDeleted={() => handleServerDeleted(selectedServer.id)}
                  />
                )}
              </>
            )}

            {/*
              A sala de chamada fica montada enquanto durar, mesmo quando o usuário volta
              para navegar no servidor ou no chat (WebSocket, WebRTC e áudio continuam ativos).
            */}
            {callActive && (
              <div className={viewingCall ? 'absolute inset-0 z-20' : 'hidden'}>
                <RoomView
                  room={session.channelId}
                  roomLabel={`${session.serverName} / ${session.channelName}`}
                  nickname={user.username}
                  token={token}
                  onSessionExpired={markSessionExpired}
                  localStream={localStream}
                  micOn={media.micOn}
                  camOn={media.camOn}
                  audioOutputId={audioOutputId}
                  onToggleMute={toggleMic}
                  onToggleCamera={toggleCam}
                  onOpenDevices={() => setDevicesOpen(true)}
                  onLeave={handleLeave}
                  onBack={() => setCallExpanded(false)}
                  globalShortcuts={globalShortcuts}
                  onHideToTray={desktop.hideToTray ?? undefined}
                  transmitting={transmitting}
                  micAvailable={media.micAvailable}
                  ptt={pttControls}
                  focusMode={a11y.focusMode}
                  memberAvatars={new Map((callMembersQuery.data ?? []).map((m) => [m.userId, m.avatarUrl]))}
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
                <MediaIssueNotice issue={media.lastIssue} onDismiss={media.clearLastIssue} />
              </div>
            )}

            {/* Barra flutuante discreta quando há chamada ativa em segundo plano */}
            {callActive && !viewingCall && (
              <div className="velt-glass fixed bottom-4 right-4 z-30 w-72 overflow-hidden rounded-2xl border border-velt-live/60 shadow-2xl">
                <CallStatusBar
                  label={`${session.serverName} / ${session.channelName}`}
                  migratingTo={transition?.channelName ?? null}
                  viewingCall={false}
                  onReturn={() => setCallExpanded(true)}
                  onLeave={handleLeave}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Tour de boas-vindas (T26): só na primeira visita; "Ver o tour de novo" na barra lateral. */}
      <OnboardingTour />

      {/* Avisos de chamada em qualquer tela: a sala fica oculta quando a chamada está minimizada. */}
      <CallToast
        selfId={user.id}
        describePlace={(notice: CallNotice) => {
          const sid = notice.serverId ?? selectedServer?.id ?? null;
          const same = sid !== null && sid === selectedServer?.id;
          // Canais de outro servidor: só se já estiverem no cache (sem buscar só para o aviso).
          const list = same ? channels : sid ? queryClient.getQueryData<Channel[]>(channelsKey(sid)) : undefined;
          const channelName = list?.find((c) => c.id === notice.channelId)?.name;
          const serverName = servers?.find((s) => s.id === sid)?.name;
          return callStartedPlace(channelName, serverName, same);
        }}
        onEnter={(notice: CallNotice) => {
          const sid = notice.serverId ?? selectedServer?.id;
          if (!sid || !notice.channelId) return;
          if (sid === selectedServer?.id) {
            const channel = voiceChannels.find((c) => c.id === notice.channelId);
            if (channel) handleEnterVoiceDirect(channel);
            return;
          }
          setCallExpanded(false);
          setViewMode('server');
          navigate(`/app/${sid}`);
          setPendingJoin({ serverId: sid, channelId: notice.channelId });
        }}
        roomChatVisible={viewingCall}
        raised={callActive && !viewingCall}
      />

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
        onDeviceChange={handleDevicePrefChange}
        stream={localStream}
        onOpenAudioTest={!session ? handleOpenAudioTest : undefined}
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

      <AudioTestDialog
        open={audioTestOpen && !session}
        onOpenChange={setAudioTestOpen}
        audioInputId={prefs.audioInputId}
        audioOutputId={audioOutputId}
        onAudioInputChange={(deviceId) => handleDevicePrefChange('audioinput', deviceId)}
        onAudioOutputChange={(deviceId) => handleDevicePrefChange('audiooutput', deviceId)}
      />

      <SessionExpiredModal
        open={callActive && sessionExpired}
        onReauthenticate={() => {
          window.open('/login', '_blank', 'noopener,noreferrer');
        }}
        onLeaveCall={handleLogout}
      />
    </MotionConfig>
  );
}
