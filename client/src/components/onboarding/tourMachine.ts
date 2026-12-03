// Máquina de passos do tour de boas-vindas (T26). Módulo puro, sem React nem
// DOM, testado com node --test (tests/onboardingTour.test.ts).
//
// Persistência numa chave só de localStorage (`velt_onboarding_seen`):
//   ausente      → primeira visita, começa do passo 0
//   "step:N"     → tour em andamento (ex.: esperando a 1ª chamada para o passo 3)
//   "done"       → concluído ou pulado; não aparece mais (só pelo "Ver o tour de novo")

export const ONBOARDING_STORAGE_KEY = 'velt_onboarding_seen';

export type TourStatus = 'active' | 'done';

export interface TourState {
  status: TourStatus;
  /** Passo atual, 0-based. */
  index: number;
}

export type TourAction =
  | { type: 'next' }
  | { type: 'back' }
  | { type: 'skip' }
  | { type: 'replay' };

/** Lê o valor salvo. Valor estranho ou legado ("1", "true") conta como concluído. */
export function initialTourState(stored: string | null, total: number): TourState {
  if (stored === null || stored === '') return { status: 'active', index: 0 };
  const m = /^step:(\d+)$/.exec(stored);
  if (m) {
    const index = Number(m[1]);
    if (index >= 0 && index < total) return { status: 'active', index };
  }
  return { status: 'done', index: 0 };
}

export function tourReducer(state: TourState, action: TourAction, total: number): TourState {
  switch (action.type) {
    case 'replay':
      return { status: 'active', index: 0 };
    case 'skip':
      return { status: 'done', index: state.index };
    case 'next':
      if (state.status !== 'active') return state;
      return state.index + 1 >= total ? { status: 'done', index: state.index } : { status: 'active', index: state.index + 1 };
    case 'back':
      if (state.status !== 'active') return state;
      return { status: 'active', index: Math.max(0, state.index - 1) };
    default:
      return state;
  }
}

/** Valor a gravar em localStorage. */
export function storageValue(state: TourState): string {
  return state.status === 'done' ? 'done' : `step:${state.index}`;
}

/**
 * Como mostrar o passo atual:
 * - 'anchored': âncora visível → balão apontando para ela;
 * - 'centered': âncora fora da tela e o passo ainda faz sentido sem ela → balão no centro;
 * - 'deferred': passo que só faz sentido com a âncora (barra da chamada) → fica
 *   esperando, sem nada na tela, até a âncora aparecer (ex.: primeira chamada).
 */
export type StepPresentation = 'anchored' | 'centered' | 'deferred' | 'hidden';

export function stepPresentation(state: TourState, anchorVisible: boolean, deferWithoutAnchor: boolean): StepPresentation {
  if (state.status !== 'active') return 'hidden';
  if (anchorVisible) return 'anchored';
  return deferWithoutAnchor ? 'deferred' : 'centered';
}

/** Passos que esperam a âncora em vez de aparecer no centro. */
export const DEFERRED_STEP_IDS: ReadonlySet<string> = new Set(['call-controls']);

/** Seletor CSS da âncora de cada passo (data-tour nos componentes). Vários = o 1º visível. */
export const STEP_ANCHORS: Readonly<Record<string, string>> = {
  welcome: '[data-tour="create-server"]',
  // O botão "Entrar"/"Voltar" do RoomCard (aria-label "Entrar em {sala}" / "Voltar para {sala}").
  'join-voice': '[data-tour="voice-rooms"] button[aria-label^="Entrar em"], [data-tour="voice-rooms"] button[aria-label^="Voltar para"]',
  'call-controls': '[data-tour="call-controls"]',
};

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Placement {
  side: 'top' | 'bottom';
  top: number;
  left: number;
  /** Posição horizontal da seta dentro do balão (px a partir da esquerda). */
  arrowLeft: number;
}

/**
 * Posiciona o balão (largura `bubble.width`, altura `bubble.height`) perto da
 * âncora: embaixo se couber, senão em cima; centralizado na âncora e preso à
 * janela com `margin` de folga.
 */
export function placeBubble(
  anchor: Rect,
  bubble: { width: number; height: number },
  viewport: { width: number; height: number },
  gap = 12,
  margin = 8,
): Placement {
  const below = anchor.top + anchor.height + gap;
  const fitsBelow = below + bubble.height + margin <= viewport.height;
  const above = anchor.top - gap - bubble.height;
  const side: Placement['side'] = fitsBelow || above < margin ? 'bottom' : 'top';
  const rawTop = side === 'bottom' ? below : above;
  const top = Math.max(margin, Math.min(rawTop, viewport.height - bubble.height - margin));

  const center = anchor.left + anchor.width / 2;
  const maxLeft = Math.max(margin, viewport.width - bubble.width - margin);
  const left = Math.max(margin, Math.min(center - bubble.width / 2, maxLeft));
  const arrowLeft = Math.max(16, Math.min(center - left, bubble.width - 16));
  return { side, top, left, arrowLeft };
}
