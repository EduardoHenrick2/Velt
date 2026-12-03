// client/src/swarm/profileEngine.ts
//
// AgentProfileEngine: persists extended user profile, adaptive media preferences,
// privacy controls, notification quiet hours, and integration toggles in localStorage.

import { useCallback, useRef, useState } from 'react';
import type { StorageLike } from '../services/lobbyPrefs';
import {
  readJsonStorage,
  safeBrowserStorage,
  type SwarmBus,
  useBusStorageSync,
  veltSwarmBus,
  writeJsonStorage,
} from './bus';

export const PROFILE_PREFS_KEY = 'velt.profile.v1';

export const AVATAR_ALLOWED_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export type AvatarMimeType = (typeof AVATAR_ALLOWED_MIME_TYPES)[number];

/** Maximum accepted avatar upload size (5 MiB). */
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const MAX_AVATAR_DATA_URI_LENGTH = 7_200_000;
const MAX_AVATAR_HTTP_URL_LENGTH = 2048;

const AVATAR_DATA_URI_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i;
const AVATAR_HTTP_URL_RE = /^https?:\/\/[^\s"'<>]+$/i;

export const PROFILE_TAG_PRESETS = [
  'Gamer',
  'Dev',
  'Músico',
  'Streamer',
  'Estudos',
] as const;

export type ProfileTagPreset = (typeof PROFILE_TAG_PRESETS)[number];
export type AdaptiveQualityPreset = 'auto' | '1080p' | '720p' | '480p';
export type QualityPriority = 'quality' | 'stability';
export type FriendRequestPolicy = 'everyone' | 'friends_of_friends' | 'nobody';
export type PresenceMode = 'online' | 'focused' | 'ghost_selective' | 'invisible';

export const PRESENCE_MODES: readonly PresenceMode[] = Object.freeze([
  'online',
  'focused',
  'ghost_selective',
  'invisible',
]);

export interface PresenceStatusMeta {
  mode: PresenceMode;
  label: string;
  badge: string;
  silenceNonCritical: boolean;
  description: string;
}

export interface ContentShieldPrefs {
  enabled: boolean;
  hideSpoilers: boolean;
  mutedKeywords: string[];
  blurUnknownTechnicalTerms: boolean;
}

export interface ContentShieldEvaluation {
  shielded: boolean;
  reason: string | null;
  matchedTerms: string[];
}

export interface ProfilePrivacyPrefs {
  allowFriendRequests: FriendRequestPolicy;
  blockStrangerDms: boolean;
  shareLiveMap: boolean;
}

export interface ProfileNotificationPrefs {
  mutedServerIds: string[];
  quietHoursEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  soundEnabled: boolean;
}

export interface ProfileIntegrationPrefs {
  spotify: boolean;
  github: boolean;
  twitch: boolean;
}

export interface UserProfilePrefs {
  avatarUrl: string | null;
  bio: string;
  customStatus: string;
  tags: string[];
  adaptiveQuality: AdaptiveQualityPreset;
  qualityPriority: QualityPriority;
  dataSaver: boolean;
  noiseSuppression: boolean;
  echoCancellation: boolean;
  privacy: ProfilePrivacyPrefs;
  notifications: ProfileNotificationPrefs;
  integrations: ProfileIntegrationPrefs;
  presenceMode: PresenceMode;
  ghostVisibleFriendIds: string[];
  contentShield: ContentShieldPrefs;
}

export type UserProfilePatch = Partial<
  Omit<UserProfilePrefs, 'privacy' | 'notifications' | 'integrations' | 'contentShield'>
> & {
  privacy?: Partial<ProfilePrivacyPrefs>;
  notifications?: Partial<ProfileNotificationPrefs>;
  integrations?: Partial<ProfileIntegrationPrefs>;
  contentShield?: Partial<ContentShieldPrefs>;
};

const MAX_BIO_LENGTH = 280;
const MAX_STATUS_LENGTH = 80;
const MAX_TAGS = 8;
const MAX_TAG_LENGTH = 24;
const MAX_GHOST_FRIENDS = 200;
const MAX_SHIELD_KEYWORDS = 50;
const MAX_SHIELD_KEYWORD_LENGTH = 48;
const HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const ADAPTIVE_QUALITIES: readonly AdaptiveQualityPreset[] = ['auto', '1080p', '720p', '480p'];
const QUALITY_PRIORITIES: readonly QualityPriority[] = ['quality', 'stability'];
const FRIEND_POLICIES: readonly FriendRequestPolicy[] = [
  'everyone',
  'friends_of_friends',
  'nobody',
];

export const DEFAULT_PROFILE_PREFS: Readonly<UserProfilePrefs> = Object.freeze({
  avatarUrl: null,
  bio: '',
  customStatus: '',
  tags: Object.freeze([]) as unknown as string[],
  adaptiveQuality: 'auto',
  qualityPriority: 'quality',
  dataSaver: false,
  noiseSuppression: true,
  echoCancellation: true,
  privacy: Object.freeze({
    allowFriendRequests: 'everyone',
    blockStrangerDms: false,
    shareLiveMap: true,
  }),
  notifications: Object.freeze({
    mutedServerIds: Object.freeze([]) as unknown as string[],
    quietHoursEnabled: false,
    quietStart: '23:00',
    quietEnd: '07:00',
    soundEnabled: true,
  }),
  integrations: Object.freeze({
    spotify: false,
    github: false,
    twitch: false,
  }),
  presenceMode: 'online',
  ghostVisibleFriendIds: Object.freeze([]) as unknown as string[],
  contentShield: Object.freeze({
    enabled: true,
    hideSpoilers: true,
    mutedKeywords: Object.freeze([]) as unknown as string[],
    blurUnknownTechnicalTerms: false,
  }),
});

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asString(value: unknown, fallback: string, maxLength: number): string {
  return typeof value === 'string' ? value.slice(0, maxLength) : fallback;
}

function asChoice<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function asStringList(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().slice(0, maxLength);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function asTimeString(value: unknown, fallback: string): string {
  return typeof value === 'string' && HH_MM_PATTERN.test(value) ? value : fallback;
}

/** Validates and normalizes an avatar URL or image DataURI; returns null when unsafe/invalid. */
export function sanitizeAvatarUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (AVATAR_DATA_URI_RE.test(trimmed) && trimmed.length <= MAX_AVATAR_DATA_URI_LENGTH) {
    return trimmed;
  }
  if (AVATAR_HTTP_URL_RE.test(trimmed) && trimmed.length <= MAX_AVATAR_HTTP_URL_LENGTH) {
    return trimmed;
  }
  return null;
}

export interface AvatarValidationResult {
  valid: boolean;
  error?: string;
}

/** Validates image MIME type (PNG/JPEG/WebP) and 5 MB limit before encoding. */
export function validateAvatarFile(
  file: Pick<File, 'type' | 'size'> | null | undefined,
): AvatarValidationResult {
  if (!file) {
    return { valid: false, error: 'Selecione uma imagem para enviar.' };
  }
  const mime = file.type.trim().toLowerCase();
  if (!(AVATAR_ALLOWED_MIME_TYPES as readonly string[]).includes(mime)) {
    return {
      valid: false,
      error: 'Formato inválido. Envie apenas imagens PNG, JPEG ou WebP.',
    };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { valid: false, error: 'O arquivo de imagem está vazio.' };
  }
  if (file.size > MAX_AVATAR_BYTES) {
    return {
      valid: false,
      error: 'A imagem excede o limite de 5 MB.',
    };
  }
  return { valid: true };
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/** Converts an image Blob/File to a Base64 DataURI using FileReader (with ArrayBuffer fallback). */
export async function readFileAsDataUri(file: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    const raw = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('Falha ao ler a imagem selecionada.'));
        }
      };
      reader.onerror = () => reject(new Error('Falha ao ler a imagem selecionada.'));
      reader.readAsDataURL(file);
    });
    return raw.replace(/^data:image\/jpg;base64,/i, 'data:image/jpeg;base64,');
  }

  const buffer = await file.arrayBuffer();
  const mime = file.type.trim().toLowerCase() || 'image/png';
  return `data:${mime};base64,${bytesToBase64(new Uint8Array(buffer))}`;
}

