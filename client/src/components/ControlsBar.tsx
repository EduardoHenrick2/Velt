// client/src/components/ControlsBar.tsx
import { AnimatePresence, motion } from 'framer-motion';
import type { KeyboardEvent, PointerEvent } from 'react';
import {
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  Radio,
  RefreshCw,
  Settings,
  Video,
  VideoOff,
} from 'lucide-react';

import { cn } from '../lib/utils';
import type { SignalingStatus } from '../hooks/useSignaling';
import type { MicMode, PttSource, PttVisualState } from '../services/pushToTalk';
import { Button } from './ui/Button';
import { Tooltip, TooltipProvider } from './ui/Tooltip';

/** Controles do Push-to-Talk exibidos na barra. */
export interface PttControls {
  mode: MicMode;
  onToggleMode: () => void;
  /** Estado do botão de transmitir (só usado no modo PTT). */
  state: PttVisualState;
  /** Rótulo da tecla, ex.: 'V'. */
  keyLabel: string;
  /** Valor para aria-keyshortcuts, ex.: 'V'. */
  ariaKey: string;
  onPress: (source: PttSource) => void;
  onRelease: (source: PttSource) => void;
}

export interface ControlsBarProps {
  isMuted: boolean;
  isCameraOff: boolean;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onLeave: () => void;
  onOpenDevices: () => void;
  connectionStatus: SignalingStatus;
  /** Compartilhamento de tela. Sem `onToggleScreenShare` o botão não aparece (ex.: celular). */
  isScreenSharing?: boolean;
  onToggleScreenShare?: () => void;
  /** Trocar a fonte compartilhada (aparece só compartilhando). */
  onReplaceScreenShare?: () => void;
  /** Seletor nativo aberto: os botões de tela ficam ocupados. */
  screenSharePicking?: boolean;
  /** Linha extra no tooltip (o que esperar de áudio nesta plataforma). */
  screenShareHint?: string;
  /** Atalhos globais ativos (desktop), mostrados ao lado de M/C. Ex.: { mute: 'Ctrl+Shift+M' }. */
  globalShortcuts?: { mute?: string; camera?: string };
  /** Esconde a janela na bandeja (desktop). Sem ele o botão não aparece. */
  onHideToTray?: () => void;
  /** Push-to-Talk. Sem ele a barra mostra só o microfone convencional. */
  ptt?: PttControls;
  /** Microfone desconectado (track terminou). */
  micUnavailable?: boolean;
}

const PTT_UI: Record<PttVisualState, { text: string; hint: string }> = {
  idle: { text: 'Falar', hint: 'Segure para falar' },
  transmitting: { text: 'No ar', hint: 'Transmitindo. Solte para parar' },
  blocked: { text: 'Mutado', hint: 'Microfone mutado: o PTT não transmite. Desmute para usar' },
  unavailable: { text: 'Sem mic', hint: 'Microfone indisponível. Escolha outro em Dispositivos' },
};

const isActivationKey = (key: string): boolean => key === ' ' || key === 'Enter';

/**
 * Botão de transmitir: transmite enquanto estiver pressionado (ponteiro, ou
 * Espaço/Enter com o foco nele). Pointer capture garante o pointerup mesmo
 * soltando fora do botão; perder o foco solta a tecla.
 */
