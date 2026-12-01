// client/src/components/DeviceSelector.tsx
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { LoaderCircle, Mic, TriangleAlert, Video, Volume2 } from 'lucide-react';

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/Dialog';

export type DeviceKind = 'audioinput' | 'videoinput' | 'audiooutput';

export type CurrentDevices = Record<DeviceKind, string | null>;

export interface DeviceSelectorProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** deviceId em uso por tipo (null = padrão do sistema / desconhecido). */
  currentDevices: CurrentDevices;
  /** Aplica o dispositivo escolhido. Rejeitar a promise mostra o erro no modal. */
  onDeviceChange: (kind: DeviceKind, deviceId: string) => Promise<void>;
  /** Stream local, usado no preview da câmera selecionada. */
  previewStream: MediaStream | null;
  /** Configurações extras exibidas abaixo dos dispositivos (ex.: Push-to-Talk). */
  extraSettings?: ReactNode;
}

/** Saída de áudio exige HTMLMediaElement.setSinkId (Chrome, Edge, WebView2). */
export const SUPPORTS_AUDIO_OUTPUT =
  typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

const KIND_UI: Record<DeviceKind, { label: string; fallback: string; Icon: typeof Mic }> = {
  audioinput: { label: 'Microfone', fallback: 'Microfone', Icon: Mic },
  videoinput: { label: 'Câmera', fallback: 'Câmera', Icon: Video },
  audiooutput: { label: 'Saída de áudio', fallback: 'Alto-falante', Icon: Volume2 },
};

const selectClass =
  'w-full appearance-none rounded-md border border-velt-border bg-velt-bg-primary px-3 py-2 pr-8 text-sm ' +
  'text-velt-text-primary transition-colors duration-150 hover:border-velt-text-muted focus:border-velt-accent ' +
  'disabled:cursor-wait disabled:opacity-60';

function useMediaDevices(enabled: boolean): MediaDeviceInfo[] {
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
        .catch((error: unknown) => console.warn('[Velt] DeviceSelector: enumerateDevices failed', error));
    };
    refresh();
    navigator.mediaDevices.addEventListener('devicechange', refresh);
    return () => {
      cancelled = true;
      navigator.mediaDevices.removeEventListener('devicechange', refresh);
    };
  }, [enabled]);

  return devices;
}

function CameraPreview({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLVideoElement>(null);
  const hasVideo = (stream?.getVideoTracks().length ?? 0) > 0;
  const videoOn = stream?.getVideoTracks()[0]?.enabled ?? false;

  useEffect(() => {
    const el = ref.current;
    if (!el || !stream) return;
    el.srcObject = stream;
    void el.play().catch(() => undefined);
    return () => {
      el.srcObject = null;
    };
  }, [stream]);

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-velt-border bg-velt-bg-primary">
      {hasVideo && (
        <video ref={ref} autoPlay playsInline muted className="h-full w-full -scale-x-100 object-cover" aria-label="Preview da câmera" />
      )}
      {(!hasVideo || !videoOn) && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-velt-text-muted">
          {hasVideo ? 'Câmera desligada' : 'Sem câmera'}
        </div>
      )}
    </div>
  );
}

interface DeviceFieldProps {
  kind: DeviceKind;
  devices: MediaDeviceInfo[];
  value: string | null;
  pending: boolean;
  disabled: boolean;
  onChange: (deviceId: string) => void;
}

function DeviceField({ kind, devices, value, pending, disabled, onChange }: DeviceFieldProps) {
  const id = useId();
  const { label, fallback, Icon } = KIND_UI[kind];
  const options = devices.filter((d) => d.kind === kind && d.deviceId !== '');
  // Sem um deviceId conhecido, o navegador está no dispositivo "default".
  const selected = value && options.some((d) => d.deviceId === value) ? value : (options[0]?.deviceId ?? '');

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="flex items-center gap-2 text-sm text-velt-text-secondary">
        <Icon className="h-4 w-4" aria-hidden="true" />
        {label}
        {pending && <LoaderCircle className="h-3.5 w-3.5 animate-spin text-velt-accent" aria-label="Aplicando" />}
      </label>
      <div className="relative">
        <select
          id={id}
          className={selectClass}
          value={selected}
          disabled={disabled || options.length === 0}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.length === 0 && <option value="">Nenhum dispositivo encontrado</option>}
          {options.map((device, index) => (
            <option key={device.deviceId} value={device.deviceId}>
              {device.label || `${fallback} ${index + 1}`}
            </option>
          ))}
        </select>
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-velt-text-muted" aria-hidden="true">
          ▾
        </span>
      </div>
    </div>
  );
}

/**
 * Modal de seleção de microfone, câmera e saída de áudio.
 * A troca é aplicada na hora; o preview mostra a câmera em uso.
 */
export function DeviceSelector({
  open,
  onOpenChange,
  currentDevices,
  onDeviceChange,
  previewStream,
  extraSettings,
}: DeviceSelectorProps) {
  const devices = useMediaDevices(open);
  const [pendingKind, setPendingKind] = useState<DeviceKind | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const handleChange = useCallback(
    (kind: DeviceKind, deviceId: string): void => {
      setError(null);
      setPendingKind(kind);
      onDeviceChange(kind, deviceId)
        .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Não foi possível trocar o dispositivo.'))
        .finally(() => setPendingKind(null));
    },
    [onDeviceChange],
  );

  const kinds: DeviceKind[] = SUPPORTS_AUDIO_OUTPUT
    ? ['videoinput', 'audioinput', 'audiooutput']
    : ['videoinput', 'audioinput'];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Dispositivos</DialogTitle>
          <DialogDescription>A troca vale na hora, sem sair da sala.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <CameraPreview stream={previewStream} />

          {kinds.map((kind) => (
            <DeviceField
              key={kind}
              kind={kind}
              devices={devices}
              value={currentDevices[kind]}
              pending={pendingKind === kind}
              disabled={pendingKind !== null}
              onChange={(deviceId) => handleChange(kind, deviceId)}
            />
          ))}

          {!SUPPORTS_AUDIO_OUTPUT && (
            <p className="text-xs text-velt-text-muted">Este navegador não permite escolher a saída de áudio.</p>
          )}

          {error && (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-md border border-velt-error/30 bg-velt-error/10 px-3 py-2 text-sm text-velt-error"
            >
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {error}
            </p>
          )}

          {extraSettings}
        </div>
      </DialogContent>
    </Dialog>
  );
}