/** Validates and normalizes untrusted profile JSON into a fresh UserProfilePrefs object. */
export function sanitizeProfilePrefs(raw: unknown): UserProfilePrefs {
  const root = asRecord(raw);
  const privacy = asRecord(root.privacy);
  const notifications = asRecord(root.notifications);
  const integrations = asRecord(root.integrations);
  const contentShield = asRecord(root.contentShield);

  return {
    avatarUrl: sanitizeAvatarUrl(root.avatarUrl),
    bio: asString(root.bio, DEFAULT_PROFILE_PREFS.bio, MAX_BIO_LENGTH),
    customStatus: asString(root.customStatus, DEFAULT_PROFILE_PREFS.customStatus, MAX_STATUS_LENGTH),
    tags: asStringList(root.tags, MAX_TAGS, MAX_TAG_LENGTH),
    adaptiveQuality: asChoice(
      root.adaptiveQuality,
      ADAPTIVE_QUALITIES,
      DEFAULT_PROFILE_PREFS.adaptiveQuality,
    ),
    qualityPriority: asChoice(
      root.qualityPriority,
      QUALITY_PRIORITIES,
      DEFAULT_PROFILE_PREFS.qualityPriority,
    ),
    dataSaver: asBool(root.dataSaver, DEFAULT_PROFILE_PREFS.dataSaver),
    noiseSuppression: asBool(root.noiseSuppression, DEFAULT_PROFILE_PREFS.noiseSuppression),
    echoCancellation: asBool(root.echoCancellation, DEFAULT_PROFILE_PREFS.echoCancellation),
    privacy: {
      allowFriendRequests: asChoice(
        privacy.allowFriendRequests,
        FRIEND_POLICIES,
        DEFAULT_PROFILE_PREFS.privacy.allowFriendRequests,
      ),
      blockStrangerDms: asBool(
        privacy.blockStrangerDms,
        DEFAULT_PROFILE_PREFS.privacy.blockStrangerDms,
      ),
      shareLiveMap: asBool(privacy.shareLiveMap, DEFAULT_PROFILE_PREFS.privacy.shareLiveMap),
    },
    notifications: {
      mutedServerIds: asStringList(notifications.mutedServerIds, 100, 128),
      quietHoursEnabled: asBool(
        notifications.quietHoursEnabled,
        DEFAULT_PROFILE_PREFS.notifications.quietHoursEnabled,
      ),
      quietStart: asTimeString(
        notifications.quietStart,
        DEFAULT_PROFILE_PREFS.notifications.quietStart,
      ),
      quietEnd: asTimeString(
        notifications.quietEnd,
        DEFAULT_PROFILE_PREFS.notifications.quietEnd,
      ),
      soundEnabled: asBool(
        notifications.soundEnabled,
        DEFAULT_PROFILE_PREFS.notifications.soundEnabled,
      ),
    },
    integrations: {
      spotify: asBool(integrations.spotify, DEFAULT_PROFILE_PREFS.integrations.spotify),
      github: asBool(integrations.github, DEFAULT_PROFILE_PREFS.integrations.github),
      twitch: asBool(integrations.twitch, DEFAULT_PROFILE_PREFS.integrations.twitch),
    },
    presenceMode: asChoice(
      root.presenceMode,
      PRESENCE_MODES,
      DEFAULT_PROFILE_PREFS.presenceMode,
    ),
    ghostVisibleFriendIds: asStringList(root.ghostVisibleFriendIds, MAX_GHOST_FRIENDS, 128),
    contentShield: {
      enabled: asBool(contentShield.enabled, DEFAULT_PROFILE_PREFS.contentShield.enabled),
      hideSpoilers: asBool(
        contentShield.hideSpoilers,
        DEFAULT_PROFILE_PREFS.contentShield.hideSpoilers,
      ),
      mutedKeywords: asStringList(
        contentShield.mutedKeywords,
        MAX_SHIELD_KEYWORDS,
        MAX_SHIELD_KEYWORD_LENGTH,
      ),
      blurUnknownTechnicalTerms: asBool(
        contentShield.blurUnknownTechnicalTerms,
        DEFAULT_PROFILE_PREFS.contentShield.blurUnknownTechnicalTerms,
      ),
    },
  };
}