function PttTalkButton({ ptt }: { ptt: PttControls }) {
  const { state, keyLabel, ariaKey, onPress, onRelease } = ptt;
  const ui = PTT_UI[state];
  const unusable = state === 'blocked' || state === 'unavailable';
  const transmitting = state === 'transmitting';

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault(); // sem seleção de texto nem menu de toque longo
    event.currentTarget.setPointerCapture?.(event.pointerId);
    onPress('pointer');
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (!isActivationKey(event.key)) return;
    event.preventDefault();
    if (!event.repeat) onPress('button-key');
  };
  const onKeyUp = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (!isActivationKey(event.key)) return;
    event.preventDefault();
    onRelease('button-key');
  };

  return (
    <div className="relative">
      <AnimatePresence>
        {transmitting && (
          <motion.span
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.1 }}
            className="velt-badge-accent pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap font-mono text-[10px]"
            aria-hidden="true"
          >
            NO AR
          </motion.span>
        )}
      </AnimatePresence>
      <Tooltip content={<ShortcutHint label={ui.hint} windowKey={keyLabel} />}>
        <Button
          variant={transmitting ? 'primary' : unusable ? 'off' : 'secondary'}
          aria-label={`${ui.hint} (${keyLabel})`}
          aria-pressed={transmitting}
          aria-disabled={unusable || undefined}
          aria-keyshortcuts={ariaKey}
          onPointerDown={onPointerDown}
          onPointerUp={() => onRelease('pointer')}
          onPointerCancel={() => onRelease('pointer')}
          onLostPointerCapture={() => onRelease('pointer')}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onBlur={() => onRelease('button-key')}
          onContextMenu={(event) => event.preventDefault()}
          className={cn(
            'h-10 min-w-[3.5rem] touch-none select-none px-3 sm:h-12 sm:min-w-[6.5rem] sm:px-4 [&_svg]:h-5 [&_svg]:w-5',
            !transmitting && !unusable && 'text-velt-accent',
            // Sem escala ao segurar: o botão fica parado enquanto transmite.
            'active:scale-100',
          )}
        >
          {state === 'unavailable' || state === 'blocked' ? <MicOff aria-hidden="true" /> : <Radio aria-hidden="true" />}
          <span className="hidden sm:inline">{ui.text}</span>
          <Kbd>{keyLabel}</Kbd>
        </Button>
      </Tooltip>
    </div>
  );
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
  onToggleMute,
  onToggleCamera,
  onLeave,
  onOpenDevices,
  connectionStatus,
  isScreenSharing = false,
  onToggleScreenShare,
  onReplaceScreenShare,
  screenSharePicking = false,
  screenShareHint,
  globalShortcuts = {},
  onHideToTray,
  ptt,
  micUnavailable = false,
}: ControlsBarProps) {
  const status = STATUS_UI[connectionStatus];
  const micLabel = isMuted ? 'Ativar microfone' : 'Mutar microfone';
  const camLabel = isCameraOff ? 'Ligar câmera' : 'Desligar câmera';
  const pttOn = ptt?.mode === 'ptt';
  const micBadge = micUnavailable ? 'SEM MIC' : isMuted ? 'MUTADO' : null;

  return (
    <TooltipProvider delayDuration={300}>
      <div
        role="toolbar"
        aria-label="Controles da chamada"
        className="absolute inset-x-0 bottom-0 z-40 border-t border-velt-border bg-velt-bg-secondary/90 backdrop-blur"
      >
        <div className="mx-auto grid h-16 max-w-5xl grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 sm:h-20 sm:px-4">
          <span className={cn('flex min-w-0 items-center gap-2 text-sm', status.text)} role="status">
            <span className={cn(status.dot, 'shrink-0')} aria-hidden="true" />
            <span className="hidden truncate md:inline">{status.label}</span>
          </span>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="relative">
              <AnimatePresence>
                {micBadge && (
                  <motion.span
                    key={micBadge}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.15 }}
                    className="velt-badge-error pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap font-mono text-[10px]"
                    aria-hidden="true"
                  >
                    {micBadge}
                  </motion.span>
                )}
              </AnimatePresence>
              <Tooltip
                content={
                  micUnavailable ? (
                    'Microfone indisponível. Escolha outro em Dispositivos'
                  ) : (
                    <ShortcutHint label={micLabel} windowKey="M" global={globalShortcuts.mute} />
                  )
                }
              >
                <Button
                  size="icon"
                  variant={isMuted || micUnavailable ? 'off' : 'secondary'}
                  aria-label={micUnavailable ? 'Microfone indisponível' : `${micLabel} (M)`}
                  aria-pressed={isMuted}
                  aria-keyshortcuts={keyshortcuts('M', globalShortcuts.mute)}
                  onClick={onToggleMute}
                  className={cn(!isMuted && !micUnavailable && 'text-velt-accent')}
                >
                  {isMuted || micUnavailable ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
                </Button>
              </Tooltip>
            </div>

            {ptt && (
              <Tooltip content={pttOn ? 'Push-to-Talk ligado: clique para microfone aberto' : 'Ligar Push-to-Talk'}>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Push-to-Talk"
                  aria-pressed={pttOn}
                  onClick={ptt.onToggleMode}
                  className={cn(pttOn && 'bg-velt-accent-glow text-velt-accent')}
                >
                  <span className="font-mono text-xs font-semibold tracking-tight">PTT</span>
                </Button>
              </Tooltip>
            )}

            {ptt && pttOn && <PttTalkButton ptt={ptt} />}

            <Tooltip content={<ShortcutHint label={camLabel} windowKey="C" global={globalShortcuts.camera} />}>
              <Button
                size="icon"
                variant={isCameraOff ? 'off' : 'secondary'}
                aria-label={`${camLabel} (C)`}
                aria-pressed={isCameraOff}
                aria-keyshortcuts={keyshortcuts('C', globalShortcuts.camera)}
                onClick={onToggleCamera}
                className={cn(!isCameraOff && 'text-velt-accent')}
              >
                {isCameraOff ? <VideoOff aria-hidden="true" /> : <Video aria-hidden="true" />}
              </Button>
            </Tooltip>

            {onToggleScreenShare && (
              <Tooltip
                content={
                  isScreenSharing ? (
                    'Parar compartilhamento'
                  ) : (
                    <span className="flex max-w-[16rem] flex-col gap-0.5">
                      <span>Compartilhar tela, janela ou aba</span>
                      {screenShareHint && <span className="text-xs text-velt-text-muted">{screenShareHint}</span>}
                    </span>
                  )
                }
              >
                <Button
                  size="icon"
                  variant={isScreenSharing ? 'primary' : 'secondary'}
                  aria-label={isScreenSharing ? 'Parar compartilhamento' : 'Compartilhar tela'}
                  aria-pressed={isScreenSharing}
                  aria-busy={screenSharePicking || undefined}
                  disabled={screenSharePicking && !isScreenSharing}
                  onClick={onToggleScreenShare}
                >
                  {isScreenSharing ? <MonitorOff aria-hidden="true" /> : <MonitorUp aria-hidden="true" />}
                </Button>
              </Tooltip>
            )}

            {onReplaceScreenShare && isScreenSharing && (
              <Tooltip content="Trocar a tela, janela ou aba compartilhada">
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Trocar fonte compartilhada"
                  aria-busy={screenSharePicking || undefined}
                  disabled={screenSharePicking}
                  onClick={onReplaceScreenShare}
                >
                  <RefreshCw aria-hidden="true" />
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
