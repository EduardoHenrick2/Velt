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
import type { MicMode, PttSource, PttVisualState } from '../services/pushToTalk';
import { Badge, Button, Tooltip, TooltipProvider } from '../ui';
import { MoreMenu } from './MoreMenu';
import type { MoreMenuItem } from './MoreMenu';
import { layoutCallControls, micBadgeText } from '../lib/callControls';
import { cameraTooltip, chatTooltip, micTooltip, TOOLTIPS, withShortcut } from '../copy/tooltips';
import { LABELS } from '../copy/labels';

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
            className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2"
            aria-hidden="true"
          >
            <Badge variant="primary" className="rounded-full font-mono text-[10px] font-bold">
              NO AR
            </Badge>
          </motion.span>
        )}
      </AnimatePresence>
      <Tooltip content={<ShortcutHint label={ui.hint} windowKey={keyLabel} />}>
        <Button
          type="button"
          size="sm"
          variant={transmitting ? 'primary' : 'secondary'}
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
            'h-9 min-h-[36px] touch-none gap-1.5 rounded-full px-2.5 sm:h-11 sm:min-h-[44px] sm:px-3.5',
            transmitting
              ? 'shadow-[0_0_16px_rgba(6,182,212,0.35)]'
              : unusable
                ? 'border-[var(--ds-danger)]/40 bg-[var(--ds-danger-soft)] text-[var(--ds-danger)] hover:border-[var(--ds-danger)] hover:bg-[var(--ds-danger-soft)]'
                : 'text-[var(--ds-primary)]',
          )}
        >
          {state === 'unavailable' || state === 'blocked' ? (
            <MicOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Radio className="h-4 w-4" aria-hidden="true" />
          )}
          <span className="hidden sm:inline">{ui.text}</span>
          <span className="hidden sm:inline">
            <Kbd>{keyLabel}</Kbd>
          </span>
        </Button>
      </Tooltip>
    </div>
  );
}

/** 'Ctrl+Shift+M' -> 'Control+Shift+M' (formato de aria-keyshortcuts). */
function ariaShortcut(label: string): string {
  return label.replace(/\bCtrl\b/g, 'Control');
}