/** Loads persisted user profile preferences; falls back safely on missing/corrupt data. */
export function loadProfilePrefs(
  storage: StorageLike | null = safeBrowserStorage(),
): UserProfilePrefs {
  const parsed = readJsonStorage<unknown>(storage, PROFILE_PREFS_KEY);
  return sanitizeProfilePrefs(parsed);
}

/** Saves sanitized user profile preferences to localStorage without throwing. */
export function saveProfilePrefs(
  storage: StorageLike | null,
  prefs: UserProfilePrefs,
): void {
  writeJsonStorage(storage, PROFILE_PREFS_KEY, sanitizeProfilePrefs(prefs));
}

/** Merges a top-level or nested patch into existing profile preferences. */
export function mergeProfilePrefs(
  current: UserProfilePrefs,
  patch: UserProfilePatch,
): UserProfilePrefs {
  return sanitizeProfilePrefs({
    ...current,
    ...patch,
    privacy: patch.privacy ? { ...current.privacy, ...patch.privacy } : current.privacy,
    notifications: patch.notifications
      ? { ...current.notifications, ...patch.notifications }
      : current.notifications,
    integrations: patch.integrations
      ? { ...current.integrations, ...patch.integrations }
      : current.integrations,
    contentShield: patch.contentShield
      ? { ...current.contentShield, ...patch.contentShield }
      : current.contentShield,
  });
}

