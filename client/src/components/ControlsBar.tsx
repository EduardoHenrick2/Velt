// client/src/components/ControlsBar.tsx
import { AnimatePresence, motion } from 'framer-motion';
import { Mic, MicOff, MonitorUp, PhoneOff, Settings, Video, VideoOff } from 'lucide-react';

import { cn } from '../lib/utils';
import type { SignalingStatus } from '../hooks/useSignaling';
import { Button } from './ui/Button';
import { Tooltip, TooltipProvider } from './ui/Tooltip';

export interface ControlsBarProps {
  isMuted: boolean;
  isCameraOff: boolean;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onLeave: () => void;
  onOpenDevices: () => void;
  connectionStatus: SignalingStatus;
  /** Reservado para compartilhamento de tela. Sem `onToggleScreenShare` o botão não aparece. */
  isScreenSharing?: boolean;
  onToggleScreenShare?: () => void;
}

const STATUS_UI: Record<SignalingStatus, { label: string; dot: string; text: string }> = {
  connecting: { label: 'Conectando...', dot: 'velt-status-connecting', text: 'text-velt-accent' },
  reconnecting: { label: 'Reconectando...', dot: 'velt-status-connecting', text: 'text-velt-accent' },
  connected: { label: 'Conectado', dot: 'velt-status-connected', text: 'text-velt-text-secondary' },
  closed: { label: 'Desconectado', dot: 'velt-status-disconnected', text: 'text-velt-error' },
  rejected: { label: 'Recusado', dot: 'velt-status-disconnected', text: 'text-velt-error' },
};

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="ml-1.5 rounded-sm border border-velt-border bg-velt-bg-primary px-1 font-mono text-[10px] text-velt-text-secondary">
      {children}
    </kbd>
  );
}

/**
 * Barra de controles fixa no rodapé: microfone, câmera, dispositivos e sair.
 * Os atalhos M e C são registrados por quem usa a barra (App).
 */
export function ControlsBar({
  isMuted,
  isCameraOff,
  onToggleMute,
  onToggleCamera,
  onLeave,
  onOpenDevices,
  connectionStatus,
  isScreenSharing = false,
  onToggleScreenShare,
}: ControlsBarProps) {
  const status = STATUS_UI[connectionStatus];
  const micLabel = isMuted ? 'Ativar microfone' : 'Mutar microfone';
  const camLabel = isCameraOff ? 'Ligar câmera' : 'Desligar câmera';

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
              <Tooltip content={<>{micLabel}<Kbd>M</Kbd></>}>
                <Button
                  size="icon"
                  variant={isMuted ? 'off' : 'secondary'}
                  aria-label={`${micLabel} (M)`}
                  aria-pressed={isMuted}
                  aria-keyshortcuts="M"
                  onClick={onToggleMute}
                  className={cn(!isMuted && 'text-velt-accent')}
                >
                  {isMuted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
                </Button>
              </Tooltip>
            </div>

            <Tooltip content={<>{camLabel}<Kbd>C</Kbd></>}>
              <Button
                size="icon"
                variant={isCameraOff ? 'off' : 'secondary'}
                aria-label={`${camLabel} (C)`}
                aria-pressed={isCameraOff}
                aria-keyshortcuts="C"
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
