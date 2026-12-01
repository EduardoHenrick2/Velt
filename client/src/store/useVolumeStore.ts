// client/src/store/useVolumeStore.ts
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import {
  DEFAULT_PREF,
  prefKey,
  sanitizePrefs,
  withReset,
  withToggledMute,
  withVolume,
  type PeerAudioPref,
  type PeerAudioPrefs,
} from '../services/peerVolume';

interface VolumeState {
  /** Só participantes com volume diferente do padrão. Chave: prefKey(apelido). */
  prefs: PeerAudioPrefs;
  setVolume: (nickname: string, volume: number) => void;
  toggleMuted: (nickname: string) => void;
  reset: (nickname: string) => void;
}

export const VOLUME_STORAGE_KEY = 'velt:peer-volume';

/**
 * Volume que EU ouço de cada participante remoto. Local a este dispositivo:
 * não vai para o servidor nem afeta o que os outros ouvem.
 *
 * Política: a preferência é por apelido e fica salva no localStorage. Vale em
 * reconexões (o userId muda, o apelido não) e quando a pessoa sai e volta.
 * Sem localStorage (modo privado, bloqueado), funciona só na sessão.
 */
export const useVolumeStore = create<VolumeState>()(
  persist(
    (set) => ({
      prefs: {},
      setVolume: (nickname, volume) => set((state) => ({ prefs: withVolume(state.prefs, nickname, volume) })),
      toggleMuted: (nickname) => set((state) => ({ prefs: withToggledMute(state.prefs, nickname) })),
      reset: (nickname) => set((state) => ({ prefs: withReset(state.prefs, nickname) })),
    }),
    {
      name: VOLUME_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ prefs: state.prefs }),
      // Dado salvo é entrada não confiável: valida antes de usar.
      merge: (persisted, current) => ({
        ...current,
        prefs: sanitizePrefs((persisted as { prefs?: unknown } | undefined)?.prefs),
      }),
    },
  ),
);

/** Preferência de um participante (padrão: 100%, não silenciado). Re-renderiza só quando ela muda. */
export function usePeerAudioPref(nickname: string): PeerAudioPref {
  const key = prefKey(nickname);
  return useVolumeStore((state) => state.prefs[key] ?? DEFAULT_PREF);
}