const PRESENCE_META_MAP: Record<PresenceMode, PresenceStatusMeta> = {
  online: {
    mode: 'online',
    label: 'Online',
    badge: 'Disponível',
    silenceNonCritical: false,
    description: 'Visível para todos os contatos e pronto para chamadas P2P.',
  },
  focused: {
    mode: 'focused',
    label: 'Focado',
    badge: 'Não Perturbe',
    silenceNonCritical: true,
    description: 'Silencia notificações não críticas mantendo sua presença visível.',
  },
  ghost_selective: {
    mode: 'ghost_selective',
    label: 'Fantasma Seletivo',
    badge: 'Lista VIP',
    silenceNonCritical: true,
    description: 'Aparece online apenas para os amigos escolhidos na lista VIP.',
  },
  invisible: {
    mode: 'invisible',
    label: 'Invisível',
    badge: 'Oculto',
    silenceNonCritical: true,
    description: 'Oculta seu status online e sua posição no Mapa Vivo para todos.',
  },
};

/** Returns display metadata and notification policy for a presence mode. */
export function getPresenceStatusMeta(mode: PresenceMode): PresenceStatusMeta {
  return PRESENCE_META_MAP[mode] ?? PRESENCE_META_MAP.online;
}

/** Evaluates whether `peerId` is allowed to see the user online under Ghost Mode rules. */
export function isVisibleToPeer(
  prefs: Pick<UserProfilePrefs, 'presenceMode' | 'ghostVisibleFriendIds'>,
  peerId: string,
): boolean {
  if (prefs.presenceMode === 'invisible') return false;
  if (prefs.presenceMode === 'ghost_selective') {
    const cleanId = peerId.trim();
    return cleanId.length > 0 && prefs.ghostVisibleFriendIds.includes(cleanId);
  }
  return true;
}

