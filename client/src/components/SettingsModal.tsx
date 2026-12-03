// client/src/components/SettingsModal.tsx
//
// Perfil Expandível com Painel Lateral Direito de Configurações Contextuais:
// Drawer deslizante à direita (Radix Dialog acessível com foco preso e Esc)
// integrado ao Velt Cognitive Swarm:
// - Identidade (display name, avatar, status customizado, bio, tags, logout)
// - Áudio & Vídeo (dispositivos reais, supressão de ruído, eco, teste de áudio, PTT)
// - Qualidade Adaptativa (480p/720p/1080p/Auto, prioridade, economia de dados, prévia ao vivo)
// - Privacidade & Segurança (pedidos de amizade, DMs, Mapa Vivo, Swarm Audit Log)
// - Notificações (horário silencioso, alertas sonoros)
// - Temas & Acessibilidade (escala, contraste, movimento, fonte, alvos grandes, foco)
// - Integrações & Swarm (Spotify/GitHub/Twitch + 7 agentes do SWARM_AGENTS_REGISTRY)
import { useId, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, FormEvent, KeyboardEvent, ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  Accessibility,
  Activity,
  AudioLines,
  Bell,
  Camera,
  Cpu,
  Eye,
  Gauge,
  GitBranch,
  LoaderCircle,
  LogOut,
  Mic,
  Music2,
  Plus,
  RotateCcw,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  Tv,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useMediaDevices } from '../hooks/useMediaDevices';
import { cn } from '../lib/utils';
import { A11Y_TEXT_SCALES, DEFAULT_A11Y_PREFS } from '../services/a11yPrefs';
import type { A11yPrefs } from '../services/a11yPrefs';
import type { LobbyPrefs } from '../services/lobbyPrefs';
import type { MicMode } from '../services/pushToTalk';
import {
  AVATAR_ALLOWED_MIME_TYPES,
  PRESENCE_MODES,
  PROFILE_TAG_PRESETS,
  SWARM_AGENTS_REGISTRY,
  computeQualityRecommendation,
  getPresenceStatusMeta,
  useProfileEngine,
  useQualityAdaptation,
  useSwarmAuditLog,
  veltSwarmBus,
  type AdaptiveQualityPreset,
  type FriendRequestPolicy,
  type PresenceMode,
  type ProfileIntegrationPrefs,
  type QualityPriority,
} from '../swarm';
import type { AuthUser } from '../types/api';
import { SUPPORTS_AUDIO_OUTPUT } from './DeviceSelector';
import type { LobbyDeviceKind } from './PreCallLobby';
import { PushToTalkSettings } from './PushToTalkSettings';
import { Avatar } from './ui/Avatar';
import { Button } from './ui/Button';
import { Chip } from './ui/Chip';

type TabId = 'identity' | 'media' | 'quality' | 'privacy' | 'notifications' | 'a11y' | 'swarm';

const TABS: { id: TabId; label: string; Icon: typeof User }[] = [
  { id: 'identity', label: 'Identidade', Icon: User },
  { id: 'media', label: 'Áudio & Vídeo', Icon: Mic },
  { id: 'quality', label: 'Qualidade Adaptativa', Icon: Gauge },
  { id: 'privacy', label: 'Privacidade & Segurança', Icon: Shield },
  { id: 'notifications', label: 'Notificações', Icon: Bell },
  { id: 'a11y', label: 'Temas & Acessibilidade', Icon: Accessibility },
  { id: 'swarm', label: 'Integrações & Swarm', Icon: Cpu },
];

export interface SettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: AuthUser;
  prefs: LobbyPrefs;
  onUpdatePrefs: (patch: Partial<LobbyPrefs>) => void;
  onDeviceChange: (kind: LobbyDeviceKind, deviceId: string | null) => void;
  stream: MediaStream | null;
  onOpenAudioTest?: () => void;
  ptt: {
    mode: MicMode;
    onModeChange: (mode: MicMode) => void;
    code: string;
    onCodeChange: (code: string) => void;
    isDesktop: boolean;
  };
  a11y: A11yPrefs;
  onUpdateA11y: (patch: Partial<A11yPrefs>) => void;
  onResetA11y: () => void;
  onLogout: () => void;
}

const selectClass =
  'h-control w-full rounded-lg border border-[#1a2d3f] bg-[#0c131d] px-3 text-velt-body text-velt-text-primary ' +
  'transition-colors hover:border-velt-accent/60 focus:border-velt-accent';

const inputClass =
  'w-full rounded-lg border border-[#1a2d3f] bg-[#0c131d] px-3 py-2 text-sm text-velt-text-primary ' +
  'placeholder:text-[#5c7288] transition-colors hover:border-velt-accent/50 focus:border-velt-accent focus:outline-none';

const QUALITY_OPTIONS: Array<{ value: AdaptiveQualityPreset; label: string; hint: string }> = [
  { value: 'auto', label: 'Auto', hint: 'Adapta pela malha P2P' },
  { value: '1080p', label: '1080p', hint: 'Até 8 Mbps (60 fps)' },
  { value: '720p', label: '720p', hint: 'Equilibrado (4 Mbps)' },
  { value: '480p', label: '480p', hint: 'Ultra leve (1.5 Mbps)' },
];

const PRIORITY_OPTIONS: Array<{ value: QualityPriority; label: string; hint: string }> = [
  {
    value: 'quality',
    label: 'Qualidade',
    hint: 'Prioriza nitidez 1080p60 e detalhes em compartilhamento de tela.',
  },
  {
    value: 'stability',
    label: 'Estabilidade',
    hint: 'Reserva margem extra de banda para proteger a voz contra oscilações.',
  },
];

const FRIEND_POLICY_OPTIONS: Array<{ value: FriendRequestPolicy; label: string; hint: string }> = [
  { value: 'everyone', label: 'Todos', hint: 'Qualquer usuário pode enviar convite de amizade.' },
  {
    value: 'friends_of_friends',
    label: 'Amigos de amigos',
    hint: 'Apenas pessoas com conexões ou servidores em comum.',
  },
  { value: 'nobody', label: 'Ninguém', hint: 'Bloqueia novos pedidos de amizade recebidos.' },
];

const INTEGRATION_ITEMS: Array<{
  key: keyof ProfileIntegrationPrefs;
  name: string;
  description: string;
  badge: string;
  Icon: typeof Music2;
}> = [
  {
    key: 'spotify',
    name: 'Spotify',
    description: 'Exibe faixa atual no status contextual e sincroniza pausa em chamada.',
    badge: 'Áudio',
    Icon: Music2,
  },
  {
    key: 'github',
    name: 'GitHub',
    description: 'Destaca atividade de dev e repositórios em canais de código e perfil.',
    badge: 'Dev',
    Icon: GitBranch,
  },
  {
    key: 'twitch',
    name: 'Twitch',
    description: 'Indica transmissão ao vivo e ajusta automaticamente privacidade de stream.',
    badge: 'Stream',
    Icon: Tv,
  },
];

