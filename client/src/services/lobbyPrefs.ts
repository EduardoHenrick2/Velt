// client/src/services/lobbyPrefs.ts
// Escolhas do lobby pré-chamada que sobrevivem a recarregar o app: microfone e
// câmera ligados ou não, dispositivos preferidos, apelido e última sala.
// A senha da sala nunca é salva (fica só em memória, ver App.tsx).

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LobbyPrefs {
  /** Entrar com o microfone ligado. */
  micOn: boolean;
  /** Entrar com a câmera ligada. Padrão false: a câmera não liga sem o usuário pedir. */
  camOn: boolean;
  /** deviceId preferido de cada tipo (null = padrão do sistema). */
  audioInputId: string | null;
  videoInputId: string | null;
  audioOutputId: string | null;
  nickname: string;
  room: string;
}

export const LOBBY_PREFS_KEY = 'velt.lobby.v1';

/** protocol.md, Connection Handshake: sala e apelido têm no máximo 64 caracteres. */
const MAX_FIELD_LENGTH = 64;
/** deviceId do Chromium tem 64 hex; folga para outros navegadores. */
const MAX_DEVICE_ID_LENGTH = 256;

export const DEFAULT_LOBBY_PREFS: Readonly<LobbyPrefs> = Object.freeze({
  micOn: true,
  camOn: false,
  audioInputId: null,
  videoInputId: null,
  audioOutputId: null,
  nickname: '',
  room: 'sala-teste',
});

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function deviceId(value: unknown): string | null {
  return typeof value === 'string' && value !== '' && value.length <= MAX_DEVICE_ID_LENGTH ? value : null;
}

function field(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value.slice(0, MAX_FIELD_LENGTH) : fallback;
}

/** Lê as preferências; qualquer campo ausente ou inválido volta ao padrão. Nunca lança. */
export function loadLobbyPrefs(storage: StorageLike | null): LobbyPrefs {
  let raw: unknown = null;
  try {
    const text = storage?.getItem(LOBBY_PREFS_KEY);
    raw = text ? JSON.parse(text) : null;
  } catch {
    raw = null;
  }
  const saved = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    micOn: bool(saved.micOn, DEFAULT_LOBBY_PREFS.micOn),
    camOn: bool(saved.camOn, DEFAULT_LOBBY_PREFS.camOn),
    audioInputId: deviceId(saved.audioInputId),
    videoInputId: deviceId(saved.videoInputId),
    audioOutputId: deviceId(saved.audioOutputId),
    nickname: field(saved.nickname, DEFAULT_LOBBY_PREFS.nickname),
    room: field(saved.room, DEFAULT_LOBBY_PREFS.room),
  };
}

/** Salva só os campos conhecidos (nunca a senha). Falha de storage é ignorada. */
export function saveLobbyPrefs(storage: StorageLike | null, prefs: LobbyPrefs): void {
  const clean: LobbyPrefs = {
    micOn: prefs.micOn,
    camOn: prefs.camOn,
    audioInputId: prefs.audioInputId,
    videoInputId: prefs.videoInputId,
    audioOutputId: prefs.audioOutputId,
    nickname: prefs.nickname,
    room: prefs.room,
  };
  try {
    storage?.setItem(LOBBY_PREFS_KEY, JSON.stringify(clean));
  } catch {
    // Modo privado / cota cheia: as escolhas valem só nesta sessão.
  }
}

/** localStorage, ou null quando o navegador bloqueia o acesso. */
export function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
