// client/src/components/ControlsBar.tsx
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import type { KeyboardEvent, PointerEvent, ReactNode, Ref } from 'react';
import {
  MessageSquare,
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
import { Tooltip, TooltipProvider } from './ui/Tooltip';
import { MoreMenu } from './MoreMenu';
import type { MoreMenuItem } from './MoreMenu';
import { layoutCallControls, micBadgeText, MUTED_BADGE } from '../lib/callControls';
import { cameraTooltip, chatTooltip, micTooltip, TOOLTIPS, withShortcut } from '../copy/tooltips';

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
  /** Controle opcional do painel lateral de Chat / Participantes no dock. */
  chatOpen?: boolean;
  chatUnread?: number;
  onToggleChat?: () => void;
  chatPanelId?: string;
  chatToggleRef?: Ref<HTMLButtonElement>;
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
    event.preventDefault();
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
            className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-[#06d6f0]/40 bg-[#06d6f0]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#06d6f0]"
            aria-hidden="true"
          >
            NO AR
          </motion.span>
        )}
      </AnimatePresence>
      <Tooltip content={<ShortcutHint label={ui.hint} windowKey={keyLabel} />}>
        <button
          type="button"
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
            'inline-flex h-10 touch-none select-none items-center justify-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-colors sm:h-11',
            transmitting
              ? 'border-[#06d6f0] bg-[#06d6f0] text-[#041016] shadow-[0_0_16px_rgba(6,214,240,0.35)]'
              : unusable
                ? 'border-[#ef4444]/40 bg-[#ef4444]/15 text-[#f87171]'
                : 'border-[#223449] bg-[#121d2b] text-[#06d6f0] hover:border-[#06d6f0]',
          )}
        >
          {state === 'unavailable' || state === 'blocked' ? (
            <MicOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Radio className="h-4 w-4" aria-hidden="true" />
          )}
          <span className="hidden sm:inline">{ui.text}</span>
          <Kbd>{keyLabel}</Kbd>
        </button>
      </Tooltip>
    </div>
  );
}