const QUALITY_SCENARIOS = [
  { id: '1v1', label: '1×1 Direto (35ms)', peerCount: 1, rttMs: 35 },
  { id: 'squad', label: 'Squad 3 peers (55ms)', peerCount: 3, rttMs: 55 },
  { id: 'group', label: 'Grupo 5 peers (110ms)', peerCount: 5, rttMs: 110 },
  { id: 'high-rtt', label: 'Rede instável (190ms)', peerCount: 2, rttMs: 190 },
] as const;

function shortTag(id: string): string {
  const digits = id.replace(/[^0-9a-f]/gi, '').slice(-4).toUpperCase();
  return `#${digits || '0000'}`;
}

function formatAuditTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

interface StoredFriendHint {
  id: string;
  username: string;
}

function loadStoredFriendHints(): StoredFriendHint[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem('velt_custom_friends_v1');
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is { id: string; username: string; status?: string } =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as { id?: unknown }).id === 'string' &&
          typeof (item as { username?: unknown }).username === 'string' &&
          (item as { status?: unknown }).status !== 'pending',
      )
      .map((item) => ({ id: item.id, username: item.username }));
  } catch {
    return [];
  }
}

function presenceModeDotClass(mode: PresenceMode): string {
  switch (mode) {
    case 'focused':
      return 'bg-amber-400';
    case 'ghost_selective':
      return 'bg-purple-400';
    case 'invisible':
      return 'bg-[#64748b]';
    case 'online':
    default:
      return 'bg-velt-success';
  }
}