const SPOILER_PIPE_RE = /\|\|\s*\S[\s\S]*?\s*\|\|/;
const SPOILER_EXPLICIT_RE = /(?:^|\s)\[?spoiler\]?\s*:/i;
const SPOILER_TAG_RE = /\[spoiler\]/i;
const TECHNICAL_JARGON_RE =
  /\b(borrow checker|lifetime elision|rwlock|mutex|monad|functor|kubernetes|k8s|terraform|ebpf|ice candidate|sdp offer|stun\/turn|zero-copy|segfault|race condition|backpressure|idempotency|graphql|grpc|bytecode|wasm|simd|avx2|llvm|transpiler|hypervisor|coroutine|epoll|kqueue|io_uring|crdt|raft consensus)\b/gi;

/**
 * Evaluates a message against Content Shield rules (spoilers, muted keywords,
 * and optional technical-jargon blurring).
 */
export function evaluateContentShield(
  text: string,
  shield: ContentShieldPrefs,
): ContentShieldEvaluation {
  if (!shield.enabled || !text || !text.trim()) {
    return { shielded: false, reason: null, matchedTerms: [] };
  }

  const matchedTerms: string[] = [];
  const matchedSet = new Set<string>();
  const addTerm = (term: string): void => {
    const key = term.toLowerCase();
    if (matchedSet.has(key)) return;
    matchedSet.add(key);
    matchedTerms.push(term);
  };

  const lowerText = text.toLowerCase();
  const matchedKeywords: string[] = [];
  for (const rawKw of shield.mutedKeywords) {
    const clean = rawKw.trim();
    if (!clean) continue;
    if (lowerText.includes(clean.toLowerCase())) {
      matchedKeywords.push(clean);
      addTerm(clean);
    }
  }

  const hasSpoiler =
    shield.hideSpoilers &&
    (SPOILER_PIPE_RE.test(text) || SPOILER_EXPLICIT_RE.test(text) || SPOILER_TAG_RE.test(text));
  if (hasSpoiler) {
    addTerm('spoiler');
  }

  const matchedTechTerms: string[] = [];
  if (shield.blurUnknownTechnicalTerms) {
    TECHNICAL_JARGON_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TECHNICAL_JARGON_RE.exec(text)) !== null) {
      const term = m[0].trim();
      if (term) {
        matchedTechTerms.push(term);
        addTerm(term);
      }
    }
  }

  if (matchedTerms.length === 0) {
    return { shielded: false, reason: null, matchedTerms: [] };
  }

  let reason: string;
  if (matchedKeywords.length > 0 && hasSpoiler) {
    reason = `Palavra silenciada (${matchedKeywords.slice(0, 2).join(', ')}) e spoiler detectados`;
  } else if (matchedKeywords.length > 0) {
    reason = `Palavra silenciada: ${matchedKeywords.slice(0, 3).join(', ')}`;
  } else if (hasSpoiler) {
    reason = 'Spoiler ocultado pelo Escudo de Conteúdo';
  } else {
    reason = `Termo técnico ocultado (${matchedTechTerms.slice(0, 2).join(', ')})`;
  }

  return {
    shielded: true,
    reason,
    matchedTerms,
  };
}

