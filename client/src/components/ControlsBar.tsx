// client/src/components/ControlsBar.tsx
import { AnimatePresence, motion } from 'framer-motion';
import type { KeyboardEvent, PointerEvent, Ref } from 'react';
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

/**
 * Dock de controles centralizado no rodapé da sala de chamada (wireframe #screen-call).
 * Botões circulares para Mic, Câmera, Tela, Chat, Configurações + pílula vermelha "Sair".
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
  const status = STATUS_UI[connectionStatus];
  const micLabel = isMuted ? 'Ativar microfone' : 'Mutar microfone';
  const camLabel = isCameraOff ? 'Ligar câmera' : 'Desligar câmera';
  const pttOn = ptt?.mode === 'ptt';
  const micBadge = micUnavailable ? 'SEM MIC' : isMuted ? 'MUTADO' : null;
  const chatLabel = chatOpen
    ? 'Fechar painel de chat'
    : chatUnread > 0
      ? `Abrir chat, ${chatUnread} ${chatUnread === 1 ? 'mensagem não lida' : 'mensagens não lidas'}`
      : 'Alternar chat';

  const circleBase =
    'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06d6f0] sm:h-11 sm:w-11';

  return (
    <TooltipProvider delayDuration={300}>
      <footer className="relative z-30 flex shrink-0 items-center justify-center border-t border-[#15212e] bg-[#0a1017] px-3 py-3 sm:px-4">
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
          className="flex flex-wrap items-center justify-center gap-2 sm:gap-2.5"
        >
          {/* Microfone: Ciano ativo / Vermelho mutado */}
          <div className="relative">
            <AnimatePresence>
              {micBadge && (
                <motion.span
                  key={micBadge}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.15 }}
                  className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-[#ef4444]/40 bg-[#ef4444]/15 px-2 py-0.5 font-mono text-[9px] font-bold text-[#f87171]"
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
          </div>

          {/* Push-to-Talk */}
          {ptt && (
            <Tooltip content={pttOn ? 'Push-to-Talk ligado: clique para microfone aberto' : 'Ligar Push-to-Talk'}>
              <button
                type="button"
                aria-label="Push-to-Talk"
                aria-pressed={pttOn}
                onClick={ptt.onToggleMode}
                className={cn(
                  circleBase,
                  'font-mono text-[11px] font-bold',
                  pttOn
                    ? 'border-[#06d6f0] bg-[#06d6f0]/15 text-[#06d6f0]'
                    : 'border-[#223449] bg-[#121d2b] text-[#9db2c7] hover:border-[#06d6f0]/60 hover:text-[#e6f1f8]',
                )}
              >
                PTT
              </button>
            </Tooltip>
          )}

          {ptt && pttOn && <PttTalkButton ptt={ptt} />}

          {/* Câmera */}
          <Tooltip content={<ShortcutHint label={camLabel} windowKey="C" global={globalShortcuts.camera} />}>
            <button
              type="button"
              aria-label={`${camLabel} (C)`}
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

          {/* Compartilhar tela */}
          {onToggleScreenShare && (
            <Tooltip
              content={
                isScreenSharing ? (
                  'Parar compartilhamento'
                ) : (
                  <span className="flex max-w-[16rem] flex-col gap-0.5">
                    <span>Compartilhar tela, janela ou aba</span>
                    {screenShareHint && <span className="text-xs text-[#9db2c7]">{screenShareHint}</span>}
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
                  circleBase,
                  'disabled:opacity-50',
                  isScreenSharing
                    ? 'border-[#06d6f0] bg-[#06d6f0] text-[#041016] shadow-[0_0_16px_rgba(6,214,240,0.3)] hover:brightness-110'
                    : 'border-[#223449] bg-[#121d2b] text-[#e6f1f8] hover:border-[#06d6f0]/60 hover:text-[#06d6f0]',
                )}
              >
                {isScreenSharing ? (
                  <MonitorOff className="h-[18px] w-[18px]" aria-hidden="true" />
                ) : (
                  <MonitorUp className="h-[18px] w-[18px]" aria-hidden="true" />
                )}
              </button>
            </Tooltip>
          )}

          {/* Trocar fonte compartilhada */}
          {onReplaceScreenShare && isScreenSharing && (
            <Tooltip content="Trocar a tela, janela ou aba compartilhada">
              <button
                type="button"
                aria-label="Trocar fonte compartilhada"
                aria-busy={screenSharePicking || undefined}
                disabled={screenSharePicking}
                onClick={onReplaceScreenShare}
                className={cn(
                  circleBase,
                  'border-[#223449] bg-[#121d2b] text-[#e6f1f8] hover:border-[#06d6f0]/60 hover:text-[#06d6f0] disabled:opacity-50',
                )}
              >
                <RefreshCw className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            </Tooltip>
          )}

          {/* Alternar Chat / Painel lateral */}
          {onToggleChat && (
            <Tooltip content={chatOpen ? 'Ocultar painel lateral' : 'Mostrar Chat e Participantes'}>
              <button
                ref={chatToggleRef}
                type="button"
                aria-label={chatLabel}
                aria-expanded={chatOpen}
                aria-controls={chatPanelId}
                onClick={onToggleChat}
                className={cn(
                  circleBase,
                  chatOpen
                    ? 'border-[#06d6f0] bg-[#06d6f0]/15 text-[#06d6f0]'
                    : 'border-[#223449] bg-[#121d2b] text-[#e6f1f8] hover:border-[#06d6f0]/60 hover:text-[#06d6f0]',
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
          )}

          {/* Dispositivos / Configurações */}
          <Tooltip content="Dispositivos e PTT">
            <button
              type="button"
              aria-label="Escolher dispositivos"
              aria-haspopup="dialog"
              onClick={onOpenDevices}
              className={cn(
                circleBase,
                'border-[#223449] bg-[#121d2b] text-[#e6f1f8] hover:border-[#06d6f0]/60 hover:text-[#06d6f0]',
              )}
            >
              <Settings className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
          </Tooltip>

          {/* Minimizar para a bandeja (desktop) */}
          {onHideToTray && (
            <Tooltip content="Minimizar para a bandeja">
              <button
                type="button"
                aria-label="Minimizar para a bandeja"
                onClick={onHideToTray}
                className={cn(
                  circleBase,
                  'border-[#223449] bg-[#121d2b] text-[#9db2c7] hover:border-[#06d6f0]/60 hover:text-[#06d6f0]',
                )}
              >
                <Minimize2 className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            </Tooltip>
          )}

          {/* Botão vermelho distinto "Sair" */}
          <Tooltip content="Sair da sala">
            <button
              type="button"
              aria-label="Sair da sala"
              onClick={onLeave}
              className="ml-1.5 inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[#ef4444] px-5 text-xs font-bold text-white shadow-[0_0_16px_rgba(239,68,68,0.28)] transition-colors hover:bg-[#dc2626] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f87171] sm:h-11"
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
