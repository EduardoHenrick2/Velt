// client/src/hooks/useScreenShare.ts
import { debugLog } from '@/lib/debugLog';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  audioCapability,
  createScreenShare,
  displayMediaOptions,
  IDLE_SHARE,
  isScreenShareSupported,
  shareNoticeAfterStart,
  type AudioCapability,
  type ShareNotice,
  type ScreenShareController,
  type ScreenShareState,
  type StartResult,
} from '../services/screenShare';

export interface UseScreenShareResult {
  /** getDisplayMedia disponível (desktop). Sem suporte, a interface esconde o botão. */
  supported: boolean;
  /** O que esperar de áudio nesta plataforma (services/screenShare.ts). */
  audio: AudioCapability;
  state: ScreenShareState<MediaStream>;
  /** Inicia; compartilhando, troca a fonte. Precisa vir de um clique. */
  start: () => Promise<StartResult>;
  stop: () => void;
  /** Esconde o último erro/aviso de fim. */
  dismiss: () => void;
  /** Aviso depois de tentar compartilhar (cancelou, sem áudio...). null = nada. */
  notice: ShareNotice | null;
  dismissNotice: () => void;
}

/**
 * Compartilhamento de tela da sala.
 *
 * Deve ficar no componente da sala: desmontar (sair, senha recusada) descarta
 * o controlador, que encerra a captura e invalida um seletor ainda aberto.
 */
export function useScreenShare(): UseScreenShareResult {
  const [supported] = useState(() =>
    typeof navigator !== 'undefined' && isScreenShareSupported(navigator.mediaDevices, navigator.userAgent),
  );
  const [audio] = useState<AudioCapability>(() =>
    typeof navigator !== 'undefined' ? audioCapability(navigator.userAgent) : 'none',
  );
  const [state, setState] = useState<ScreenShareState<MediaStream>>(IDLE_SHARE);
  const [notice, setNotice] = useState<ShareNotice | null>(null);
  const controllerRef = useRef<ScreenShareController<MediaStream> | null>(null);

  // Criado no efeito (não no render): no StrictMode o primeiro é descartado e
  // um novo nasce na remontagem simulada.
  useEffect(() => {
    const controller = createScreenShare<MediaStream>({
      capture: (withAudio) => navigator.mediaDevices.getDisplayMedia(displayMediaOptions(withAudio)),
      onChange: setState,
    });
    controllerRef.current = controller;
    return () => {
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, []);

  const start = useCallback(async (): Promise<StartResult> => {
    const controller = controllerRef.current;
    if (!controller || !supported) return 'failed';
    const result = await controller.start(audio !== 'none');
    const current = controller.getState();
    setNotice(shareNoticeAfterStart(result, audio, current.hasAudio));
    debugLog(
      `[Velt] Screen: ${result}${current.stream ? ` (${current.surface ?? 'unknown'}, ${current.hasAudio ? 'with' : 'no'} audio)` : ''}`,
    );
    return result;
  }, [audio, supported]);

  const stop = useCallback((): void => {
    controllerRef.current?.stop('user');
    setNotice(null);
  }, []);

  const dismissNotice = useCallback((): void => setNotice(null), []);

  const dismiss = useCallback((): void => {
    setState((prev) => (prev.error || prev.endedBy ? { ...prev, error: null, endedBy: null } : prev));
  }, []);

  return { supported, audio, state, start, stop, dismiss, notice, dismissNotice };
}
