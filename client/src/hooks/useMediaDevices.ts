// client/src/hooks/useMediaDevices.ts
import { useEffect, useState } from 'react';

/**
 * Lista de dispositivos de mídia, atualizada em `devicechange`.
 *
 * `refreshKey` força uma nova leitura: antes da permissão o navegador esconde
 * os nomes, então quem acabou de obter um microfone muda a chave para ler de novo.
 */
export function useMediaDevices(enabled: boolean, refreshKey?: unknown): MediaDeviceInfo[] {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);

  useEffect(() => {
    if (!enabled || !navigator.mediaDevices?.enumerateDevices) return;
    let cancelled = false;
    const refresh = (): void => {
      navigator.mediaDevices
        .enumerateDevices()
        .then((list) => {
          if (!cancelled) setDevices(list);
        })
        .catch((error: unknown) => console.warn('[Velt] Devices: enumerateDevices failed', error));
    };
    refresh();
    navigator.mediaDevices.addEventListener('devicechange', refresh);
    return () => {
      cancelled = true;
      navigator.mediaDevices.removeEventListener('devicechange', refresh);
    };
  }, [enabled, refreshKey]);

  return devices;
}
