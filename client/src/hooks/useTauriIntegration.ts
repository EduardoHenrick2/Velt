// client/src/hooks/useTauriIntegration.ts
import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { UnlistenFn } from '@tauri-apps/api/event';

import { isTauri } from '../lib/utils';

/** Ids dos atalhos globais (contrato com src-tauri/src/main.rs). */
export type GlobalShortcutId = 'mute' | 'camera';

/** Rótulos exibidos na UI. Precisam bater com SHORTCUT_MODIFIERS + Code no Rust. */
export const GLOBAL_SHORTCUT_LABELS: Record<GlobalShortcutId, string> = {
  mute: 'Ctrl+Shift+M',
  camera: 'Ctrl+Shift+C',
};

/** Eventos emitidos pelo Rust ao pressionar um atalho global. */
const EVENTS = {
  toggleMute: 'toggle_mute',
  toggleCamera: 'toggle_camera',
} as const;

export const IS_DESKTOP: boolean = isTauri();

export interface UseTauriIntegrationProps {
  /** Usuário está numa sala. Os atalhos globais só são registrados nesse estado. */
  inCall: boolean;
  muted: boolean;
  cameraOff: boolean;
  onToggleMute: () => void;
  onToggleCamera: () => void;
}

export interface UseTauriIntegrationResult {
  isDesktop: boolean;
  /** Atalhos globais ativos (registrados com sucesso). Vazio fora do Tauri ou fora da chamada. */
  activeShortcuts: GlobalShortcutId[];
  /** Esconde a janela na bandeja. null fora do Tauri. */
  hideToTray: (() => void) | null;
}

interface CallStateResult {
  failedShortcuts: string[];
}

const ALL_SHORTCUTS: GlobalShortcutId[] = ['mute', 'camera'];

function isCallStateResult(value: unknown): value is CallStateResult {
  if (typeof value !== 'object' || value === null) return false;
  const failed: unknown = (value as Record<string, unknown>)['failedShortcuts'];
  return Array.isArray(failed) && failed.every((item) => typeof item === 'string');
}

/**
 * Ponte com o processo nativo do Tauri.
 *
 * - Ouve `toggle_mute` / `toggle_camera`, emitidos pelos atalhos globais.
 * - Informa o Rust do estado da chamada: ele registra os atalhos só durante a
 *   chamada e atualiza o tooltip da bandeja.
 *
 * No navegador, não faz nada.
 */
export function useTauriIntegration({
  inCall,
  muted,
  cameraOff,
  onToggleMute,
  onToggleCamera,
}: UseTauriIntegrationProps): UseTauriIntegrationResult {
  const [activeShortcuts, setActiveShortcuts] = useState<GlobalShortcutId[]>([]);

  const callbacksRef = useRef({ onToggleMute, onToggleCamera });
  useEffect(() => {
    callbacksRef.current = { onToggleMute, onToggleCamera };
  });

  // Eventos do Rust. listen() é assíncrono: se o efeito for desfeito antes de
  // resolver, cancela o listener assim que ele chegar.
  useEffect(() => {
    if (!IS_DESKTOP) return;
    let disposed = false;
    const unlisteners: UnlistenFn[] = [];

    const track = (pending: Promise<UnlistenFn>, name: string): void => {
      pending
        .then((unlisten) => {
          if (disposed) unlisten();
          else unlisteners.push(unlisten);
        })
        .catch((error: unknown) => console.error(`[Velt] Tauri: listen(${name}) failed`, error));
    };

    track(listen(EVENTS.toggleMute, () => callbacksRef.current.onToggleMute()), EVENTS.toggleMute);
    track(listen(EVENTS.toggleCamera, () => callbacksRef.current.onToggleCamera()), EVENTS.toggleCamera);

    return () => {
      disposed = true;
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, []);

  // Estado da chamada -> Rust (registro dos atalhos + tooltip da bandeja).
  useEffect(() => {
    if (!IS_DESKTOP) return;
    let cancelled = false;
    invoke<unknown>('update_call_state', { inCall, muted, cameraOff })
      .then((result) => {
        if (cancelled) return;
        const failed = isCallStateResult(result) ? result.failedShortcuts : [];
        if (failed.length > 0) console.warn('[Velt] Tauri: global shortcuts unavailable', failed);
        setActiveShortcuts(inCall ? ALL_SHORTCUTS.filter((id) => !failed.includes(id)) : []);
      })
      .catch((error: unknown) => {
        console.error('[Velt] Tauri: update_call_state failed', error);
        if (!cancelled) setActiveShortcuts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [inCall, muted, cameraOff]);

  const hideToTrayImpl = useCallback((): void => {
    invoke('hide_to_tray').catch((error: unknown) => console.error('[Velt] Tauri: hide_to_tray failed', error));
  }, []);

  return {
    isDesktop: IS_DESKTOP,
    activeShortcuts,
    hideToTray: IS_DESKTOP ? hideToTrayImpl : null,
  };
}
