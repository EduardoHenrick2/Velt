// client/src/components/onboarding/OnboardingTour.tsx
//
// Tour de boas-vindas em 3 passos (T26), sem dependência nova: balão próprio
// posicionado na âncora (data-tour="..."), framer-motion para a entrada.
// - Passo 1 → "Criar servidor" (ServerSidebar ou estado vazio do App).
// - Passo 2 → "Entrar" do primeiro RoomCard (hub ou início).
// - Passo 3 → barra de controles da chamada. Fora de chamada ele ESPERA (não
//   aparece) até a barra existir; os passos 1 e 2 sem âncora visível aparecem
//   no centro, porque o texto ainda ajuda sem apontar para nada.
// - Pular / Voltar / Próximo / Concluir; Esc = Pular; foco vai para o balão e
//   volta para onde estava ao fechar; some enquanto um diálogo modal estiver aberto.
// - Primeira visita e progresso em localStorage `velt_onboarding_seen` (try/catch:
//   modo privado/armazenamento bloqueado só faz o tour aparecer de novo).
// A lógica fica em tourMachine.ts (testada).
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useCallback, useEffect, useId, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle, X } from 'lucide-react';

import { ONBOARDING, ONBOARDING_STEPS, onboardingPrimaryAction, onboardingProgress } from '../../copy/onboarding';
import { cn } from '../../lib/utils';
import {
  DEFERRED_STEP_IDS,
  initialTourState,
  ONBOARDING_STORAGE_KEY,
  placeBubble,
  STEP_ANCHORS,
  stepPresentation,
  storageValue,
  tourReducer,
  type Rect,
  type TourAction,
  type TourState,
} from './tourMachine';

const TOTAL = ONBOARDING_STEPS.length;
const REPLAY_EVENT = 'velt:onboarding-replay';
const BUBBLE_MAX_WIDTH = 320;

function readStored(): string | null {
  try {
    return window.localStorage.getItem(ONBOARDING_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStored(value: string): void {
  try {
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, value);
  } catch {
    // Modo privado / armazenamento bloqueado: segue sem salvar.
  }
}

/** Reabre o tour do começo (botão "Ver o tour de novo"). */
export function requestOnboardingReplay(): void {
  writeStored('step:0');
  window.dispatchEvent(new Event(REPLAY_EVENT));
}

/** Botão "Ver o tour de novo" para pôr em qualquer lugar. */
export function ReplayTourButton({ className }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={requestOnboardingReplay}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-[#9db2c7] transition-colors duration-200 hover:bg-white/5 hover:text-velt-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-velt-accent motion-reduce:transition-none',
        className,
      )}
    >
      <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
      {ONBOARDING.replay}
    </button>
  );
}

function isShown(el: Element): boolean {
  if (el.closest('[hidden], [aria-hidden="true"], .invisible')) return false;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  return r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
}

function findAnchor(stepId: string): Element | null {
  const selector = STEP_ANCHORS[stepId];
  if (!selector) return null;
  for (const el of document.querySelectorAll(selector)) if (isShown(el)) return el;
  return null;
}

/** Outro diálogo modal aberto (criar servidor, configurações…): o tour sai da frente. */
function otherModalOpen(ownId: string): boolean {
  const modals = document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"]');
  for (const m of modals) if (m.id !== ownId) return true;
  return false;
}

