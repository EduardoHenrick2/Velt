// Barra de controles da chamada (T17/T18): o que fica visível, o que vai para o
// menu "Mais opções" e como o teclado anda nesse menu. Sem React nem DOM, para ser
// testado com node --test (o teste resolve o import relativo de copy/ com registerHooks).
import { LABELS } from '../copy/labels';

/** Controles da barra. */
export type CallControlId =
  | 'mic'
  | 'pttTalk'
  | 'camera'
  | 'screen'
  | 'chat'
  | 'more'
  | 'leave'
  | 'pttMode'
  | 'screenSwitch'
  | 'devices'
  | 'tray';

export interface CallControlsContext {
  /** Compartilhamento de tela suportado (no celular não é). */
  canShareScreen: boolean;
  isScreenSharing: boolean;
  /** Push-to-Talk disponível. */
  hasPtt: boolean;
  /** Modo PTT ligado: o botão de transmitir precisa ficar à mão. */
  pttOn: boolean;
  /** "Minimizar para a bandeja" (só desktop). */
  canHideToTray: boolean;
  /** Painel de chat/participantes disponível. */
  hasChat: boolean;
}

export interface CallControlsLayout {
  /** Visíveis na barra, na ordem. "Sair" é sempre o último. */
  primary: CallControlId[];
  /** Dentro do menu "Mais opções", na ordem. */
  overflow: CallControlId[];
}

/**
 * Visíveis: Microfone, Câmera, Tela, Chat e Sair. O chat fica fora do menu
 * porque carrega o contador de mensagens não lidas e é o único caminho para o
 * painel de participantes; escondido no "⋯", o aviso de mensagem nova sumiria.
 * O botão "Falar" do PTT também fica visível quando o modo está ligado: é um
 * controle de segurar, não uma configuração.
 * Vão para o menu: ligar/desligar PTT, trocar o que está sendo compartilhado,
 * dispositivos e bandeja. O "⋯" só aparece se tiver algo dentro.
 */
export function layoutCallControls(ctx: CallControlsContext): CallControlsLayout {
  const overflow: CallControlId[] = [];
  if (ctx.hasPtt) overflow.push('pttMode');
  if (ctx.canShareScreen && ctx.isScreenSharing) overflow.push('screenSwitch');
  overflow.push('devices');
  if (ctx.canHideToTray) overflow.push('tray');

  const primary: CallControlId[] = ['mic'];
  if (ctx.hasPtt && ctx.pttOn) primary.push('pttTalk');
  primary.push('camera');
  if (ctx.canShareScreen) primary.push('screen');
  if (ctx.hasChat) primary.push('chat');
  if (overflow.length > 0) primary.push('more');
  primary.push('leave');

  return { primary, overflow };
}

/** Resultado de uma tecla no menu: foco em outro item, fechar, ou nada a fazer. */
export type MenuKeyResult =
  | { type: 'focus'; index: number }
  | { type: 'close'; returnFocus: boolean }
  | { type: 'none' };

function step(from: number, dir: 1 | -1, disabled: readonly boolean[]): number {
  const n = disabled.length;
  for (let k = 1; k <= n; k++) {
    const i = (((from + dir * k) % n) + n) % n;
    if (!disabled[i]) return i;
  }
  return from;
}

function firstEnabled(disabled: readonly boolean[]): number {
  const i = disabled.findIndex((d) => !d);
  return i < 0 ? 0 : i;
}

function lastEnabled(disabled: readonly boolean[]): number {
  for (let i = disabled.length - 1; i >= 0; i--) if (!disabled[i]) return i;
  return Math.max(0, disabled.length - 1);
}

/**
 * Navegação de teclado do menu (padrão WAI-ARIA "menu button"):
 * setas andam em ciclo pulando itens desativados, Home/End vão às pontas,
 * Esc fecha e devolve o foco ao botão "⋯", Tab fecha sem prender o foco.
 * `current` = item focado agora (-1 = nenhum). Enter/Espaço ficam com o
 * próprio <button> do item (clique nativo).
 */
export function menuKeyAction(key: string, current: number, disabled: readonly boolean[]): MenuKeyResult {
  if (key === 'Escape') return { type: 'close', returnFocus: true };
  if (key === 'Tab') return { type: 'close', returnFocus: false };
  if (disabled.length === 0) return { type: 'none' };
  switch (key) {
    case 'ArrowDown':
      return { type: 'focus', index: current < 0 ? firstEnabled(disabled) : step(current, 1, disabled) };
    case 'ArrowUp':
      return { type: 'focus', index: current < 0 ? lastEnabled(disabled) : step(current, -1, disabled) };
    case 'Home':
      return { type: 'focus', index: firstEnabled(disabled) };
    case 'End':
      return { type: 'focus', index: lastEnabled(disabled) };
    default:
      return { type: 'none' };
  }
}

/**
 * Tecla no botão "⋯" fechado: Enter/Espaço/↓ abrem com foco no 1º item,
 * ↑ abre com foco no último. null = a tecla não abre o menu.
 */
export function triggerKeyOpensAt(key: string, disabled: readonly boolean[]): number | null {
  if (key === 'Enter' || key === ' ' || key === 'ArrowDown') return firstEnabled(disabled);
  if (key === 'ArrowUp') return lastEnabled(disabled);
  return null;
}

// --- Badge "MUTADO" (T18) ---------------------------------------------------

/**
 * Cores do badge: fundo sólido (sem transparência) para o contraste não depender
 * do que está atrás. Branco sobre #b91c1c = 6,47:1 (AA texto normal ≥ 4,5:1),
 * travado em tests/callControls.test.ts com lib/contrast.ts. Sem import aqui
 * para o módulo continuar folha (node --test não resolve import sem extensão).
 */
export const MUTED_BADGE = {
  background: '#b91c1c',
  text: '#ffffff',
  /** Tamanho mínimo do texto em px (text-xs). */
  fontSizePx: 12,
} as const;

/** Texto do badge ao lado do mic: microfone sumido tem prioridade sobre mutado. */
export function micBadgeText(isMuted: boolean, micUnavailable: boolean): string | null {
  if (micUnavailable) return LABELS.micBadgeUnavailable;
  if (isMuted) return LABELS.micBadgeMuted;
  return null;
}