function minutesSinceMidnight(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Returns true when quiet hours are enabled and `now` falls inside the configured window. */
export function isQuietHoursActive(
  notifications: Pick<ProfileNotificationPrefs, 'quietHoursEnabled' | 'quietStart' | 'quietEnd'>,
  now: Date = new Date(),
): boolean {
  if (!notifications.quietHoursEnabled) return false;
  if (!HH_MM_PATTERN.test(notifications.quietStart) || !HH_MM_PATTERN.test(notifications.quietEnd)) {
    return false;
  }
  const current = now.getHours() * 60 + now.getMinutes();
  const start = minutesSinceMidnight(notifications.quietStart);
  const end = minutesSinceMidnight(notifications.quietEnd);
  if (start === end) return true;
  if (start < end) return current >= start && current < end;
  // Wraps across midnight (e.g. 23:00 -> 07:00).
  return current >= start || current < end;
}

export interface ProfileEngineOptions {
  storage?: StorageLike | null;
  bus?: SwarmBus;
}

export interface ProfileEngineResult {
  profile: UserProfilePrefs;
  updateProfile: (patch: UserProfilePatch) => UserProfilePrefs;
  updateAvatar: (file: File) => Promise<string>;
  removeAvatar: () => UserProfilePrefs;
  toggleTag: (tag: string) => UserProfilePrefs;
  toggleServerMute: (serverId: string) => UserProfilePrefs;
  toggleIntegration: (integration: keyof ProfileIntegrationPrefs) => UserProfilePrefs;
  setPresenceMode: (mode: PresenceMode) => UserProfilePrefs;
  toggleGhostFriend: (friendId: string) => UserProfilePrefs;
  updateContentShield: (patch: Partial<ContentShieldPrefs>) => UserProfilePrefs;
  resetProfile: () => UserProfilePrefs;
  isInQuietHours: (now?: Date) => boolean;
}

/** React hook managing extended user profile preferences and emitting bus audit events. */
export function useProfileEngine(options?: ProfileEngineOptions): ProfileEngineResult {
  const bus = options?.bus ?? veltSwarmBus;
  const resolveStorage = useCallback(
    (): StorageLike | null =>
      options?.storage !== undefined ? options.storage : safeBrowserStorage(),
    [options?.storage],
  );

  const [profile, setProfile] = useState<UserProfilePrefs>(() =>
    loadProfilePrefs(resolveStorage()),
  );
  const profileRef = useRef<UserProfilePrefs>(profile);
  profileRef.current = profile;
  const selfPublishingRef = useRef(false);

  useBusStorageSync({
    bus,
    topic: 'profile.settings.saved',
    storageKey: PROFILE_PREFS_KEY,
    hasExplicitStorage: options?.storage !== undefined,
    resolveStorage,
    loadFromStorage: loadProfilePrefs,
    fromEvent: (event) =>
      event.payload && typeof event.payload === 'object' && 'profile' in event.payload
        ? sanitizeProfilePrefs((event.payload as { profile?: unknown }).profile)
        : null,
    stateRef: profileRef,
    selfPublishingRef,
    onSync: setProfile,
  });

  const commit = useCallback(
    (next: UserProfilePrefs, summary: string, changedKeys: string[]): UserProfilePrefs => {
      profileRef.current = next;
      saveProfilePrefs(resolveStorage(), next);
      setProfile(next);
      selfPublishingRef.current = true;
      try {
        bus.publish('profile.settings.saved', 'AgentProfileEngine', summary, {
          changedKeys,
          adaptiveQuality: next.adaptiveQuality,
          qualityPriority: next.qualityPriority,
          dataSaver: next.dataSaver,
          profile: next,
        });
      } finally {
        selfPublishingRef.current = false;
      }
      return next;
    },
    [bus, resolveStorage],
  );

  const updateProfile = useCallback(
    (patch: UserProfilePatch): UserProfilePrefs => {
      const next = mergeProfilePrefs(profileRef.current, patch);
      return commit(next, 'Preferências de perfil atualizadas', Object.keys(patch));
    },
    [commit],
  );

  const updateAvatar = useCallback(
    async (file: File): Promise<string> => {
      const validation = validateAvatarFile(file);
      if (!validation.valid) {
        throw new Error(validation.error ?? 'Imagem inválida.');
      }
      const dataUri = await readFileAsDataUri(file);
      const safeDataUri = sanitizeAvatarUrl(dataUri);
      if (!safeDataUri) {
        throw new Error('Não foi possível processar a imagem selecionada.');
      }
      const next = mergeProfilePrefs(profileRef.current, { avatarUrl: safeDataUri });
      commit(next, 'Foto de perfil atualizada', ['avatarUrl']);
      return safeDataUri;
    },
    [commit],
  );

  const removeAvatar = useCallback((): UserProfilePrefs => {
    if (profileRef.current.avatarUrl === null) {
      return profileRef.current;
    }
    const next = mergeProfilePrefs(profileRef.current, { avatarUrl: null });
    return commit(next, 'Foto de perfil removida', ['avatarUrl']);
  }, [commit]);

  const toggleTag = useCallback(
    (tag: string): UserProfilePrefs => {
      const current = profileRef.current;
      const cleaned = tag.trim().slice(0, MAX_TAG_LENGTH);
      if (!cleaned) return current;
      const exists = current.tags.includes(cleaned);
      const nextTags = exists
        ? current.tags.filter((t) => t !== cleaned)
        : [...current.tags, cleaned];
      const next = mergeProfilePrefs(current, { tags: nextTags });
      return commit(
        next,
        exists ? `Tag "${cleaned}" removida do perfil` : `Tag "${cleaned}" adicionada ao perfil`,
        ['tags'],
      );
    },
    [commit],
  );

  const toggleServerMute = useCallback(
    (serverId: string): UserProfilePrefs => {
      const current = profileRef.current;
      const id = serverId.trim();
      if (!id) return current;
      const muted = current.notifications.mutedServerIds.includes(id);
      const nextIds = muted
        ? current.notifications.mutedServerIds.filter((item) => item !== id)
        : [...current.notifications.mutedServerIds, id];
      const next = mergeProfilePrefs(current, {
        notifications: { mutedServerIds: nextIds },
      });
      return commit(
        next,
        muted ? 'Notificações do servidor reativadas' : 'Servidor silenciado nas notificações',
        ['notifications.mutedServerIds'],
      );
    },
    [commit],
  );

  const toggleIntegration = useCallback(
    (integration: keyof ProfileIntegrationPrefs): UserProfilePrefs => {
      const current = profileRef.current;
      const nextValue = !current.integrations[integration];
      const next = mergeProfilePrefs(current, {
        integrations: { [integration]: nextValue },
      });
      return commit(
        next,
        `Integração ${integration} ${nextValue ? 'ativada' : 'desativada'}`,
        [`integrations.${integration}`],
      );
    },
    [commit],
  );

  const setPresenceMode = useCallback(
    (mode: PresenceMode): UserProfilePrefs => {
      const next = mergeProfilePrefs(profileRef.current, { presenceMode: mode });
      const meta = getPresenceStatusMeta(next.presenceMode);
      return commit(next, `Presença alterada para ${meta.label}`, ['presenceMode']);
    },
    [commit],
  );

  const toggleGhostFriend = useCallback(
    (friendId: string): UserProfilePrefs => {
      const current = profileRef.current;
      const cleanId = friendId.trim();
      if (!cleanId) return current;
      const exists = current.ghostVisibleFriendIds.includes(cleanId);
      const nextIds = exists
        ? current.ghostVisibleFriendIds.filter((id) => id !== cleanId)
        : [...current.ghostVisibleFriendIds, cleanId];
      const next = mergeProfilePrefs(current, { ghostVisibleFriendIds: nextIds });
      return commit(
        next,
        exists ? 'Contato removido da lista VIP Fantasma' : 'Contato adicionado à lista VIP Fantasma',
        ['ghostVisibleFriendIds'],
      );
    },
    [commit],
  );

  const updateContentShield = useCallback(
    (patch: Partial<ContentShieldPrefs>): UserProfilePrefs => {
      const next = mergeProfilePrefs(profileRef.current, { contentShield: patch });
      return commit(next, 'Regras do Escudo de Conteúdo atualizadas', ['contentShield']);
    },
    [commit],
  );

  const resetProfile = useCallback((): UserProfilePrefs => {
    const fresh = sanitizeProfilePrefs(DEFAULT_PROFILE_PREFS);
    return commit(fresh, 'Perfil restaurado para os padrões', ['reset']);
  }, [commit]);

  const isInQuietHours = useCallback(
    (now?: Date): boolean => isQuietHoursActive(profile.notifications, now),
    [profile.notifications],
  );

  return {
    profile,
    updateProfile,
    updateAvatar,
    removeAvatar,
    toggleTag,
    toggleServerMute,
    toggleIntegration,
    setPresenceMode,
    toggleGhostFriend,
    updateContentShield,
    resetProfile,
    isInQuietHours,
  };
}