function ToggleRow({
  checked,
  onChange,
  title,
  hint,
  badge,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  title: string;
  hint?: string;
  badge?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-start gap-3 rounded-xl border border-transparent p-2 text-left transition-colors hover:border-[#15212e] hover:bg-white/[0.03]"
    >
      <span
        aria-hidden="true"
        className={cn(
          'relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 transition-colors',
          checked ? 'border-velt-accent bg-velt-accent' : 'border-[#33475b] bg-[#070b10]',
        )}
      >
        <span
          className={cn(
            'block h-4 w-4 rounded-full transition-transform',
            checked ? 'translate-x-[21px] bg-[#041016]' : 'translate-x-[2px] bg-velt-text-secondary',
          )}
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-velt-text-primary">
          {title}
          {badge}
        </span>
        {hint && <span className="text-xs text-velt-text-secondary">{hint}</span>}
      </span>
    </button>
  );
}

export function SettingsModal({
  open,
  onOpenChange,
  user,
  prefs,
  onUpdatePrefs,
  onDeviceChange,
  stream,
  onOpenAudioTest,
  ptt,
  a11y,
  onUpdateA11y,
  onResetA11y,
  onLogout,
}: SettingsModalProps) {
  const [tab, setTab] = useState<TabId>('identity');
  const [scenarioIdx, setScenarioIdx] = useState(0);
  const [ghostFriendInput, setGhostFriendInput] = useState('');
  const [shieldKeywordInput, setShieldKeywordInput] = useState('');
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [avatarDragOver, setAvatarDragOver] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const tabBaseId = useId();
  const devices = useMediaDevices(open, stream);

  const {
    profile,
    updateProfile,
    updateAvatar,
    removeAvatar,
    toggleTag,
    toggleIntegration,
    setPresenceMode,
    toggleGhostFriend,
    updateContentShield,
    resetProfile,
    isInQuietHours,
  } = useProfileEngine();

  const effectiveAvatarUrl = profile.avatarUrl ?? user.avatarUrl;

  const processAvatarFile = async (file: File | null | undefined): Promise<void> => {
    if (!file) return;
    setAvatarError(null);
    setAvatarBusy(true);
    try {
      await updateAvatar(file);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Não foi possível atualizar a foto de perfil.');
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleAvatarInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    event.target.value = '';
    void processAvatarFile(file);
  };

  const handleAvatarDrop = (event: DragEvent<HTMLElement>): void => {
    event.preventDefault();
    setAvatarDragOver(false);
    if (avatarBusy) return;
    const file = event.dataTransfer.files?.[0];
    void processAvatarFile(file);
  };

  const handleRemoveAvatar = (): void => {
    setAvatarError(null);
    removeAvatar();
  };

  const storedFriends = useMemo(() => {
    void open;
    void tab;
    return loadStoredFriendHints();
  }, [open, tab]);

  const friendNameById = useMemo(
    () => new Map(storedFriends.map((f) => [f.id, f.username])),
    [storedFriends],
  );

  const availableGhostSuggestions = useMemo(
    () => storedFriends.filter((f) => !profile.ghostVisibleFriendIds.includes(f.id)),
    [storedFriends, profile.ghostVisibleFriendIds],
  );

  const handleAddGhostFriend = (e: FormEvent): void => {
    e.preventDefault();
    const raw = ghostFriendInput.trim();
    if (!raw) return;
    const matched = storedFriends.find(
      (f) => f.username.toLowerCase() === raw.toLowerCase() || f.id === raw,
    );
    const targetId = matched ? matched.id : raw;
    if (!profile.ghostVisibleFriendIds.includes(targetId)) {
      toggleGhostFriend(targetId);
    }
    setGhostFriendInput('');
  };

  const handleAddShieldKeyword = (e: FormEvent): void => {
    e.preventDefault();
    const tokens = shieldKeywordInput
      .split(',')
      .map((part) => part.trim().slice(0, 48))
      .filter(Boolean);
    if (tokens.length === 0) return;

    const existingLower = new Set(profile.contentShield.mutedKeywords.map((k) => k.toLowerCase()));
    const additions: string[] = [];
    for (const token of tokens) {
      const lower = token.toLowerCase();
      if (existingLower.has(lower)) continue;
      existingLower.add(lower);
      additions.push(token);
    }
    if (additions.length > 0) {
      updateContentShield({
        mutedKeywords: [...profile.contentShield.mutedKeywords, ...additions],
      });
    }
    setShieldKeywordInput('');
  };

  const handleRemoveShieldKeyword = (keyword: string): void => {
    updateContentShield({
      mutedKeywords: profile.contentShield.mutedKeywords.filter((k) => k !== keyword),
    });
  };

  const scenario = QUALITY_SCENARIOS[scenarioIdx] ?? QUALITY_SCENARIOS[0];
  const liveRecommendation = useQualityAdaptation({
    adaptiveQuality: profile.adaptiveQuality,
    qualityPriority: profile.qualityPriority,
    dataSaver: profile.dataSaver,
    peerCount: scenario.peerCount,
    rttMs: scenario.rttMs,
  });

  const auditEvents50 = useSwarmAuditLog(50);
  const latestAudit12 = useMemo(() => [...auditEvents50.slice(-12)].reverse(), [auditEvents50]);

  const audioInputs = devices.filter(
    (d) => d.kind === 'audioinput' && d.deviceId !== '' && d.deviceId !== 'default',
  );
  const videoInputs = devices.filter(
    (d) => d.kind === 'videoinput' && d.deviceId !== '' && d.deviceId !== 'default',
  );
  const audioOutputs = devices.filter(
    (d) => d.kind === 'audiooutput' && d.deviceId !== '' && d.deviceId !== 'default',
  );

  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const idx = TABS.findIndex((t) => t.id === tab);
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      setTab(TABS[(idx + 1) % TABS.length].id);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setTab(TABS[(idx - 1 + TABS.length) % TABS.length].id);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setTab(TABS[0].id);
    } else if (event.key === 'End') {
      event.preventDefault();
      setTab(TABS[TABS.length - 1].id);
    }
  };

  const micName =
    audioInputs.find((d) => d.deviceId === prefs.audioInputId)?.label || 'Padrão do sistema';
  const camName =
    videoInputs.find((d) => d.deviceId === prefs.videoInputId)?.label || 'Padrão do sistema';
  const outName =
    audioOutputs.find((d) => d.deviceId === prefs.audioOutputId)?.label || 'Padrão do sistema';

  const qualityMatrix = useMemo(
    () => [
      {
        label: '1×1 Direto',
        rec: computeQualityRecommendation({
          adaptiveQuality: profile.adaptiveQuality,
          qualityPriority: profile.qualityPriority,
          dataSaver: profile.dataSaver,
          peerCount: 1,
          rttMs: 35,
        }),
      },
      {
        label: 'Squad (3 peers)',
        rec: computeQualityRecommendation({
          adaptiveQuality: profile.adaptiveQuality,
          qualityPriority: profile.qualityPriority,
          dataSaver: profile.dataSaver,
          peerCount: 3,
          rttMs: 55,
        }),
      },
      {
        label: 'Grupo (5 peers)',
        rec: computeQualityRecommendation({
          adaptiveQuality: profile.adaptiveQuality,
          qualityPriority: profile.qualityPriority,
          dataSaver: profile.dataSaver,
          peerCount: 5,
          rttMs: 110,
        }),
      },
    ],
    [profile.adaptiveQuality, profile.dataSaver, profile.qualityPriority],
  );

  const quietActiveNow = isInQuietHours();

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm animate-fade-in" />

        <DialogPrimitive.Content className="fixed inset-y-0 right-0 z-50 flex h-full w-full max-w-2xl flex-col border-l border-[#1a2d3f] bg-[#090e15] text-velt-text-primary shadow-2xl animate-slide-in-right focus:outline-none">
          {/* Drawer Header */}
          <div className="flex items-start justify-between gap-4 border-b border-[#15212e] bg-[#0a1017] px-5 py-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <Avatar name={user.username} size={32} src={effectiveAvatarUrl} decorative />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <DialogPrimitive.Title className="font-display text-lg font-bold text-velt-text-primary">
                    Perfil e configurações
                  </DialogPrimitive.Title>
                  <Chip variant="accent" size="sm">
                    {liveRecommendation.modeBadge}
                  </Chip>
                </div>
                <DialogPrimitive.Description className="truncate text-xs text-velt-text-secondary">
                  {user.username} {shortTag(user.id)}
                  {profile.customStatus.trim() ? ` • "${profile.customStatus.trim()}"` : ' • Painel contextual Velt Swarm'}
                </DialogPrimitive.Description>
              </div>
            </div>

            <DialogPrimitive.Close
              aria-label="Fechar"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#15212e] bg-[#0c131d] text-velt-text-secondary transition-colors hover:border-velt-accent/50 hover:text-velt-accent"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </DialogPrimitive.Close>
          </div>

          {/* Horizontal Tablist */}
          <div
            role="tablist"
            aria-label="Seções de configurações"
            onKeyDown={handleTabKeyDown}
            className="flex gap-1 overflow-x-auto border-b border-[#15212e] bg-[#090e15] px-4 py-2 velt-scroll sm:px-6"
          >
            {TABS.map(({ id, label, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  id={`${tabBaseId}-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`${tabBaseId}-panel`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setTab(id)}
                  className={cn(
                    'flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors',
                    active
                      ? 'border-velt-accent/40 bg-velt-accent/12 text-velt-accent'
                      : 'border-transparent text-velt-text-secondary hover:bg-white/5 hover:text-velt-text-primary',
                  )}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* Scrollable Tabpanel Body */}
          <div
            id={`${tabBaseId}-panel`}
            role="tabpanel"
            aria-labelledby={`${tabBaseId}-tab-${tab}`}
            className="min-h-0 flex-1 overflow-y-auto px-5 py-5 velt-scroll sm:px-6"
          >
            {/* 1. IDENTIDADE */}
            {tab === 'identity' && (
              <div className="space-y-5">
                <section
                  onDragOver={(e) => {
                    e.preventDefault();
                    setAvatarDragOver(true);
                  }}
                  onDragLeave={() => setAvatarDragOver(false)}
                  onDrop={handleAvatarDrop}
                  className={cn(
                    'space-y-3 rounded-2xl border p-4 transition-colors',
                    avatarDragOver
                      ? 'border-velt-accent bg-velt-accent/10'
                      : 'border-[#15212e] bg-[#0c131d]',
                  )}
                >
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept={AVATAR_ALLOWED_MIME_TYPES.join(',')}
                    onChange={handleAvatarInputChange}
                    aria-label="Selecionar arquivo de foto de perfil"
                    className="sr-only"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <button
                        type="button"
                        onClick={() => avatarInputRef.current?.click()}
                        disabled={avatarBusy}
                        aria-label="Alterar foto de perfil"
                        title="Clique ou arraste uma imagem para alterar a foto de perfil"
                        className="group relative shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-velt-accent"
                      >
                        <Avatar
                          name={user.username}
                          size={64}
                          src={effectiveAvatarUrl}
                          decorative
                          className="transition-opacity group-hover:opacity-80"
                        />
                        <span
                          aria-hidden="true"
                          className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#0c131d] bg-velt-accent text-[#041016] shadow-md transition-transform group-hover:scale-105"
                        >
                          {avatarBusy ? (
                            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Camera className="h-3.5 w-3.5" />
                          )}
                        </span>
                      </button>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate font-display text-xl font-bold text-velt-text-primary">
                            {user.username}
                          </h3>
                          <span className="rounded-md bg-[#132130] px-2 py-0.5 font-mono text-xs text-velt-accent">
                            {shortTag(user.id)}
                          </span>
                        </div>
                        <p className="truncate font-mono text-xs text-velt-text-secondary">
                          {user.email}
                        </p>
                        <p className="mt-1 truncate text-xs text-[#8ba1b8]">
                          {profile.customStatus.trim() || 'Sem status customizado'}
                        </p>
                      </div>
                    </div>

                    <Button
                      variant="off"
                      size="control-sm"
                      shape="cut"
                      onClick={() => {
                        onOpenChange(false);
                        onLogout();
                      }}
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      Sair da conta
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#15212e] pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={avatarBusy}
                        onClick={() => avatarInputRef.current?.click()}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-velt-accent/40 bg-velt-accent/12 px-3 text-xs font-semibold text-velt-accent transition-colors hover:border-velt-accent hover:bg-velt-accent/20 disabled:opacity-50"
                      >
                        {avatarBusy ? (
                          <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {profile.avatarUrl ? 'Alterar foto' : 'Enviar foto'}
                      </button>

                      {profile.avatarUrl && (
                        <button
                          type="button"
                          disabled={avatarBusy}
                          onClick={handleRemoveAvatar}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#2a3b4e] bg-[#090e15] px-3 text-xs font-semibold text-velt-text-secondary transition-colors hover:border-velt-error/50 hover:text-velt-error disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Remover foto
                        </button>
                      )}
                    </div>

                    <span className="font-mono text-[11px] text-[#6d849b]">
                      PNG, JPEG ou WebP • máx. 5 MB (arraste aqui)
                    </span>
                  </div>

                  {avatarError && (
                    <p
                      role="alert"
                      className="rounded-lg border border-velt-error/40 bg-velt-error/10 px-3 py-2 text-xs text-velt-error"
                    >
                      {avatarError}
                    </p>
                  )}
                </section>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5 sm:col-span-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="profile-custom-status"
                        className="text-xs font-semibold uppercase tracking-wider text-velt-text-secondary"
                      >
                        Status customizado
                      </label>
                      <span className="font-mono text-[11px] text-[#6d849b]">
                        {profile.customStatus.length}/80
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <input
                        id="profile-custom-status"
                        type="text"
                        maxLength={80}
                        value={profile.customStatus}
                        onChange={(e) => updateProfile({ customStatus: e.target.value })}
                        placeholder="Ex.: Em partida rankeada, estudando Go, ouvindo synth..."
                        className={inputClass}
                      />
                      {profile.customStatus.length > 0 && (
                        <button
                          type="button"
                          onClick={() => updateProfile({ customStatus: '' })}
                          aria-label="Limpar status customizado"
                          className="shrink-0 rounded-lg border border-[#1a2d3f] bg-[#0c131d] px-3 text-xs text-velt-text-secondary transition-colors hover:border-velt-accent/50 hover:text-velt-text-primary"
                        >
                          Limpar
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5 sm:col-span-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="profile-bio"
                        className="text-xs font-semibold uppercase tracking-wider text-velt-text-secondary"
                      >
                        Bio
                      </label>
                      <span className="font-mono text-[11px] text-[#6d849b]">
                        {profile.bio.length}/280
                      </span>
                    </div>
                    <textarea
                      id="profile-bio"
                      rows={3}
                      maxLength={280}
                      value={profile.bio}
                      onChange={(e) => updateProfile({ bio: e.target.value })}
                      placeholder="Conte para sua squad quais jogos você curte, sua stack ou horários livres..."
                      className={cn(inputClass, 'resize-none')}
                    />
                  </div>
                </div>

                <section className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                      Tags de Perfil
                    </span>
                    <span className="font-mono text-[11px] text-[#6d849b]">
                      {profile.tags.length} selecionada{profile.tags.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Tags de perfil">
                    {PROFILE_TAG_PRESETS.map((tag) => {
                      const active = profile.tags.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleTag(tag)}
                          className={cn(
                            'min-h-[34px] rounded-full border px-3.5 text-xs font-semibold transition-colors',
                            active
                              ? 'border-velt-accent bg-velt-accent/15 text-velt-accent'
                              : 'border-[#1a2d3f] bg-[#090e15] text-velt-text-secondary hover:border-velt-accent/40 hover:text-velt-text-primary',
                          )}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                      Padrões de entrada na sala
                    </span>
                    <div className="space-y-2">
                      <ToggleRow
                        checked={prefs.micOn}
                        onChange={(micOn) => onUpdatePrefs({ micOn })}
                        title="Entrar com microfone ligado"
                        hint="Desligado: você entra mutado."
                      />
                      <ToggleRow
                        checked={prefs.camOn}
                        onChange={(camOn) => onUpdatePrefs({ camOn })}
                        title="Entrar com câmera ligada"
                        hint="Você pode ligar depois na call."
                      />
                    </div>
                  </div>

                  <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#15212e] bg-[#0c131d] p-4 text-xs text-velt-text-secondary">
                    <div className="space-y-1">
                      <strong className="block text-sm text-velt-text-primary">Conta &amp; Dispositivos</strong>
                      <p>Autenticação por e-mail e senha (JWT).</p>
                      {user.termsVersion && (
                        <p className="font-mono text-[11px] text-[#758ca3]">
                          Termos aceitos: {user.termsVersion}
                        </p>
                      )}
                    </div>
                    <div className="space-y-1 border-t border-[#15212e] pt-2.5 text-[11px]">
                      <div className="truncate">Microfone: {micName}</div>
                      <div className="truncate">Câmera: {camName}</div>
                      <div className="truncate">Saída: {outName}</div>
                    </div>
                  </div>
                </section>
              </div>
            )}

            {/* 2. ÁUDIO & VÍDEO */}
            {tab === 'media' && (
              <div className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="settings-mic" className="text-xs font-semibold text-velt-text-primary">
                      Microfone
                    </label>
                    <select
                      id="settings-mic"
                      className={selectClass}
                      value={prefs.audioInputId ?? ''}
                      onChange={(e) => onDeviceChange('audioinput', e.target.value || null)}
                    >
                      <option value="">Padrão do sistema</option>
                      {audioInputs.map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || `Microfone ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="settings-cam" className="text-xs font-semibold text-velt-text-primary">
                      Câmera
                    </label>
                    <select
                      id="settings-cam"
                      className={selectClass}
                      value={prefs.videoInputId ?? ''}
                      onChange={(e) => onDeviceChange('videoinput', e.target.value || null)}
                    >
                      <option value="">Padrão do sistema</option>
                      {videoInputs.map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || `Câmera ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5 sm:col-span-2">
                    {SUPPORTS_AUDIO_OUTPUT ? (
                      <>
                        <label htmlFor="settings-speaker" className="text-xs font-semibold text-velt-text-primary">
                          Alto-falante
                        </label>
                        <select
                          id="settings-speaker"
                          className={selectClass}
                          value={prefs.audioOutputId ?? ''}
                          onChange={(e) => onDeviceChange('audiooutput', e.target.value || null)}
                        >
                          <option value="">Padrão do sistema</option>
                          {audioOutputs.map((d, i) => (
                            <option key={d.deviceId} value={d.deviceId}>
                              {d.label || `Alto-falante ${i + 1}`}
                            </option>
                          ))}
                        </select>
                      </>
                    ) : (
                      <p className="rounded-xl border border-[#15212e] bg-[#0c131d] px-3 py-2.5 text-xs text-velt-text-secondary">
                        Saída de áudio: padrão do sistema (este navegador não permite selecionar).
                      </p>
                    )}
                  </div>
                </div>

                {onOpenAudioTest && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                    <div>
                      <p className="text-sm font-semibold text-velt-text-primary">Teste de microfone e retorno</p>
                      <p className="text-xs text-velt-text-secondary">
                        Meça o nível de entrada em tempo real e teste a saída escolhida.
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="control-sm"
                      shape="cut"
                      onClick={() => {
                        onOpenChange(false);
                        onOpenAudioTest();
                      }}
                    >
                      <AudioLines className="h-4 w-4" aria-hidden="true" />
                      Testar áudio em tempo real
                    </Button>
                  </div>
                )}

                <section className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                      Processamento de Áudio &amp; Câmera
                    </span>
                    <Chip variant="accent" size="sm">
                      AgentProfileEngine
                    </Chip>
                  </div>
                  <div className="space-y-2">
                    <ToggleRow
                      checked={profile.noiseSuppression}
                      onChange={(noiseSuppression) => updateProfile({ noiseSuppression })}
                      title="Supressão de ruído (Noise Suppression)"
                      hint="Filtra teclado mecânico, ventoinha e ruído de fundo na captura."
                    />
                    <ToggleRow
                      checked={profile.echoCancellation}
                      onChange={(echoCancellation) => updateProfile({ echoCancellation })}
                      title="Cancelamento de eco (Echo Cancellation)"
                      hint="Evita microfonia e retorno da voz quando estiver usando caixas de som."
                    />
                    <ToggleRow
                      checked={!prefs.camOn}
                      onChange={(off) => onUpdatePrefs({ camOn: !off })}
                      title="Desligar a câmera ao entrar"
                      hint="A prévia continua espelhada para você; os outros veem a imagem normal."
                    />
                  </div>
                </section>

                <div className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <PushToTalkSettings
                    mode={ptt.mode}
                    onModeChange={ptt.onModeChange}
                    code={ptt.code}
                    onCodeChange={ptt.onCodeChange}
                    isDesktop={ptt.isDesktop}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#15212e] bg-[#0c131d] p-4 text-xs text-velt-text-secondary">
                  <span>
                    <strong className="text-velt-text-primary">Áudio no compartilhamento de tela:</strong>{' '}
                    o sistema abre o seletor nativo e prioriza nitidez/detalhe de leitura.
                  </span>
                  <Chip variant="accent" size="sm">
                    App: sim · Web: navegador
                  </Chip>
                </div>
              </div>
            )}

            {/* 3. QUALIDADE ADAPTATIVA */}
            {tab === 'quality' && (
              <div className="space-y-5">
                <section className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <span className="mb-3 block text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                    Resolução alvo
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="Resolução alvo de vídeo"
                    className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
                  >
                    {QUALITY_OPTIONS.map((opt) => {
                      const active = profile.adaptiveQuality === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => updateProfile({ adaptiveQuality: opt.value })}
                          className={cn(
                            'flex flex-col items-start rounded-xl border p-3 text-left transition-colors',
                            active
                              ? 'border-velt-accent bg-velt-accent/12 text-velt-text-primary'
                              : 'border-[#1a2d3f] bg-[#090e15] text-velt-text-secondary hover:border-velt-accent/40 hover:text-velt-text-primary',
                          )}
                        >
                          <span className="font-mono text-sm font-bold text-velt-accent">{opt.label}</span>
                          <span className="mt-1 text-[11px] leading-tight text-[#8ba1b8]">{opt.hint}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <span className="mb-3 block text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                    Prioridade de transmissão
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="Prioridade de transmissão"
                    className="grid gap-2.5 sm:grid-cols-2"
                  >
                    {PRIORITY_OPTIONS.map((opt) => {
                      const active = profile.qualityPriority === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => updateProfile({ qualityPriority: opt.value })}
                          className={cn(
                            'flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors',
                            active
                              ? 'border-velt-accent bg-velt-accent/12 text-velt-text-primary'
                              : 'border-[#1a2d3f] bg-[#090e15] text-velt-text-secondary hover:border-velt-accent/40 hover:text-velt-text-primary',
                          )}
                        >
                          <span className="text-sm font-semibold">{opt.label}</span>
                          <span className="mt-1 text-xs text-[#8ba1b8]">{opt.hint}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-3 border-t border-[#15212e] pt-3">
                    <ToggleRow
                      checked={profile.dataSaver}
                      onChange={(dataSaver) => updateProfile({ dataSaver })}
                      title="Modo Economia de Dados"
                      hint="Força teto de 480p30 (1.2–1.5 Mbps por peer) para economizar franquia e CPU."
                      badge={
                        profile.dataSaver ? (
                          <Chip variant="warning" size="sm">
                            Economia ativa
                          </Chip>
                        ) : undefined
                      }
                    />
                  </div>
                </section>

                {/* Live Quality Adaptation Readout */}
                <section className="rounded-2xl border border-velt-accent/30 bg-[#0b1724] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-[11px] uppercase tracking-wider text-velt-accent">
                        AgentQualityAdaptation • Simulador ao vivo
                      </span>
                      <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
                        <span className="font-display text-2xl font-bold text-velt-text-primary">
                          {liveRecommendation.resolutionLabel}
                        </span>
                        <span className="font-mono text-sm font-semibold text-velt-accent">
                          {liveRecommendation.maxBitrateMbps} Mbps/peer
                        </span>
                      </div>
                    </div>
                    <Chip variant={profile.dataSaver ? 'warning' : 'accent'} size="sm">
                      {liveRecommendation.modeBadge}
                    </Chip>
                  </div>

                  <p className="mt-2 text-xs text-velt-text-secondary">{liveRecommendation.reason}</p>

                  <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Cenário de rede para simulação">
                    {QUALITY_SCENARIOS.map((item, idx) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={scenarioIdx === idx}
                        onClick={() => setScenarioIdx(idx)}
                        className={cn(
                          'rounded-lg border px-2.5 py-1 font-mono text-[11px] transition-colors',
                          scenarioIdx === idx
                            ? 'border-velt-accent bg-velt-accent/15 text-velt-accent'
                            : 'border-[#1a2d3f] bg-[#090e15] text-[#8ba1b8] hover:text-velt-text-primary',
                        )}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  <div className="mt-3 grid gap-2 border-t border-[#1a2d3f] pt-3 sm:grid-cols-3">
                    {qualityMatrix.map(({ label, rec }) => (
                      <div key={label} className="rounded-xl border border-[#15212e] bg-[#090e15] p-2.5">
                        <div className="text-[11px] text-[#8ba1b8]">{label}</div>
                        <div className="mt-0.5 font-mono text-xs font-bold text-velt-text-primary">
                          {rec.resolutionLabel} • {rec.maxBitrateMbps} Mbps
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            )}

            {/* 4. PRIVACIDADE & SEGURANÇA */}
            {tab === 'privacy' && (
              <div className="space-y-5">
                {/* Modo de Presença Dinâmico + Lista Branca (Fantasma Seletivo) */}
                <section className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                      Modo de Presença Dinâmico
                    </span>
                    <Chip variant="accent" size="sm">
                      {getPresenceStatusMeta(profile.presenceMode).label}
                    </Chip>
                  </div>

                  <div
                    role="radiogroup"
                    aria-label="Modo de presença dinâmico"
                    className="grid gap-2 sm:grid-cols-2"
                  >
                    {PRESENCE_MODES.map((mode) => {
                      const meta = getPresenceStatusMeta(mode);
                      const active = profile.presenceMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setPresenceMode(mode)}
                          className={cn(
                            'flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors',
                            active
                              ? 'border-velt-accent bg-velt-accent/12 text-velt-text-primary'
                              : 'border-[#1a2d3f] bg-[#090e15] text-velt-text-secondary hover:border-velt-accent/40 hover:text-velt-text-primary',
                          )}
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 text-sm font-semibold text-velt-text-primary">
                              <span
                                className={cn('h-2 w-2 rounded-full', presenceModeDotClass(mode))}
                                aria-hidden="true"
                              />
                              <span>{meta.label}</span>
                            </span>
                            <span className="rounded-full bg-[#132130] px-2 py-0.5 font-mono text-[10px] text-velt-accent">
                              {meta.badge}
                            </span>
                          </div>
                          <p className="text-xs leading-snug text-[#8ba1b8]">{meta.description}</p>
                        </button>
                      );
                    })}
                  </div>

                  {profile.presenceMode === 'ghost_selective' && (
                    <div className="mt-4 space-y-3 rounded-xl border border-purple-400/25 bg-[#090f18] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Eye className="h-4 w-4 text-purple-300" aria-hidden="true" />
                          <span className="text-xs font-semibold text-velt-text-primary">
                            Amigos Visíveis (Lista Branca)
                          </span>
                        </div>
                        <span className="rounded-full bg-purple-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-purple-300">
                          {profile.ghostVisibleFriendIds.length} VIP
                        </span>
                      </div>

                      <p className="text-xs text-velt-text-secondary">
                        Apenas os amigos abaixo veem você online; todos os outros enxergam seu status como offline.
                      </p>

                      <form onSubmit={handleAddGhostFriend} className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={ghostFriendInput}
                          onChange={(e) => setGhostFriendInput(e.target.value)}
                          placeholder="Nome ou ID do amigo (ex.: Luna)"
                          aria-label="Adicionar amigo na lista branca do Modo Fantasma"
                          className={cn(inputClass, 'min-w-0 flex-1 py-1.5 text-xs')}
                        />
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1 rounded-lg bg-velt-accent px-3 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Adicionar</span>
                        </button>
                      </form>

                      {profile.ghostVisibleFriendIds.length === 0 ? (
                        <p className="rounded-lg border border-dashed border-[#233548] px-3 py-2 text-xs text-[#8ba1b8]">
                          Nenhum amigo na lista VIP ainda. Adicione um nome/ID acima ou clique no olho na aba Amigos.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5" role="list" aria-label="Amigos visíveis no Modo Fantasma">
                          {profile.ghostVisibleFriendIds.map((friendId) => {
                            const label = friendNameById.get(friendId) ?? friendId;
                            return (
                              <span
                                key={friendId}
                                role="listitem"
                                title={label !== friendId ? `ID: ${friendId}` : undefined}
                                className="inline-flex items-center gap-1.5 rounded-full border border-purple-400/35 bg-purple-500/15 px-2.5 py-1 text-xs font-medium text-purple-200"
                              >
                                <span>{label}</span>
                                <button
                                  type="button"
                                  onClick={() => toggleGhostFriend(friendId)}
                                  aria-label={`Remover ${label} da lista VIP`}
                                  className="rounded-full p-0.5 text-purple-200/80 transition hover:bg-white/10 hover:text-white"
                                >
                                  <X className="h-3 w-3" aria-hidden="true" />
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {availableGhostSuggestions.length > 0 && (
                        <div className="space-y-1.5 border-t border-[#162434] pt-2.5">
                          <span className="block text-[11px] font-semibold text-velt-text-secondary">
                            Contatos salvos (clique para liberar):
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {availableGhostSuggestions.slice(0, 8).map((friend) => (
                              <button
                                key={friend.id}
                                type="button"
                                onClick={() => toggleGhostFriend(friend.id)}
                                className="inline-flex items-center gap-1 rounded-full border border-[#1f3347] bg-[#0c1622] px-2.5 py-0.5 text-[11px] text-velt-text-secondary transition hover:border-velt-accent/45 hover:text-velt-accent"
                              >
                                <Plus className="h-3 w-3" aria-hidden="true" />
                                <span>{friend.username}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* Escudo de Conteúdo (Content Shield) */}
                <section className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-velt-accent" aria-hidden="true" />
                      <h3 className="text-sm font-semibold text-velt-text-primary">
                        Escudo de Conteúdo (Content Shield)
                      </h3>
                    </div>
                    <Chip variant={profile.contentShield.enabled ? 'ok' : 'neutral'} size="sm">
                      {profile.contentShield.enabled ? 'Ativo' : 'Desativado'}
                    </Chip>
                  </div>

                  <div className="space-y-2">
                    <ToggleRow
                      checked={profile.contentShield.enabled}
                      onChange={(enabled) => updateContentShield({ enabled })}
                      title="Ativar Escudo de Conteúdo"
                      hint="Protege sua leitura nos canais mascarando mensagens com spoilers, termos técnicos ou gatilhos."
                    />
                    <ToggleRow
                      checked={profile.contentShield.hideSpoilers}
                      onChange={(hideSpoilers) => updateContentShield({ hideSpoilers })}
                      title="Ocultar spoilers (||texto||)"
                      hint="Desfoca automaticamente mensagens marcadas com ||spoilers|| ou [spoiler]."
                    />
                    <ToggleRow
                      checked={profile.contentShield.blurUnknownTechnicalTerms}
                      onChange={(blurUnknownTechnicalTerms) =>
                        updateContentShield({ blurUnknownTechnicalTerms })
                      }
                      title="Ocultar termos técnicos avançados"
                      hint="Mascarar jargões complexos (ex.: borrow checker, rwlock, k8s) até clicar para revelar."
                    />
                  </div>

                  <div className="mt-4 space-y-2.5 border-t border-[#15212e] pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="content-shield-keyword-input"
                        className="text-xs font-semibold uppercase tracking-wider text-velt-text-secondary"
                      >
                        Palavras / Gatilhos filtrados
                      </label>
                      <span className="font-mono text-[11px] text-[#6d849b]">
                        {profile.contentShield.mutedKeywords.length} filtro
                        {profile.contentShield.mutedKeywords.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    <form onSubmit={handleAddShieldKeyword} className="flex flex-wrap gap-2">
                      <input
                        id="content-shield-keyword-input"
                        type="text"
                        value={shieldKeywordInput}
                        onChange={(e) => setShieldKeywordInput(e.target.value)}
                        placeholder="Ex.: vazamento, final boss, spoiler..."
                        className={cn(inputClass, 'min-w-0 flex-1 py-1.5 text-xs')}
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 rounded-lg bg-velt-accent px-3 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Adicionar</span>
                      </button>
                    </form>

                    {profile.contentShield.mutedKeywords.length === 0 ? (
                      <p className="text-xs text-[#8ba1b8]">
                        Nenhum gatilho personalizado adicionado.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5" role="list" aria-label="Palavras filtradas pelo Escudo de Conteúdo">
                        {profile.contentShield.mutedKeywords.map((kw) => (
                          <span
                            key={kw}
                            role="listitem"
                            className="inline-flex items-center gap-1.5 rounded-full border border-velt-accent/35 bg-velt-accent/10 px-2.5 py-1 font-mono text-xs text-velt-accent"
                          >
                            <span>{kw}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveShieldKeyword(kw)}
                              aria-label={`Remover gatilho ${kw}`}
                              className="rounded-full p-0.5 text-velt-accent/80 transition hover:bg-white/10 hover:text-white"
                            >
                              <X className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </section>

                <section className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <span className="mb-3 block text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                    Quem pode adicionar você como amigo
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="Política de pedidos de amizade"
                    className="space-y-2"
                  >
                    {FRIEND_POLICY_OPTIONS.map((opt) => {
                      const active = profile.privacy.allowFriendRequests === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() =>
                            updateProfile({ privacy: { allowFriendRequests: opt.value } })
                          }
                          className={cn(
                            'flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors',
                            active
                              ? 'border-velt-accent bg-velt-accent/12 text-velt-text-primary'
                              : 'border-[#1a2d3f] bg-[#090e15] text-velt-text-secondary hover:border-velt-accent/40 hover:text-velt-text-primary',
                          )}
                        >
                          <div>
                            <div className="text-sm font-semibold">{opt.label}</div>
                            <div className="text-xs text-[#8ba1b8]">{opt.hint}</div>
                          </div>
                          <span
                            aria-hidden="true"
                            className={cn(
                              'h-4 w-4 shrink-0 rounded-full border-2',
                              active ? 'border-velt-accent bg-velt-accent' : 'border-[#4c6278]',
                            )}
                          />
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-4 space-y-2 border-t border-[#15212e] pt-3">
                    <ToggleRow
                      checked={profile.privacy.blockStrangerDms}
                      onChange={(blockStrangerDms) => updateProfile({ privacy: { blockStrangerDms } })}
                      title="Bloquear DMs de desconhecidos"
                      hint="Filtra mensagens diretas de usuários fora da sua lista de amigos."
                    />
                    <ToggleRow
                      checked={profile.privacy.shareLiveMap}
                      onChange={(shareLiveMap) => updateProfile({ privacy: { shareLiveMap } })}
                      title="Visibilidade no Mapa Vivo (Social Hub)"
                      hint="Permite exibir seu ponto de presença e pulso no radar social dos amigos."
                    />
                  </div>
                </section>

                {/* Swarm Audit Log */}
                <section className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Activity className="h-4 w-4 text-velt-accent" aria-hidden="true" />
                      <h3 className="text-sm font-semibold text-velt-text-primary">
                        Swarm Audit Log
                      </h3>
                      <span className="rounded-full bg-[#132130] px-2 py-0.5 font-mono text-[11px] text-velt-accent">
                        {latestAudit12.length} recentes
                      </span>
                    </div>

                    {latestAudit12.length > 0 && (
                      <button
                        type="button"
                        onClick={() => veltSwarmBus.clear()}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#1a2d3f] bg-[#090e15] px-2.5 py-1 text-[11px] text-velt-text-secondary transition-colors hover:border-velt-error/40 hover:text-velt-error"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        Limpar
                      </button>
                    )}
                  </div>

                  {latestAudit12.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-[#1a2d3f] px-3 py-4 text-center text-xs text-[#8ba1b8]">
                      Nenhum evento registrado ainda nesta sessão. Altere qualquer preferência para inspecionar os eventos locais.
                    </p>
                  ) : (
                    <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1 velt-scroll" role="list">
                      {latestAudit12.map((evt) => (
                        <li
                          key={evt.id}
                          className="rounded-xl border border-[#15212e] bg-[#090e15] px-3 py-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-semibold text-velt-accent">
                              {evt.agent}
                            </span>
                            <span className="font-mono text-[10px] text-[#6d849b]">
                              {evt.topic} • {formatAuditTime(evt.timestamp)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-velt-text-secondary">{evt.summary}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            )}

            {/* 5. NOTIFICAÇÕES */}
            {tab === 'notifications' && (
              <div className="space-y-5">
                <section className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                    Sons e alertas
                  </span>
                  <ToggleRow
                    checked={profile.notifications.soundEnabled}
                    onChange={(soundEnabled) =>
                      updateProfile({ notifications: { soundEnabled } })
                    }
                    title="Alertas sonoros"
                    hint="Sons sutis ao entrar ou sair da call e ao receber novos convites."
                  />
                </section>

                <section className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                      Horário Silencioso (Quiet Hours)
                    </span>
                    <Chip variant={quietActiveNow ? 'warning' : 'neutral'} size="sm">
                      {quietActiveNow
                        ? 'Ativo agora'
                        : profile.notifications.quietHoursEnabled
                          ? 'Agendado'
                          : 'Desativado'}
                    </Chip>
                  </div>

                  <ToggleRow
                    checked={profile.notifications.quietHoursEnabled}
                    onChange={(quietHoursEnabled) =>
                      updateProfile({ notifications: { quietHoursEnabled } })
                    }
                    title="Silenciar notificações no período programado"
                    hint="Durante esta janela, alertas sonoros ficam suspensos automaticamente."
                  />

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="quiet-start" className="text-xs font-semibold text-velt-text-secondary">
                        Início
                      </label>
                      <input
                        id="quiet-start"
                        type="time"
                        value={profile.notifications.quietStart}
                        onChange={(e) =>
                          updateProfile({ notifications: { quietStart: e.target.value } })
                        }
                        className={inputClass}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="quiet-end" className="text-xs font-semibold text-velt-text-secondary">
                        Fim
                      </label>
                      <input
                        id="quiet-end"
                        type="time"
                        value={profile.notifications.quietEnd}
                        onChange={(e) =>
                          updateProfile({ notifications: { quietEnd: e.target.value } })
                        }
                        className={inputClass}
                      />
                    </div>
                  </div>
                </section>

                <div className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4 text-xs text-velt-text-secondary">
                  Servidores silenciados atualmente:{' '}
                  <strong className="font-mono text-velt-text-primary">
                    {profile.notifications.mutedServerIds.length}
                  </strong>
                </div>
              </div>
            )}

            {/* 6. TEMAS & ACESSIBILIDADE */}
            {tab === 'a11y' && (
              <div className="space-y-5">
                <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <div>
                    <span className="text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                      Tema Ativo
                    </span>
                    <p className="mt-0.5 text-sm font-semibold text-velt-text-primary">
                      Cyber Ciano v4 {a11y.highContrast ? '• Alto Contraste' : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    <span className="h-5 w-5 rounded-md border border-white/15 bg-[#070B10]" />
                    <span className="h-5 w-5 rounded-md border border-white/15 bg-[#090E15]" />
                    <span className="h-5 w-5 rounded-md border border-white/15 bg-[#06D6F0]" />
                    <span className="h-5 w-5 rounded-md border border-white/15 bg-[#F97316]" />
                  </div>
                </section>

                <section className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-semibold text-velt-text-primary">Tamanho do texto</span>
                    <span className="velt-data text-velt-accent">{a11y.textScale}%</span>
                  </div>
                  <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tamanho do texto">
                    {A11Y_TEXT_SCALES.map((scale) => (
                      <button
                        key={scale}
                        type="button"
                        role="radio"
                        aria-checked={a11y.textScale === scale}
                        onClick={() => onUpdateA11y({ textScale: scale })}
                        className={cn(
                          'min-h-[36px] rounded-full border px-3.5 font-mono text-xs font-semibold transition-colors',
                          a11y.textScale === scale
                            ? 'border-velt-accent bg-velt-accent text-[#041016]'
                            : 'border-[#1a2d3f] bg-[#090e15] text-velt-text-secondary hover:border-velt-accent hover:text-velt-text-primary',
                        )}
                      >
                        {scale}%
                      </button>
                    ))}
                  </div>
                </section>

                <section className="grid gap-3 rounded-2xl border border-[#15212e] bg-[#0c131d] p-4 sm:grid-cols-2">
                  <ToggleRow
                    checked={a11y.highContrast}
                    onChange={(highContrast) => onUpdateA11y({ highContrast })}
                    title="Alto contraste"
                    hint="Bordas e textos de apoio mais fortes."
                  />
                  <ToggleRow
                    checked={a11y.reducedMotion}
                    onChange={(reducedMotion) => onUpdateA11y({ reducedMotion })}
                    title="Reduzir movimento"
                    hint="Desativa animações e transições contínuas."
                  />
                  <ToggleRow
                    checked={a11y.systemFont}
                    onChange={(systemFont) => onUpdateA11y({ systemFont })}
                    title="Fonte do sistema"
                    hint="Troca Atkinson Hyperlegible pela fonte padrão."
                  />
                  <ToggleRow
                    checked={a11y.largeTargets}
                    onChange={(largeTargets) => onUpdateA11y({ largeTargets })}
                    title="Alvos grandes"
                    hint="Botões e campos com 48 px de altura."
                  />
                  <div className="sm:col-span-2">
                    <ToggleRow
                      checked={a11y.focusMode}
                      onChange={(focusMode) => onUpdateA11y({ focusMode })}
                      title="Modo foco na chamada"
                      hint="HUD mínimo na sala: mostra só AO VIVO e status essencial."
                    />
                  </div>
                </section>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#15212e] bg-[#0c131d] p-4">
                  <div>
                    <strong className="block text-sm text-velt-text-primary">Atalhos de teclado</strong>
                    <p className="mt-1 font-mono text-xs text-velt-text-secondary">
                      <kbd className="rounded bg-velt-border px-1.5 py-0.5 text-velt-text-primary">M</kbd> mic ·{' '}
                      <kbd className="rounded bg-velt-border px-1.5 py-0.5 text-velt-text-primary">C</kbd> câmera ·{' '}
                      <kbd className="rounded bg-velt-border px-1.5 py-0.5 text-velt-text-primary">Ctrl K</kbd> buscar ·{' '}
                      <kbd className="rounded bg-velt-border px-1.5 py-0.5 text-velt-text-primary">Esc</kbd> fechar
                    </p>
                  </div>

                  <Button
                    variant="outline"
                    size="control-sm"
                    shape="cut"
                    disabled={JSON.stringify(a11y) === JSON.stringify(DEFAULT_A11Y_PREFS)}
                    onClick={onResetA11y}
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    Restaurar padrão
                  </Button>
                </div>
              </div>
            )}

            {/* 7. INTEGRAÇÕES & SWARM */}
            {tab === 'swarm' && (
              <div className="space-y-5">
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                      Integrações conectadas
                    </span>
                    <span className="font-mono text-[11px] text-[#6d849b]">
                      Persistido localmente
                    </span>
                  </div>

                  <div className="grid gap-3">
                    {INTEGRATION_ITEMS.map(({ key, name, description, badge, Icon }) => {
                      const connected = profile.integrations[key];
                      return (
                        <div
                          key={key}
                          className={cn(
                            'flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 transition-colors',
                            connected
                              ? 'border-velt-accent/40 bg-[#0b1824]'
                              : 'border-[#15212e] bg-[#0c131d]',
                          )}
                        >
                          <div className="flex min-w-0 flex-1 items-start gap-3">
                            <span
                              className={cn(
                                'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border',
                                connected
                                  ? 'border-velt-accent/40 bg-velt-accent/15 text-velt-accent'
                                  : 'border-[#1a2d3f] bg-[#090e15] text-velt-text-secondary',
                              )}
                            >
                              <Icon className="h-4 w-4" aria-hidden="true" />
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-velt-text-primary">{name}</span>
                                <Chip variant={connected ? 'ok' : 'neutral'} size="sm">
                                  {connected ? 'Conectado' : 'Desconectado'}
                                </Chip>
                                <span className="font-mono text-[10px] text-[#6d849b]">{badge}</span>
                              </div>
                              <p className="mt-0.5 text-xs text-velt-text-secondary">{description}</p>
                            </div>
                          </div>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={connected}
                            aria-label={`${connected ? 'Desconectar' : 'Conectar'} ${name}`}
                            onClick={() => toggleIntegration(key)}
                            className={cn(
                              'min-h-[34px] shrink-0 rounded-xl border px-3.5 text-xs font-semibold transition-colors',
                              connected
                                ? 'border-velt-accent/40 bg-velt-accent/15 text-velt-accent hover:bg-velt-accent/25'
                                : 'border-[#1a2d3f] bg-[#090e15] text-velt-text-secondary hover:border-velt-accent/40 hover:text-velt-text-primary',
                            )}
                          >
                            {connected ? 'Desconectar' : 'Conectar'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>

                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-velt-accent" aria-hidden="true" />
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-velt-text-secondary">
                        Velt Swarm ({SWARM_AGENTS_REGISTRY.length} Agentes)
                      </h3>
                    </div>
                    <Button
                      variant="outline"
                      size="control-sm"
                      shape="cut"
                      onClick={resetProfile}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Resetar perfil
                    </Button>
                  </div>

                  <div className="grid gap-3">
                    {SWARM_AGENTS_REGISTRY.map((agent) => {
                      const agentEvents = auditEvents50.filter((e) => e.agent === agent.id);
                      const lastEvent = agentEvents[agentEvents.length - 1];
                      return (
                        <article
                          key={agent.id}
                          className="rounded-2xl border border-[#15212e] bg-[#0c131d] p-3.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <h4 className="font-display text-sm font-bold text-velt-text-primary">
                                  {agent.name}
                                </h4>
                                <span className="font-mono text-[11px] text-velt-accent">{agent.id}</span>
                              </div>
                              <p className="mt-0.5 text-xs text-velt-text-secondary">{agent.role}</p>
                            </div>
                            <Chip variant={lastEvent ? 'ok' : 'accent'} size="sm">
                              {lastEvent ? `${agentEvents.length} evento${agentEvents.length === 1 ? '' : 's'}` : 'Ativo'}
                            </Chip>
                          </div>

                          <ul className="mt-2 space-y-1 text-[11px] text-[#8ba1b8]">
                            {agent.responsibilities.map((item) => (
                              <li key={item}>• {item}</li>
                            ))}
                          </ul>

                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            {agent.topics.map((topic) => (
                              <span
                                key={topic}
                                className="rounded-md border border-[#1a2d3f] bg-[#090e15] px-2 py-0.5 font-mono text-[10px] text-[#8ba1b8]"
                              >
                                {topic}
                              </span>
                            ))}
                            {agent.storageKeys.map((key) => (
                              <span
                                key={key}
                                className="rounded-md border border-velt-accent/25 bg-velt-accent/10 px-2 py-0.5 font-mono text-[10px] text-velt-accent"
                              >
                                {key}
                              </span>
                            ))}
                          </div>

                          {lastEvent && (
                            <p className="mt-2 truncate border-t border-[#15212e] pt-2 font-mono text-[11px] text-velt-text-secondary">
                              Último evento: {lastEvent.summary}
                            </p>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}
          </div>

          {/* Drawer Footer */}
          <div className="flex items-center justify-between gap-3 border-t border-[#15212e] bg-[#0a1017] px-5 py-3.5 sm:px-6">
            <span className="truncate font-mono text-[11px] text-[#758ca3]">
              Salvo automaticamente em tempo real
            </span>
            <Button variant="primary" size="control-sm" shape="cut" onClick={() => onOpenChange(false)}>
              Concluído
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