const STATUS_UI: Record<SignalingStatus, { label: string; dot: string; text: string }> = {
  connecting: { label: 'Conectando...', dot: 'velt-status-connecting', text: 'text-[#06d6f0]' },
  reconnecting: { label: 'Reconectando...', dot: 'velt-status-connecting', text: 'text-[#06d6f0]' },
  connected: { label: 'Conectado', dot: 'velt-status-connected', text: 'text-[#8ba1b8]' },
  closed: { label: 'Desconectado', dot: 'velt-status-disconnected', text: 'text-[#f87171]' },
  rejected: { label: 'Recusado', dot: 'velt-status-disconnected', text: 'text-[#f87171]' },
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
    <kbd className="ml-1 rounded border border-[#223449] bg-[#070b10] px-1 font-mono text-[10px] text-[#9db2c7]">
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


/** Legenda curta embaixo de cada botão (some no celular, onde só o tooltip/aria-label fala). */
const CAPTION = 'hidden text-[11px] font-medium leading-none text-[#9db2c7] sm:block';

/** Coluna "botão + legenda" da barra. */
function Slot({ children, caption }: { children: ReactNode; caption?: ReactNode }) {
  return (
    <div className="relative flex flex-col items-center gap-1">
      {children}
      {caption}
    </div>
  );
}

/**
 * Dock de controles no rodapé da chamada (T17).
 * Visíveis: Microfone (+ badge MUTADO), Câmera, Tela, Chat, "⋯" e Sair (vermelho, com texto).
 * No "⋯": modo Push-to-Talk, trocar fonte compartilhada, dispositivos e bandeja.
 * A divisão sai de lib/callControls.ts (layoutCallControls), que é testada.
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
  chatOpen = false,
  chatUnread = 0,
  onToggleChat,
  chatPanelId,
  chatToggleRef,
}: ControlsBarProps) {
  const reduceMotion = useReducedMotion();
  const status = STATUS_UI[connectionStatus];
  const micLabel = micTooltip(isMuted);
  const camLabel = cameraTooltip(isCameraOff);
  const pttOn = ptt?.mode === 'ptt';
  const micBadge = micBadgeText(isMuted, micUnavailable);
  const chatLabel = chatTooltip(chatOpen, chatUnread);

  const layout = layoutCallControls({
    canShareScreen: Boolean(onToggleScreenShare),
    isScreenSharing,
    hasPtt: Boolean(ptt),
    pttOn,
    canHideToTray: Boolean(onHideToTray),
    hasChat: Boolean(onToggleChat),
  });
  const visible = new Set(layout.primary);

  const menuItems: MoreMenuItem[] = layout.overflow.flatMap((id): MoreMenuItem[] => {
    switch (id) {
      case 'pttMode':
        return ptt
          ? [
              {
                id,
                label: 'Falar só segurando uma tecla', // TODO(copy): LABELS.pushToTalkMenuItem
                icon: <Radio className="h-4 w-4" />,
                checked: pttOn,
                hint: ptt.keyLabel,
                onSelect: ptt.onToggleMode,
              },
            ]
          : [];
      case 'screenSwitch':
        return onReplaceScreenShare
          ? [
              {
                id,
                label: TOOLTIPS.screenShareSwitch,
                icon: <RefreshCw className="h-4 w-4" />,
                disabled: screenSharePicking,
                onSelect: onReplaceScreenShare,
              },
            ]
          : [];
      case 'devices':
        return [
          {
            id,
            label: TOOLTIPS.devices,
            icon: <Settings className="h-4 w-4" />,
            opensDialog: true,
            onSelect: onOpenDevices,
          },
        ];
      case 'tray':
        return onHideToTray
          ? [{ id, label: TOOLTIPS.minimizeToTray, icon: <Minimize2 className="h-4 w-4" />, onSelect: onHideToTray }]
          : [];
      default:
        return [];
    }
  });

  const circleBase =
    'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-all duration-200 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06d6f0] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a1017] sm:h-11 sm:w-11';
  const neutral =
    'border-[#223449] bg-[#121d2b] text-[#e6f1f8] hover:border-[#06d6f0]/60 hover:text-[#06d6f0]';

  return (
    <TooltipProvider delayDuration={300}>
      <footer className="relative z-30 flex shrink-0 items-center justify-center border-t border-[#15212e] bg-[#0a1017] px-3 py-2.5 sm:px-4">
        {/* Status discreto à esquerda em telas largas */}
        <span
          className={cn(
            'absolute left-4 hidden items-center gap-1.5 rounded-full border border-[#172433] bg-[#0c131d] px-2.5 py-1 text-[11px] font-medium xl:inline-flex',
            status.text,
          )}
          role="status"
        >
          <span className={cn(status.dot, 'shrink-0')} aria-hidden="true" />
          <span className="truncate">{status.label}</span>
        </span>

        <div
          role="toolbar"
          aria-label="Controles da chamada"
          className="flex flex-wrap items-start justify-center gap-2.5 sm:gap-3"
        >
          {/* Microfone: Ciano ativo / Vermelho mutado + badge MUTADO fixo logo abaixo (T18) */}
          <Slot
            caption={
              micBadge ? (
                <motion.span
                  key={micBadge}
                  initial={reduceMotion ? false : { opacity: 0, y: -2 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  data-testid="mic-badge"
                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold uppercase leading-none tracking-wide"
                  style={{
                    backgroundColor: MUTED_BADGE.background,
                    color: MUTED_BADGE.text,
                    borderColor: '#f87171',
                    fontSize: `${MUTED_BADGE.fontSizePx}px`,
                  }}
                  aria-hidden="true"
                >
                  <MicOff className="h-3 w-3" aria-hidden="true" />
                  {micBadge}
                </motion.span>
              ) : (
                <span aria-hidden="true" className={CAPTION}>
                  Microfone {/* TODO(copy): LABELS.dockMic */}
                </span>
              )
            }
          >
            <Tooltip
              content={
                micUnavailable ? (
                  TOOLTIPS.micUnavailable
                ) : (
                  <ShortcutHint label={micLabel} windowKey="M" global={globalShortcuts.mute} />
                )
              }
            >
              <button
                type="button"
                aria-label={micUnavailable ? TOOLTIPS.micUnavailable : withShortcut(micLabel, 'M')}
                aria-pressed={isMuted}
                aria-keyshortcuts={keyshortcuts('M', globalShortcuts.mute)}
                onClick={onToggleMute}
                className={cn(
                  circleBase,
                  isMuted || micUnavailable
                    ? 'border-[#ef4444] bg-[#ef4444] text-white hover:bg-[#dc2626]'
                    : 'border-[#06d6f0] bg-[#06d6f0] text-[#041016] shadow-[0_0_16px_rgba(6,214,240,0.3)] hover:brightness-110',
                )}
              >
                {isMuted || micUnavailable ? (
                  <MicOff className="h-[18px] w-[18px]" aria-hidden="true" />
                ) : (
                  <Mic className="h-[18px] w-[18px]" aria-hidden="true" />
                )}
              </button>
            </Tooltip>
          </Slot>

          {/* Botão de transmitir do PTT (só com o modo ligado; o liga/desliga fica no "⋯") */}
          {ptt && visible.has('pttTalk') && (
            <Slot>
              <PttTalkButton ptt={ptt} />
            </Slot>
          )}

          {/* Câmera */}
          <Slot caption={<span aria-hidden="true" className={CAPTION}>Câmera {/* TODO(copy): LABELS.dockCamera */}</span>}>
            <Tooltip content={<ShortcutHint label={camLabel} windowKey="C" global={globalShortcuts.camera} />}>
              <button
                type="button"
                aria-label={withShortcut(camLabel, 'C')}
                aria-pressed={isCameraOff}
                aria-keyshortcuts={keyshortcuts('C', globalShortcuts.camera)}
                onClick={onToggleCamera}
                className={cn(
                  circleBase,
                  isCameraOff
                    ? 'border-[#223449] bg-[#121d2b] text-[#9db2c7] hover:border-[#06d6f0]/60 hover:text-[#e6f1f8]'
                    : 'border-[#06d6f0] bg-[#06d6f0]/15 text-[#06d6f0] hover:bg-[#06d6f0]/25',
                )}
              >
                {isCameraOff ? (
                  <VideoOff className="h-[18px] w-[18px]" aria-hidden="true" />
                ) : (
                  <Video className="h-[18px] w-[18px]" aria-hidden="true" />
                )}
              </button>
            </Tooltip>
          </Slot>

          {/* Compartilhar tela */}
          {onToggleScreenShare && visible.has('screen') && (
            <Slot caption={<span aria-hidden="true" className={CAPTION}>Tela {/* TODO(copy): LABELS.dockScreen */}</span>}>
              <Tooltip
                content={
                  isScreenSharing ? (
                    TOOLTIPS.screenShareStop
                  ) : (
                    <span className="flex max-w-[16rem] flex-col gap-0.5">
                      <span>{TOOLTIPS.screenShareStart}</span>
                      {screenShareHint && <span className="text-xs text-[#9db2c7]">{screenShareHint}</span>}
                    </span>
                  )
                }
              >
                <button
                  type="button"
                  aria-label={isScreenSharing ? TOOLTIPS.screenShareStop : TOOLTIPS.screenShareStart}
                  aria-pressed={isScreenSharing}
                  aria-busy={screenSharePicking || undefined}
                  disabled={screenSharePicking && !isScreenSharing}
                  onClick={onToggleScreenShare}
                  className={cn(
                    circleBase,
                    'disabled:opacity-50',
                    isScreenSharing
                      ? 'border-[#06d6f0] bg-[#06d6f0] text-[#041016] shadow-[0_0_16px_rgba(6,214,240,0.3)] hover:brightness-110'
                      : neutral,
                  )}
                >
                  {isScreenSharing ? (
                    <MonitorOff className="h-[18px] w-[18px]" aria-hidden="true" />
                  ) : (
                    <MonitorUp className="h-[18px] w-[18px]" aria-hidden="true" />
                  )}
                </button>
              </Tooltip>
            </Slot>
          )}

          {/* Chat / Participantes: visível por causa do contador de não lidas */}
          {onToggleChat && visible.has('chat') && (
            <Slot caption={<span aria-hidden="true" className={CAPTION}>Chat {/* TODO(copy): LABELS.dockChat */}</span>}>
              <Tooltip content={chatLabel}>
                <button
                  ref={chatToggleRef}
                  type="button"
                  aria-label={chatLabel}
                  aria-expanded={chatOpen}
                  aria-controls={chatPanelId}
                  onClick={onToggleChat}
                  className={cn(
                    circleBase,
                    chatOpen ? 'border-[#06d6f0] bg-[#06d6f0]/15 text-[#06d6f0]' : neutral,
                  )}
                >
                  <MessageSquare className="h-[18px] w-[18px]" aria-hidden="true" />
                  {chatUnread > 0 && !chatOpen && (
                    <span
                      aria-hidden="true"
                      data-testid="chat-unread"
                      className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#06d6f0] px-1 font-mono text-[10px] font-bold tabular-nums text-[#041016]"
                    >
                      {chatUnread > 99 ? '99+' : chatUnread}
                    </span>
                  )}
                </button>
              </Tooltip>
            </Slot>
          )}

          {/* Mais opções: PTT, trocar fonte, dispositivos, bandeja */}
          {visible.has('more') && (
            <MoreMenu
              label={TOOLTIPS.moreOptions}
              caption="Mais" // TODO(copy): LABELS.dockMore
              items={menuItems}
              buttonClassName={cn(circleBase, neutral)}
              captionClassName={cn(CAPTION, 'mt-1')}
            />
          )}

          {/* Sair: vermelho, com texto, sempre visível */}
          <Tooltip content={TOOLTIPS.leaveCall}>
            <button
              type="button"
              aria-label={TOOLTIPS.leaveCall}
              onClick={onLeave}
              className="ml-1.5 inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[#dc2626] px-5 text-sm font-bold text-white shadow-[0_0_16px_rgba(239,68,68,0.28)] transition-colors duration-200 hover:bg-[#b91c1c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f87171] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a1017] motion-reduce:transition-none sm:h-11"
            >
              <PhoneOff className="h-4 w-4" aria-hidden="true" />
              <span>Sair</span>
            </button>
          </Tooltip>
        </div>
      </footer>
    </TooltipProvider>
  );
}
