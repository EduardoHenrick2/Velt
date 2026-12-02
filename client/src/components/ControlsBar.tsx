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
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-40 flex justify-center px-3">
        <div
          role="toolbar"
          aria-label="Controles da chamada"
          className="velt-glass velt-dock-handle pointer-events-auto relative flex max-w-full items-center gap-1.5 rounded-[28px] p-2 shadow-xl sm:gap-2"
        >
          <span
            className={cn('hidden items-center gap-1.5 rounded-full bg-velt-bg-primary/70 px-3 py-1.5 text-xs font-medium lg:inline-flex', status.text)}
            role="status"
          >
            <span className={cn(status.dot, 'shrink-0')} aria-hidden="true" />
            <span className="truncate">{status.label}</span>
          </span>

          <div className="relative">
            <AnimatePresence>
              {micBadge && (
                <motion.span
                  key={micBadge}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.15 }}
                  className="velt-badge-error pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap font-mono text-[10px]"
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
              <button
                type="button"
                aria-label={micUnavailable ? 'Microfone indisponível' : `${micLabel} (M)`}
                aria-pressed={isMuted}
                aria-keyshortcuts={keyshortcuts('M', globalShortcuts.mute)}
                onClick={onToggleMute}
                className={cn(
                  'flex h-[52px] w-[54px] flex-col items-center justify-center gap-1 rounded-[18px] border text-[11px] font-semibold transition-colors sm:h-dock sm:w-dock sm:text-xs',
                  isMuted || micUnavailable
                    ? 'border-velt-error bg-velt-error/15 text-velt-error hover:bg-velt-error/25'
                    : 'border-velt-accent bg-velt-accent/10 text-velt-accent hover:bg-velt-accent/20',
                )}
              >
                {isMuted || micUnavailable ? <MicOff className="h-5 w-5" aria-hidden="true" /> : <Mic className="h-5 w-5" aria-hidden="true" />}
                <span>{isMuted || micUnavailable ? 'Mudo' : 'Mic'}</span>
              </button>
            </Tooltip>
          </div>

          {ptt && (
            <Tooltip content={pttOn ? 'Push-to-Talk ligado: clique para microfone aberto' : 'Ligar Push-to-Talk'}>
              <button
                type="button"
                aria-label="Push-to-Talk"
                aria-pressed={pttOn}
                onClick={ptt.onToggleMode}
                className={cn(
                  'flex h-[52px] w-[46px] flex-col items-center justify-center rounded-[18px] border font-mono text-xs font-semibold transition-colors sm:h-dock sm:w-12',
                  pttOn
                    ? 'border-velt-accent bg-velt-accent/15 text-velt-accent'
                    : 'border-velt-text-muted/70 bg-velt-bg-primary/80 text-velt-text-secondary hover:border-velt-accent hover:text-velt-accent',
                )}
              >
                PTT
              </button>
            </Tooltip>
          )}

          {ptt && pttOn && <PttTalkButton ptt={ptt} />}

          <Tooltip content={<ShortcutHint label={camLabel} windowKey="C" global={globalShortcuts.camera} />}>
            <button
              type="button"
              aria-label={`${camLabel} (C)`}
              aria-pressed={isCameraOff}
              aria-keyshortcuts={keyshortcuts('C', globalShortcuts.camera)}
              onClick={onToggleCamera}
              className={cn(
                'flex h-[52px] w-[54px] flex-col items-center justify-center gap-1 rounded-[18px] border text-[11px] font-semibold transition-colors sm:h-dock sm:w-dock sm:text-xs',
                isCameraOff
                  ? 'border-velt-error bg-velt-error/15 text-velt-error hover:bg-velt-error/25'
                  : 'border-velt-accent bg-velt-accent/10 text-velt-accent hover:bg-velt-accent/20',
              )}
            >
              {isCameraOff ? <VideoOff className="h-5 w-5" aria-hidden="true" /> : <Video className="h-5 w-5" aria-hidden="true" />}
              <span>Câmera</span>
            </button>
          </Tooltip>

          {onToggleScreenShare && (
            <Tooltip
              content={
                isScreenSharing ? (
                  'Parar compartilhamento'
                ) : (
                  <span className="flex max-w-[16rem] flex-col gap-0.5">
                    <span>Compartilhar tela, janela ou aba</span>
                    {screenShareHint && <span className="text-xs text-velt-text-secondary">{screenShareHint}</span>}
                  </span>
                )
              }
            >
              <button
                type="button"
                aria-label={isScreenSharing ? 'Parar compartilhamento' : 'Compartilhar tela'}
                aria-pressed={isScreenSharing}
                aria-busy={screenSharePicking || undefined}
                disabled={screenSharePicking && !isScreenSharing}
                onClick={onToggleScreenShare}
                className={cn(
                  'flex h-[52px] w-[54px] flex-col items-center justify-center gap-1 rounded-[18px] border text-[11px] font-semibold transition-colors disabled:opacity-50 sm:h-dock sm:w-dock sm:text-xs',
                  isScreenSharing
                    ? 'border-velt-accent bg-velt-accent text-velt-bg-primary'
                    : 'border-velt-text-muted/70 bg-velt-bg-primary/80 text-velt-text-primary hover:border-velt-accent hover:text-velt-accent',
                )}
              >
                {isScreenSharing ? <MonitorOff className="h-5 w-5" aria-hidden="true" /> : <MonitorUp className="h-5 w-5" aria-hidden="true" />}
                <span>Tela</span>
              </button>
            </Tooltip>
          )}

          {onReplaceScreenShare && isScreenSharing && (
            <Tooltip content="Trocar a tela, janela ou aba compartilhada">
              <button
                type="button"
                aria-label="Trocar fonte compartilhada"
                aria-busy={screenSharePicking || undefined}
                disabled={screenSharePicking}
                onClick={onReplaceScreenShare}
                className="flex h-[52px] w-11 items-center justify-center rounded-[18px] border border-velt-text-muted/70 bg-velt-bg-primary/80 text-velt-text-primary transition-colors hover:border-velt-accent hover:text-velt-accent disabled:opacity-50 sm:h-dock sm:w-12"
              >
                <RefreshCw className="h-5 w-5" aria-hidden="true" />
              </button>
            </Tooltip>
          )}

          <Tooltip content="Dispositivos e PTT">
            <button
              type="button"
              aria-label="Escolher dispositivos"
              aria-haspopup="dialog"
              onClick={onOpenDevices}
              className="flex h-[52px] w-[54px] flex-col items-center justify-center gap-1 rounded-[18px] border border-velt-text-muted/70 bg-velt-bg-primary/80 text-[11px] font-semibold text-velt-text-primary transition-colors hover:border-velt-accent hover:text-velt-accent sm:h-dock sm:w-dock sm:text-xs"
            >
              <Settings className="h-5 w-5" aria-hidden="true" />
              <span className="truncate">Áudio</span>
            </button>
          </Tooltip>

          {onHideToTray && (
            <Tooltip content="Minimizar para a bandeja">
              <button
                type="button"
                aria-label="Minimizar para a bandeja"
                onClick={onHideToTray}
                className="flex h-[52px] w-11 items-center justify-center rounded-[18px] border border-velt-text-muted/70 bg-velt-bg-primary/80 text-velt-text-secondary transition-colors hover:border-velt-accent hover:text-velt-accent sm:h-dock sm:w-12"
              >
                <Minimize2 className="h-5 w-5" aria-hidden="true" />
              </button>
            </Tooltip>
          )}

          <span className="mx-0.5 h-9 w-px bg-white/15" aria-hidden="true" />

          <Tooltip content="Sair da sala">
            <button
              type="button"
              aria-label="Sair da sala"
              onClick={onLeave}
              className="flex h-[52px] w-[62px] flex-col items-center justify-center gap-1 rounded-[18px] border border-velt-error bg-velt-error/15 text-[11px] font-semibold text-velt-error transition-colors hover:bg-velt-error hover:text-white sm:h-dock sm:w-[74px] sm:text-xs"
            >
              <PhoneOff className="h-5 w-5" aria-hidden="true" />
              <span>Sair</span>
            </button>
          </Tooltip>
        </div>
      </div>
    </TooltipProvider>
  );
}
