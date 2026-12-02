// client/src/services/a11yPrefs.ts
//
// Preferências de acessibilidade e interface da v4 (Tela 8 · Acessibilidade),
// persistidas em localStorage e aplicadas via atributos no <html>.
export interface A11yPrefs {
  /** Escala da fonte raiz em porcentagem (100 a 150). */
  textScale: 100 | 115 | 125 | 140 | 150;
  /** Bordas e textos com contraste reforçado. */
  highContrast: boolean;
  /** Desativa animações e movimentos contínuos. */
  reducedMotion: boolean;
  /** Troca Atkinson Hyperlegible pela fonte padrão do sistema. */
  systemFont: boolean;
  /** Aumenta altura mínima dos controles para 48 px (padrão: 44 px). */
  largeTargets: boolean;
  /** HUD mínimo na sala de chamada (só AO VIVO e conexão). */
  focusMode: boolean;
}

export const A11Y_TEXT_SCALES = [100, 115, 125, 140, 150] as const;

export const DEFAULT_A11Y_PREFS: A11yPrefs = {
  textScale: 100,
  highContrast: false,
  reducedMotion: false,
  systemFont: false,
  largeTargets: false,
  focusMode: false,
};

const STORAGE_KEY = 'velt:a11y-prefs:v1';

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function isValidScale(v: unknown): v is A11yPrefs['textScale'] {
  return typeof v === 'number' && (A11Y_TEXT_SCALES as readonly number[]).includes(v);
}

export function loadA11yPrefs(storage: StorageLike | null): A11yPrefs {
  if (!storage) return { ...DEFAULT_A11Y_PREFS };
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_A11Y_PREFS };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      textScale: isValidScale(parsed.textScale) ? parsed.textScale : DEFAULT_A11Y_PREFS.textScale,
      highContrast: typeof parsed.highContrast === 'boolean' ? parsed.highContrast : DEFAULT_A11Y_PREFS.highContrast,
      reducedMotion: typeof parsed.reducedMotion === 'boolean' ? parsed.reducedMotion : DEFAULT_A11Y_PREFS.reducedMotion,
      systemFont: typeof parsed.systemFont === 'boolean' ? parsed.systemFont : DEFAULT_A11Y_PREFS.systemFont,
      largeTargets: typeof parsed.largeTargets === 'boolean' ? parsed.largeTargets : DEFAULT_A11Y_PREFS.largeTargets,
      focusMode: typeof parsed.focusMode === 'boolean' ? parsed.focusMode : DEFAULT_A11Y_PREFS.focusMode,
    };
  } catch {
    return { ...DEFAULT_A11Y_PREFS };
  }
}

export function saveA11yPrefs(storage: StorageLike | null, prefs: A11yPrefs): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Armazenamento indisponível (ex.: aba privada restrita): ignora sem quebrar.
  }
}

export function applyA11yPrefs(prefs: A11yPrefs): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.fontSize = prefs.textScale === 100 ? '' : `${prefs.textScale}%`;
  root.dataset.highContrast = prefs.highContrast ? 'true' : 'false';
  root.dataset.reducedMotion = prefs.reducedMotion ? 'true' : 'false';
  root.dataset.systemFont = prefs.systemFont ? 'true' : 'false';
  root.dataset.largeTargets = prefs.largeTargets ? 'true' : 'false';
}

export function getBrowserA11yStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}
