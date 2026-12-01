// client/src/hooks/usePushToTalk.ts
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  isGateOpen,
  loadPttPreference,
  matchesPttKey,
  NO_SOURCES,
  press as pressSource,
  release as releaseSource,
  savePttPreference,
} from '../services/pushToTalk';
import type { HeldSources, MicMode, PttPreference, PttSource, StorageLike } from '../services/pushToTalk';

export interface UsePushToTalkProps {
  /** Usuário numa sala com mídia. Fora disso nada segura o PTT e os atalhos ficam desligados. */
  active: boolean;
  /**
   * Chamado de forma síncrona (no próprio evento de tecla/ponteiro) sempre que
   * o portão muda: true = pode transmitir. Ligue no useVeltMedia.setTransmitGate.
   */
  onGateChange: (open: boolean) => void;
}

export interface UsePushToTalkResult {
  mode: MicMode;
  setMode: (mode: MicMode) => void;
  /** `KeyboardEvent.code` da tecla do PTT (padrão KeyV). */
  code: string;
  setCode: (code: string) => void;
  /** Fontes segurando o PTT agora. */
  held: HeldSources;
  press: (source: PttSource) => void;
  release: (source: PttSource) => void;
  /** Solta tudo (perda de foco, saída da sala). */
  releaseAll: () => void;
}

function browserStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null; // acesso bloqueado (modo privado restrito, iframe sandbox)
  }
}

/** Mesmo critério do App para os atalhos M/C: não age enquanto o usuário digita. */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

/**
 * Push-to-Talk.
 *
 * - Modo e tecla ficam no localStorage (por aparelho).
 * - No modo PTT, o portão só abre enquanto alguma fonte segura: a tecla (na
 *   janela inteira), o ponteiro no botão de transmitir, ou Espaço/Enter com o
 *   foco nele. Soltar fecha na hora, no próprio evento.
 * - Tecla presa: perder o foco da janela, esconder a aba ou sair da página
 *   solta tudo (o keyup nunca chegaria).
 * - Fora da sala (`active` false) nada segura o PTT.
 *
 * O mute manual não passa por aqui: o useVeltMedia combina os dois e o mute vence.
 */
export function usePushToTalk({ active, onGateChange }: UsePushToTalkProps): UsePushToTalkResult {
  const [preference, setPreference] = useState<PttPreference>(() => loadPttPreference(browserStorage()));
  const [held, setHeld] = useState<HeldSources>(NO_SOURCES);

  const heldRef = useRef<HeldSources>(NO_SOURCES);
  const modeRef = useRef<MicMode>(preference.mode);
  const activeRef = useRef(active);
  activeRef.current = active;
  const onGateChangeRef = useRef(onGateChange);
  onGateChangeRef.current = onGateChange;

  const notifyGate = useCallback((): void => {
    onGateChangeRef.current(isGateOpen(modeRef.current, heldRef.current));
  }, []);

  const updateHeld = useCallback(
    (next: HeldSources): void => {
      if (next === heldRef.current) return;
      heldRef.current = next;
      setHeld(next);
      notifyGate(); // síncrono: abrir/fechar não espera o próximo render
    },
    [notifyGate],
  );

  const press = useCallback(
    (source: PttSource): void => {
      if (!activeRef.current || modeRef.current !== 'ptt') return;
      updateHeld(pressSource(heldRef.current, source));
    },
    [updateHeld],
  );

  const release = useCallback(
    (source: PttSource): void => updateHeld(releaseSource(heldRef.current, source)),
    [updateHeld],
  );

  const releaseAll = useCallback((): void => updateHeld(NO_SOURCES), [updateHeld]);

  const savePreference = useCallback((next: PttPreference): void => {
    setPreference(next);
    if (!savePttPreference(browserStorage(), next)) {
      console.warn('[Velt] PTT: could not save the preference (storage unavailable)');
    }
  }, []);

  const setMode = useCallback(
    (mode: MicMode): void => {
      modeRef.current = mode;
      heldRef.current = NO_SOURCES;
      setHeld(NO_SOURCES);
      notifyGate(); // PTT -> fecha na hora; normal -> abre (o mute manual ainda vale)
      savePreference({ ...preference, mode });
    },
    [notifyGate, savePreference, preference],
  );

  const setCode = useCallback(
    (code: string): void => {
      releaseAll(); // a tecla antiga pode estar segura; o keyup dela não seria mais reconhecido
      savePreference({ ...preference, code });
    },
    [releaseAll, savePreference, preference],
  );

  // Mantém o portão coerente com o modo desde a montagem (antes de entrar na
  // sala: no modo PTT a track já nasce fechada) e solta tudo ao sair da sala.
  useEffect(() => {
    modeRef.current = preference.mode;
    if (!active) {
      heldRef.current = NO_SOURCES;
      setHeld(NO_SOURCES);
    }
    notifyGate();
  }, [active, preference.mode, notifyGate]);

  // Tecla do PTT e proteções contra tecla presa.
  const { code } = preference;
  useEffect(() => {
    if (!active || preference.mode !== 'ptt') return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (!matchesPttKey(event, code)) return;
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      if (!event.repeat) press('key');
    };
    // Soltar sempre fecha, venha de onde vier o keyup.
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.code !== code) return;
      event.preventDefault();
      release('key');
    };
    const onBlur = (): void => releaseAll();
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') releaseAll();
    };
    // O botão usa pointer capture; isto é só uma segunda rede para o ponteiro.
    const onPointerEnd = (): void => release('pointer');

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pagehide', onBlur);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pagehide', onBlur);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      document.removeEventListener('visibilitychange', onVisibility);
      releaseAll();
    };
  }, [active, preference.mode, code, press, release, releaseAll]);

  return { mode: preference.mode, setMode, code, setCode, held, press, release, releaseAll };
}