function keyshortcuts(windowKey: string, global: string | undefined): string {
  return global ? `${windowKey} ${ariaShortcut(global)}` : windowKey;
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="ml-1 rounded border border-[var(--ds-border)] bg-[var(--ds-bg)] px-1 font-mono text-[10px] text-[var(--ds-text-muted)]">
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
const CAPTION = 'hidden text-[11px] font-medium leading-none text-[var(--ds-text-muted)] sm:block';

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
                label: LABELS.pushToTalkMenuItem,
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
    'relative h-9 w-9 min-h-[36px] min-w-[36px] rounded-full motion-reduce:transition-none sm:h-11 sm:w-11 sm:min-h-[44px] sm:min-w-[44px]';
  const neutral =
    'border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] hover:border-[var(--ds-primary)]/60 hover:text-[var(--ds-primary)]';

  return (
    <TooltipProvider delayDuration={300}>
      {/* Larguras abaixo de sm conferidas em lib/callControls.ts (DOCK_MOBILE/dockFits): cabem em 320 px. */}
      <footer
        className={cn(
          'relative z-30 flex shrink-0 items-center justify-center border-t border-[var(--ds-border)] bg-[var(--ds-bg)] px-2 pt-2.5 sm:px-4',
          // Abaixo de sm o badge MUTADO fica por baixo do mic, fora do fluxo: reserva a altura dele.
          micBadge ? 'pb-[max(2rem,env(safe-area-inset-bottom))] sm:pb-2.5' : 'pb-[max(0.625rem,env(safe-area-inset-bottom))]',
        )}
      >
        {/* Status da conexão fica no cabeçalho da sala (ConnectionStatus, T15). */}
        <div
          role="toolbar"
          data-tour="call-controls"
          aria-label="Controles da chamada"
          className="flex flex-wrap items-start justify-center gap-1.5 sm:gap-3"
        >
          {/* Microfone: Ciano ativo / Vermelho mutado + badge MUTADO fixo logo abaixo (T18) */}
          <Slot
            caption={
              micBadge ? (
                <span className="absolute left-0 top-full mt-1 sm:static sm:mt-0">
                  <motion.span
                    key={micBadge}
                    initial={reduceMotion ? false : { opacity: 0, y: -2 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, ease: 'easeOut' }}
                    className="inline-flex"
                  >
                    <Badge
                      variant="danger"
                      data-testid="mic-badge"
                      aria-hidden="true"
                      className="rounded-full uppercase leading-none"
                    >
                      <MicOff className="h-3 w-3" aria-hidden="true" />
                      {micBadge}
                    </Badge>
                  </motion.span>
                </span>
              ) : (
                <span aria-hidden="true" className={CAPTION}>
                  {LABELS.dockMic}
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
              <Button
                type="button"
                size="icon"
                variant={isMuted || micUnavailable ? 'danger' : 'primary'}
                aria-label={micUnavailable ? TOOLTIPS.micUnavailable : withShortcut(micLabel, 'M')}
                aria-pressed={isMuted}
                aria-keyshortcuts={keyshortcuts('M', globalShortcuts.mute)}
                onClick={onToggleMute}
                className={cn(
                  circleBase,
                  !(isMuted || micUnavailable) && 'shadow-[0_0_16px_rgba(6,182,212,0.3)]',
                )}
              >
                {isMuted || micUnavailable ? (
                  <MicOff className="h-[18px] w-[18px]" aria-hidden="true" />
                ) : (
                  <Mic className="h-[18px] w-[18px]" aria-hidden="true" />
                )}
              </Button>
            </Tooltip>
          </Slot>

          {/* Botão de transmitir do PTT (só com o modo ligado; o liga/desliga fica no "⋯") */}
          {ptt && visible.has('pttTalk') && (
            <Slot>
              <PttTalkButton ptt={ptt} />
            </Slot>
          )}

          {/* Câmera */}
          <Slot caption={<span aria-hidden="true" className={CAPTION}>{LABELS.dockCamera}</span>}>
            <Tooltip content={<ShortcutHint label={camLabel} windowKey="C" global={globalShortcuts.camera} />}>
              <Button
                type="button"
                size="icon"
                variant="secondary"
                aria-label={withShortcut(camLabel, 'C')}
                aria-pressed={isCameraOff}
                aria-keyshortcuts={keyshortcuts('C', globalShortcuts.camera)}
                onClick={onToggleCamera}
                className={cn(
                  circleBase,
                  isCameraOff
                    ? 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
                    : 'border-[var(--ds-primary)] bg-[var(--ds-primary-soft)] text-[var(--ds-primary)] hover:bg-[var(--ds-primary-soft)]',
                )}
              >
                {isCameraOff ? (
                  <VideoOff className="h-[18px] w-[18px]" aria-hidden="true" />
                ) : (
                  <Video className="h-[18px] w-[18px]" aria-hidden="true" />
                )}
              </Button>
            </Tooltip>
          </Slot>

          {/* Compartilhar tela */}
          {onToggleScreenShare && visible.has('screen') && (
            <Slot caption={<span aria-hidden="true" className={CAPTION}>{LABELS.dockScreen}</span>}>
              <Tooltip
                content={
                  isScreenSharing ? (
                    TOOLTIPS.screenShareStop
                  ) : (
                    <span className="flex max-w-[16rem] flex-col gap-0.5">
                      <span>{TOOLTIPS.screenShareStart}</span>
                      {screenShareHint && <span className="text-xs text-[var(--ds-text-muted)]">{screenShareHint}</span>}
                    </span>
                  )
                }
              >
                <Button
                  type="button"
                  size="icon"
                  variant={isScreenSharing ? 'primary' : 'secondary'}
                  aria-label={isScreenSharing ? TOOLTIPS.screenShareStop : TOOLTIPS.screenShareStart}
                  aria-pressed={isScreenSharing}
                  aria-busy={screenSharePicking || undefined}
                  disabled={screenSharePicking && !isScreenSharing}
                  onClick={onToggleScreenShare}
                  className={cn(
                    circleBase,
                    isScreenSharing
                      ? 'shadow-[0_0_16px_rgba(6,182,212,0.3)]'
                      : neutral,
                  )}
                >
                  {isScreenSharing ? (
                    <MonitorOff className="h-[18px] w-[18px]" aria-hidden="true" />
                  ) : (
                    <MonitorUp className="h-[18px] w-[18px]" aria-hidden="true" />
                  )}
                </Button>
              </Tooltip>
            </Slot>
          )}

          {/* Chat / Participantes: visível por causa do contador de não lidas */}
          {onToggleChat && visible.has('chat') && (
            <Slot caption={<span aria-hidden="true" className={CAPTION}>{LABELS.dockChat}</span>}>
              <Tooltip content={chatLabel}>
                <Button
                  ref={chatToggleRef}
                  type="button"
                  size="icon"
                  variant="secondary"
                  aria-label={chatLabel}
                  aria-expanded={chatOpen}
                  aria-controls={chatPanelId}
                  onClick={onToggleChat}
                  className={cn(
                    circleBase,
                    chatOpen
                      ? 'border-[var(--ds-primary)] bg-[var(--ds-primary-soft)] text-[var(--ds-primary)]'
                      : neutral,
                  )}
                >
                  <MessageSquare className="h-[18px] w-[18px]" aria-hidden="true" />
                  {chatUnread > 0 && !chatOpen && (
                    <span
                      aria-hidden="true"
                      data-testid="chat-unread"
                      className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--ds-primary)] px-1 font-mono text-[10px] font-bold tabular-nums text-[var(--ds-bg)]"
                    >
                      {chatUnread > 99 ? '99+' : chatUnread}
                    </span>
                  )}
                </Button>
              </Tooltip>
            </Slot>
          )}

          {/* Mais opções: PTT, trocar fonte, dispositivos, bandeja */}
          {visible.has('more') && (
            <MoreMenu
              label={TOOLTIPS.moreOptions}
              caption={LABELS.dockMore}
              items={menuItems}
              buttonClassName={cn(
                'relative flex shrink-0 items-center justify-center border transition-all duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--ds-bg)]',
                circleBase,
                neutral,
              )}
              captionClassName={cn(CAPTION, 'mt-1')}
            />
          )}

          {/* Sair: vermelho, com texto, sempre visível */}
          <Tooltip content={TOOLTIPS.leaveCall}>
            <Button
              type="button"
              variant="danger"
              size="md"
              aria-label={TOOLTIPS.leaveCall}
              onClick={onLeave}
              className="ml-1 h-9 min-h-[36px] rounded-full px-4 font-bold shadow-[0_0_16px_rgba(248,113,113,0.28)] sm:ml-1.5 sm:h-11 sm:min-h-[44px] sm:px-5"
            >
              <PhoneOff className="h-4 w-4" aria-hidden="true" />
              <span>Sair</span>
            </Button>
          </Tooltip>
        </div>
      </footer>
    </TooltipProvider>
  );
}
