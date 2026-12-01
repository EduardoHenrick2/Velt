// client/src/services/pushToTalk.ts
//
// Regras do Push-to-Talk (PTT), sem React e sem DOM: os testes (node --test)
// importam este arquivo direto. O hook usePushToTalk liga estas regras aos
// eventos da janela; o useVeltMedia aplica o resultado em `track.enabled`.

/** Microfone convencional (aberto enquanto não estiver mutado) ou Push-to-Talk. */
export type MicMode = 'normal' | 'ptt';

/**
 * O que está segurando o PTT. Cada fonte é solta pelo próprio evento; soltar
 * uma não fecha o microfone se outra ainda estiver segurando.
 * - `key`: tecla do PTT em qualquer lugar da janela.
 * - `pointer`: mouse/toque no botão de transmitir.
 * - `button-key`: Espaço/Enter com o foco no botão de transmitir.
 */
export type PttSource = 'key' | 'pointer' | 'button-key';

export type HeldSources = ReadonlySet<PttSource>;

export const NO_SOURCES: HeldSources = new Set<PttSource>();

export function press(held: HeldSources, source: PttSource): HeldSources {
  if (held.has(source)) return held;
  const next = new Set(held);
  next.add(source);
  return next;
}

export function release(held: HeldSources, source: PttSource): HeldSources {
  if (!held.has(source)) return held;
  const next = new Set(held);
  next.delete(source);
  return next;
}

/**
 * Portão de transmissão do PTT: no modo normal fica sempre aberto; no modo
 * PTT, só enquanto alguma fonte segura. O mute manual é aplicado por cima
 * (ver isTransmitting).
 */
export function isGateOpen(mode: MicMode, held: HeldSources): boolean {
  return mode === 'normal' || held.size > 0;
}

export interface TransmitInput {
  mode: MicMode;
  held: HeldSources;
  /** Mute manual (botão do microfone, M, Ctrl+Shift+M). Tem prioridade sobre o PTT. */
  manualMuted: boolean;
  /** Existe track de áudio viva (não desconectada). */
  micAvailable: boolean;
}

/** O áudio sai para os pares? É exatamente o valor aplicado em `track.enabled`. */
export function isTransmitting({ mode, held, manualMuted, micAvailable }: TransmitInput): boolean {
  return micAvailable && !manualMuted && isGateOpen(mode, held);
}

/** O que o controle de áudio precisa de uma MediaStreamTrack. */
export interface AudioTrackLike {
  enabled: boolean;
}

/**
 * Controle do áudio local: mute manual + portão do PTT, aplicados em
 * `track.enabled`. A track não é a fonte da verdade: com o PTT solto ela está
 * desligada, e decidir o mute lendo a track religaria o microfone.
 */
export interface AudioControl {
  /** Intenção manual (false = mutado). */
  readonly micOn: boolean;
  readonly gateOpen: boolean;
  /** micOn && gateOpen: o valor que as tracks devem ter. */
  readonly enabled: boolean;
  setMicOn: (on: boolean) => void;
  /** Inverte o mute manual e devolve o novo micOn. */
  toggleMic: () => boolean;
  /** Muda o portão. Devolve true se mudou. */
  setGate: (open: boolean) => boolean;
  /** Aplica `enabled` em cada track. */
  apply: (tracks: Iterable<AudioTrackLike>) => void;
}

export function createAudioControl(): AudioControl {
  let micOn = true;
  let gateOpen = true;
  return {
    get micOn() {
      return micOn;
    },
    get gateOpen() {
      return gateOpen;
    },
    get enabled() {
      return micOn && gateOpen;
    },
    setMicOn(on) {
      micOn = on;
    },
    toggleMic() {
      micOn = !micOn;
      return micOn;
    },
    setGate(open) {
      if (gateOpen === open) return false;
      gateOpen = open;
      return true;
    },
    apply(tracks) {
      const enabled = micOn && gateOpen;
      for (const track of tracks) track.enabled = enabled;
    },
  };
}

/** Estado exibido no botão de transmitir (modo PTT). */
export type PttVisualState = 'unavailable' | 'blocked' | 'transmitting' | 'idle';

export function pttVisualState(input: TransmitInput): PttVisualState {
  if (!input.micAvailable) return 'unavailable';
  if (input.manualMuted) return 'blocked';
  return isTransmitting(input) ? 'transmitting' : 'idle';
}

// ---------------------------------------------------------------------------
// Tecla do PTT
// ---------------------------------------------------------------------------

/** Tecla padrão: V. Espaço ficou de fora para não roubar a ativação de botões pelo teclado. */
export const DEFAULT_PTT_CODE = 'KeyV';

