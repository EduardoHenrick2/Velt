// client/src/components/ControlsBar.tsx
import { AnimatePresence, motion } from 'framer-motion';
import { Mic, MicOff, Minimize2, MonitorUp, PhoneOff, Settings, Video, VideoOff } from 'lucide-react';

import { cn } from '../lib/utils';
import type { SignalingStatus } from '../hooks/useSignaling';
import { Button } from './ui/Button';
import { Tooltip, TooltipProvider } from './ui/Tooltip';

export interface ControlsBarProps {
  isMuted: boolean;
  isCameraOff: boolean;
  /** Sem microfone / câmera no dispositivo: o botão fica desabilitado. */
  micDisabled?: boolean;
  cameraDisabled?: boolean;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onLeave: () => void;
  onOpenDevices: () => void;
  connectionStatus: SignalingStatus;
  /** Reservado para compartilhamento de tela. Sem `onToggleScreenShare` o botão não aparece. */
  isScreenSharing?: boolean;
  onToggleScreenShare?: () => void;
  /** Atalhos globais ativos (desktop), mostrados ao lado de M/C. Ex.: { mute: 'Ctrl+Shift+M' }. */
  globalShortcuts?: { mute?: string; camera?: string };
  /** Esconde a janela na bandeja (desktop). Sem ele o botão não aparece. */
  onHideToTray?: () => void;
}

const STATUS_UI: Record<SignalingStatus, { label: string; dot: string; text: string }> = {
  connecting: { label: 'Conectando...', dot: 'velt-status-connecting', text: 'text-velt-accent' },
  reconnecting: { label: 'Reconectando...', dot: 'velt-status-connecting', text: 'text-velt-accent' },
  connected: { label: 'Conectado', dot: 'velt-status-connected', text: 'text-velt-text-secondary' },
  closed: { label: 'Desconectado', dot: 'velt-status-disconnected', text: 'text-velt-error' },
  rejected: { label: 'Recusado', dot: 'velt-status-disconnected', text: 'text-velt-error' },
};

/** 'Ctrl+Shift+M' -> 'Control+Shift+M' (formato de aria-keyshortcuts). */
function ariaShortcut(label: string): string {
  return label.replace(/\bCtrl\b/g, 'Control');
}

function keyshortcuts(windowKey: string, global: string | undefined): string {
  return global ? `${windowKey} ${ariaShortcut(global)}` : windowKey;
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="ml-1.5 rounded-sm border border-velt-border bg-velt-bg-primary px-1 font-mono text-[10px] text-velt-text-secondary">
      {children}
    </kbd>
  );
}

function ShortcutHint({ label, windowKey, global }: { label: string; windowKey: string; global?: string }) {
  return (
    <>
      {label}
      <Kbd>{windowKey}</Kbd>
      {global && <Kbd>{global}</Kbd>}
    </>
  );
}

/**
 * Barra de controles fixa no rodapé: microfone, câmera, dispositivos e sair.
 * Os atalhos (M/C na janela, Ctrl+Shift+M/C globais no desktop) são
 * registrados por quem usa a barra; aqui só são exibidos.
 */
export function ControlsBar({
  isMuted,
  isCameraOff,
  micDisabled = false,
  cameraDisabled = false,
  onToggleMute,
  onToggleCamera,
  onLeave,
  onOpenDevices,
  connectionStatus,
  isScreenSharing = false,
  onToggleScreenShare,
  globalShortcuts = {},
  onHideToTray,
}: ControlsBarProps) {
  const status = STATUS_UI[connectionStatus];
  const micLabel = micDisabled ? 'Microfone indisponível' : isMuted ? 'Ativar microfone' : 'Mutar microfone';
  const camLabel = cameraDisabled ? 'Câmera indisponível' : isCameraOff ? 'Ligar câmera' : 'Desligar câmera';

  return (
    <TooltipProvider delayDuration={300}>
      <div
        role="toolbar"
        aria-label="Controles da chamada"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-velt-border bg-velt-bg-secondary/90 backdrop-blur"
      >
        <div className="mx-auto grid h-16 max-w-5xl grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 sm:h-20 sm:px-4">
          <span className={cn('flex min-w-0 items-center gap-2 text-sm', status.text)} role="status">
            <span className={cn(status.dot, 'shrink-0')} aria-hidden="true" />
            <span className="hidden truncate md:inline">{status.label}</span>
          </span>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="relative">
              <AnimatePresence>
                {isMuted && (
                  <motion.span
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.15 }}
                    className="velt-badge-error pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 font-mono text-[10px]"
                    aria-hidden="true"
                  >
                    MUTADO
                  </motion.span>
                )}
              </AnimatePresence>
              <Tooltip content={<ShortcutHint label={micLabel} windowKey="M" global={globalShortcuts.mute} />}>
                <Button
                  size="icon"
                  variant={isMuted ? 'off' : 'secondary'}
                  aria-label={`${micLabel} (M)`}
                  aria-pressed={isMuted}
                  aria-keyshortcuts={keyshortcuts('M', globalShortcuts.mute)}
                  disabled={micDisabled}
                  onClick={onToggleMute}
                  className={cn(!isMuted && 'text-velt-accent')}
                >
                  {isMuted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
                </Button>
              </Tooltip>
            </div>

            <Tooltip content={<ShortcutHint label={camLabel} windowKey="C" global={globalShortcuts.camera} />}>
              <Button
                size="icon"
                variant={isCameraOff ? 'off' : 'secondary'}
                aria-label={`${camLabel} (C)`}
                aria-pressed={isCameraOff}
                aria-keyshortcuts={keyshortcuts('C', globalShortcuts.camera)}
                disabled={cameraDisabled}
                onClick={onToggleCamera}
                className={cn(!isCameraOff && 'text-velt-accent')}
              >
                {isCameraOff ? <VideoOff aria-hidden="true" /> : <Video aria-hidden="true" />}
              </Button>
            </Tooltip>

            {onToggleScreenShare && (
              <Tooltip content={isScreenSharing ? 'Parar compartilhamento' : 'Compartilhar tela'}>
                <Button
                  size="icon"
                  variant={isScreenSharing ? 'primary' : 'secondary'}
                  aria-label={isScreenSharing ? 'Parar compartilhamento' : 'Compartilhar tela'}
                  aria-pressed={isScreenSharing}
                  onClick={onToggleScreenShare}
                >
                  <MonitorUp aria-hidden="true" />
                </Button>
              </Tooltip>
            )}

            <Tooltip content="Dispositivos">
              <Button size="icon" variant="ghost" aria-label="Escolher dispositivos" aria-haspopup="dialog" onClick={onOpenDevices}>
                <Settings aria-hidden="true" />
              </Button>
            </Tooltip>

            {onHideToTray && (
              <Tooltip content="Minimizar para a bandeja">
                <Button size="icon" variant="ghost" aria-label="Minimizar para a bandeja" onClick={onHideToTray}>
                  <Minimize2 aria-hidden="true" />
                </Button>
              </Tooltip>
            )}

            <Tooltip content="Sair da sala">
              <Button variant="danger" aria-label="Sair da sala" onClick={onLeave} className="h-10 px-3 sm:h-12 sm:px-5 [&_svg]:h-5 [&_svg]:w-5">
                <PhoneOff aria-hidden="true" />
                <span className="hidden sm:inline">Sair</span>
              </Button>
            </Tooltip>
          </div>

          <span aria-hidden="true" />
        </div>
      </div>
    </TooltipProvider>
  );
}