function sameRect(a: Rect | null, b: Rect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

function reducer(state: TourState, action: TourAction): TourState {
  return tourReducer(state, action, TOTAL);
}

export function OnboardingTour() {
  const [state, dispatch] = useReducer(reducer, null, () => initialTourState(readStored(), TOTAL));
  const [anchorRect, setAnchorRect] = useState<Rect | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [bubbleSize, setBubbleSize] = useState({ width: BUBBLE_MAX_WIDTH, height: 180 });
  const bubbleRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const scrolledStepRef = useRef<number>(-1);
  const reduceMotion = useReducedMotion();
  const dialogId = useId();
  const bodyId = `${dialogId}-body`;

  const step = ONBOARDING_STEPS[state.index] ?? ONBOARDING_STEPS[0];
  const presentation = blocked ? 'hidden' : stepPresentation(state, anchorRect !== null, DEFERRED_STEP_IDS.has(step.id));
  const visible = presentation === 'anchored' || presentation === 'centered';

  // Salva o progresso a cada mudança.
  useEffect(() => {
    writeStored(storageValue(state));
  }, [state]);

  // "Ver o tour de novo".
  useEffect(() => {
    const onReplay = (): void => dispatch({ type: 'replay' });
    window.addEventListener(REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(REPLAY_EVENT, onReplay);
  }, []);

  // Acompanha a âncora: polling leve (a UI muda sem avisar: abrir chamada, trocar de tela)
  // + resize/scroll para o balão seguir a âncora.
  const measure = useCallback(() => {
    if (state.status !== 'active') return;
    setBlocked(otherModalOpen(dialogId));
    const el = findAnchor(step.id);
    const r = el?.getBoundingClientRect();
    const next = r ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
    setAnchorRect((prev) => (sameRect(prev, next) ? prev : next));
  }, [state.status, step.id, dialogId]);

  useEffect(() => {
    if (state.status !== 'active') return;
    measure();
    let frame = 0;
    const onChange = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const timer = window.setInterval(measure, 400);
    window.addEventListener('resize', onChange);
    window.addEventListener('scroll', onChange, true);
    return () => {
      window.clearInterval(timer);
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onChange);
      window.removeEventListener('scroll', onChange, true);
    };
  }, [state.status, measure]);

  // Traz a âncora para a vista uma vez por passo.
  useEffect(() => {
    if (presentation !== 'anchored' || scrolledStepRef.current === state.index) return;
    scrolledStepRef.current = state.index;
    findAnchor(step.id)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [presentation, state.index, step.id, reduceMotion]);

  // Tamanho real do balão para posicionar.
  useLayoutEffect(() => {
    if (!visible || !bubbleRef.current) return;
    const { offsetWidth, offsetHeight } = bubbleRef.current;
    setBubbleSize((prev) =>
      prev.width === offsetWidth && prev.height === offsetHeight ? prev : { width: offsetWidth, height: offsetHeight },
    );
  }, [visible, state.index, anchorRect]);

  // Foco: entra no balão quando ele aparece/muda de passo; volta ao sair.
  useEffect(() => {
    if (!visible) return;
    if (!restoreFocusRef.current) {
      const active = document.activeElement;
      restoreFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    }
    bubbleRef.current?.focus({ preventScroll: true });
  }, [visible, state.index]);

  useEffect(() => {
    if (visible) return;
    const el = restoreFocusRef.current;
    restoreFocusRef.current = null;
    const active = document.activeElement;
    const focusWasInTour = active === document.body || (active !== null && bubbleRef.current?.contains(active));
    if (el && document.contains(el) && focusWasInTour) el.focus({ preventScroll: true });
  }, [visible]);

  // Esc = Pular (não quando outro diálogo está com o foco).
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const active = document.activeElement;
      const inOtherDialog = active?.closest('[role="dialog"], [role="menu"], [role="listbox"]');
      if (inOtherDialog && inOtherDialog.id !== dialogId) return;
      e.preventDefault();
      dispatch({ type: 'skip' });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, dialogId]);

  if (typeof document === 'undefined') return null;

  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const width = Math.min(BUBBLE_MAX_WIDTH, viewport.width - 16);
  const placement =
    presentation === 'anchored' && anchorRect
      ? placeBubble(anchorRect, { width, height: bubbleSize.height }, viewport)
      : null;
  const stepNumber = state.index + 1;
  const isLast = stepNumber >= TOTAL;
  const fromY = placement?.side === 'top' ? 6 : -6;

  return createPortal(
    <AnimatePresence>
      {visible && (
        <motion.div
          key="velt-tour"
          className="pointer-events-none fixed inset-0 z-[60]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.2, ease: 'easeOut' }}
        >
          {/* Destaque da âncora (não bloqueia cliques: dá para seguir a dica na hora). */}
          {placement && anchorRect ? (
            <div
              aria-hidden="true"
              className="absolute rounded-xl ring-2 ring-[#06d6f0] transition-all duration-200 ease-out motion-reduce:transition-none"
              style={{
                top: anchorRect.top - 4,
                left: anchorRect.left - 4,
                width: anchorRect.width + 8,
                height: anchorRect.height + 8,
                boxShadow: '0 0 0 9999px rgba(3, 7, 12, 0.45), 0 0 18px rgba(6, 214, 240, 0.45)',
              }}
            />
          ) : (
            <div aria-hidden="true" className="absolute inset-0 bg-[#03070c]/50" />
          )}

          <motion.div
            ref={bubbleRef}
            id={dialogId}
            key={step.id}
            role="dialog"
            aria-modal="false"
            aria-label={`${ONBOARDING.dialogLabel}: ${step.title}`}
            aria-describedby={bodyId}
            tabIndex={-1}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: fromY, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: reduceMotion ? 0 : 0.2, ease: 'easeOut' }}
            className={cn(
              'pointer-events-auto absolute rounded-2xl border border-[#06d6f0]/50 bg-[#0c131d] p-4 text-left shadow-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06d6f0]',
            )}
            style={
              placement
                ? { top: placement.top, left: placement.left, width }
                : { top: '50%', left: '50%', width, marginLeft: -width / 2, marginTop: -bubbleSize.height / 2 }
            }
          >
            {placement && (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute h-3 w-3 rotate-45 border-[#06d6f0]/50 bg-[#0c131d]',
                  placement.side === 'bottom' ? '-top-1.5 border-l border-t' : '-bottom-1.5 border-b border-r',
                )}
                style={{ left: placement.arrowLeft - 6 }}
              />
            )}

            <div className="flex items-start justify-between gap-3">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[#06d6f0]">
                {onboardingProgress(stepNumber, TOTAL)}
              </p>
              <button
                type="button"
                onClick={() => dispatch({ type: 'skip' })}
                aria-label={ONBOARDING.skip}
                className="-mr-1 -mt-1 rounded-md p-1 text-[#9db2c7] transition-colors hover:bg-white/5 hover:text-[#e6f1f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06d6f0]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <h2 className="mt-1 text-base font-bold text-[#e6f1f8]">
              {step.title}
            </h2>
            <p id={bodyId} className="mt-1 text-sm leading-relaxed text-[#c7d6e4]">
              {step.body}
            </p>

            {/* Pontos de progresso */}
            <div className="mt-3 flex items-center gap-1.5" aria-hidden="true">
              {ONBOARDING_STEPS.map((s, i) => (
                <span
                  key={s.id}
                  className={cn('h-1.5 rounded-full transition-all duration-200', i === state.index ? 'w-5 bg-[#06d6f0]' : 'w-1.5 bg-[#2a3d52]')}
                />
              ))}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => dispatch({ type: 'skip' })}
                className="rounded-lg px-2 py-1.5 text-xs font-medium text-[#9db2c7] transition-colors hover:text-[#e6f1f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06d6f0]"
              >
                {ONBOARDING.skip}
              </button>
              <div className="flex items-center gap-2">
                {state.index > 0 && (
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'back' })}
                    className="rounded-lg border border-[#223449] bg-[#121d2b] px-3 py-1.5 text-xs font-semibold text-[#e6f1f8] transition-colors hover:border-[#06d6f0]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06d6f0]"
                  >
                    {ONBOARDING.back}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'next' })}
                  className="rounded-lg bg-[#06d6f0] px-3.5 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06d6f0] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0c131d]"
                >
                  {onboardingPrimaryAction(stepNumber, TOTAL)}
                  {isLast ? null : <span className="sr-only">: {ONBOARDING_STEPS[state.index + 1]?.title}</span>}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