/**
 * Teclas que não podem ser o PTT: navegação/acessibilidade (Tab, Enter,
 * Escape, Espaço), os atalhos da janela (M e C) e teclas de sistema.
 */
const RESERVED_CODES = new Set([
  'Tab',
  'Enter',
  'NumpadEnter',
  'Escape',
  'Space',
  'KeyM',
  'KeyC',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'ContextMenu',
]);

/** `KeyboardEvent.code` aceito como tecla do PTT. */
export function isAllowedPttCode(code: string): boolean {
  return /^[A-Za-z0-9]+$/.test(code) && code !== 'Unidentified' && !RESERVED_CODES.has(code);
}

const CODE_LABELS: Record<string, string> = {
  Space: 'Espaço',
  Escape: 'Esc',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  IntlBackslash: '\\',
  CapsLock: 'Caps Lock',
  ShiftLeft: 'Shift esq.',
  ShiftRight: 'Shift dir.',
  ControlLeft: 'Ctrl esq.',
  ControlRight: 'Ctrl dir.',
  AltLeft: 'Alt esq.',
  AltRight: 'Alt dir.',
  ArrowUp: 'Seta ↑',
  ArrowDown: 'Seta ↓',
  ArrowLeft: 'Seta ←',
  ArrowRight: 'Seta →',
};

const CTRL_CODES = new Set(['ControlLeft', 'ControlRight']);
const ALT_CODES = new Set(['AltLeft', 'AltRight']);
const SHIFT_CODES = new Set(['ShiftLeft', 'ShiftRight']);

/** Rótulo curto para a UI: 'KeyV' -> 'V', 'Digit4' -> '4', 'Numpad0' -> 'Num 0'. */
export function pttKeyLabel(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return CODE_LABELS[code] ?? code;
}

/** Valor de `aria-keyshortcuts` (aproximado para teclas sem nome padrão). */
export function pttAriaKey(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (CTRL_CODES.has(code)) return 'Control';
  if (SHIFT_CODES.has(code)) return 'Shift';
  if (ALT_CODES.has(code)) return 'Alt';
  return code;
}

/** O mínimo de um KeyboardEvent que importa para o PTT (testável sem DOM). */
export interface PttKeyEventLike {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/**
 * O evento de teclado é da tecla do PTT? Combinações com Ctrl/Alt/Meta são
 * de outros atalhos (ex.: Ctrl+Shift+M), exceto quando a própria tecla do PTT
 * é esse modificador. Shift não impede: segurar Shift+V ainda transmite.
 * Usado no keydown. No keyup, basta o `code` (soltar sempre fecha).
 * O chamador ignora keydown vindo de campos de texto.
 */
export function matchesPttKey(event: PttKeyEventLike, pttCode: string): boolean {
  if (event.code !== pttCode) return false;
  if (event.metaKey) return false;
  if (event.ctrlKey && !CTRL_CODES.has(pttCode)) return false;
  if (event.altKey && !ALT_CODES.has(pttCode)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Preferência persistida (modo + tecla), por aparelho
// ---------------------------------------------------------------------------

export interface PttPreference {
  mode: MicMode;
  code: string;
}

export const DEFAULT_PTT_PREFERENCE: PttPreference = { mode: 'normal', code: DEFAULT_PTT_CODE };

export const PTT_STORAGE_KEY = 'velt.ptt.v1';

/** O pedaço do Storage que usamos (permite um falso nos testes). */
export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

/** Lê a preferência. Valor ausente ou inválido, ou storage bloqueado, volta ao padrão. */
export function loadPttPreference(storage: StorageLike | null | undefined): PttPreference {
  try {
    const raw = storage?.getItem(PTT_STORAGE_KEY);
    if (!raw) return DEFAULT_PTT_PREFERENCE;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_PTT_PREFERENCE;
    const record = parsed as Record<string, unknown>;
    const mode: MicMode = record['mode'] === 'ptt' ? 'ptt' : 'normal';
    const rawCode = record['code'];
    const code = typeof rawCode === 'string' && isAllowedPttCode(rawCode) ? rawCode : DEFAULT_PTT_CODE;
    return { mode, code };
  } catch {
    return DEFAULT_PTT_PREFERENCE;
  }
}

/** Grava a preferência. Falha (modo privado, cota) só retorna false: o PTT segue funcionando. */
export function savePttPreference(storage: StorageLike | null | undefined, preference: PttPreference): boolean {
  if (!storage) return false;
  try {
    storage.setItem(PTT_STORAGE_KEY, JSON.stringify(preference));
    return true;
  } catch {
    return false;
  }
}
