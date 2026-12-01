// client/src/services/peerVolume.ts
// Volume por participante remoto: regras puras (sem DOM), testadas em tests/.

/** Volume linear: 0 = mudo, 1 = 100% (original), 2 = 200%. */
export const MIN_VOLUME = 0;
export const MAX_VOLUME = 2;
export const DEFAULT_VOLUME = 1;
/** Passos de 5% (20 por unidade). */
const STEPS_PER_UNIT = 20;
export const VOLUME_STEP = 1 / STEPS_PER_UNIT;

export interface PeerAudioPref {
  volume: number;
  /** Silenciado individualmente. Mantém `volume` para restaurar depois. */
  muted: boolean;
}

/** Preferências por participante, indexadas por prefKey(apelido). */
export type PeerAudioPrefs = Record<string, PeerAudioPref>;

export const DEFAULT_PREF: PeerAudioPref = Object.freeze({ volume: DEFAULT_VOLUME, muted: false });

/** Limita a 0..2 em passos de 5%. Valor inválido vira o padrão (100%). */
export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_VOLUME;
  const clamped = Math.min(MAX_VOLUME, Math.max(MIN_VOLUME, value));
  return Math.round(clamped * STEPS_PER_UNIT) / STEPS_PER_UNIT;
}

/**
 * Identidade estável de um participante para guardar a preferência.
 *
 * O userId muda a cada (re)conexão (useSignaling), então ele não serve: o
 * apelido é a única identidade que sobrevive a reconexões e a sair/voltar.
 * Ignora espaços nas pontas e maiúsculas; acentos continuam distintos.
 */
export function prefKey(nickname: string): string {
  return nickname.normalize('NFC').trim().toLowerCase();
}

export function isDefaultPref(pref: PeerAudioPref): boolean {
  return pref.volume === DEFAULT_VOLUME && !pref.muted;
}

export function formatPercent(volume: number): string {
  return `${Math.round(volume * 100)}%`;
}

/** Como tocar o áudio de um participante. */
export interface PlaybackPlan {
  /** HTMLMediaElement.volume (0..1). */
  elementVolume: number;
  /** HTMLMediaElement.muted. */
  elementMuted: boolean;
  /**
   * Ganho via Web Audio, só acima de 100% (o elemento não passa de 1.0).
   * null = sem processamento: o áudio sai direto do elemento, como antes.
   */
  boostGain: number | null;
}

export function playbackPlan(pref: PeerAudioPref): PlaybackPlan {
  const effective = pref.muted ? 0 : clampVolume(pref.volume);
  if (effective === 0) return { elementVolume: 0, elementMuted: true, boostGain: null };
  if (effective <= 1) return { elementVolume: effective, elementMuted: false, boostGain: null };
  // Acima de 100%: o elemento fica mudo (continua consumindo a track) e o ganho toca o áudio.
  return { elementVolume: 1, elementMuted: true, boostGain: effective };
}

/** Grava `pref` em `key`; preferências iguais ao padrão são removidas (armazenamento enxuto). */
function withPref(prefs: PeerAudioPrefs, key: string, pref: PeerAudioPref): PeerAudioPrefs {
  const next = { ...prefs };
  if (isDefaultPref(pref)) delete next[key];
  else next[key] = pref;
  return next;
}

/** Ajusta o volume. Subir acima de zero reativa quem estava silenciado. */
export function withVolume(prefs: PeerAudioPrefs, nickname: string, volume: number): PeerAudioPrefs {
  const key = prefKey(nickname);
  const current = prefs[key] ?? DEFAULT_PREF;
  const clamped = clampVolume(volume);
  return withPref(prefs, key, { volume: clamped, muted: clamped > 0 ? false : current.muted });
}

/** Silencia/reativa mantendo o volume. Reativar com volume 0 volta para 100%. */
export function withToggledMute(prefs: PeerAudioPrefs, nickname: string): PeerAudioPrefs {
  const key = prefKey(nickname);
  const current = prefs[key] ?? DEFAULT_PREF;
  const muted = !current.muted;
  const volume = !muted && current.volume === 0 ? DEFAULT_VOLUME : current.volume;
  return withPref(prefs, key, { volume, muted });
}

/** Restaura o padrão (100%, não silenciado). */
export function withReset(prefs: PeerAudioPrefs, nickname: string): PeerAudioPrefs {
  return withPref(prefs, prefKey(nickname), DEFAULT_PREF);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Valida o que veio do armazenamento local: entradas inválidas são descartadas. */
export function sanitizePrefs(raw: unknown): PeerAudioPrefs {
  if (!isRecord(raw)) return {};
  let prefs: PeerAudioPrefs = {};
  for (const [name, value] of Object.entries(raw)) {
    const key = prefKey(name);
    if (!key || !isRecord(value)) continue;
    const { volume, muted } = value;
    if (typeof volume !== 'number' || !Number.isFinite(volume) || typeof muted !== 'boolean') continue;
    prefs = withPref(prefs, key, { volume: clampVolume(volume), muted });
  }
  return prefs;
}
