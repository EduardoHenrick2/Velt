// client/src/components/MoreMenu.tsx
//
// Menu "Mais opções" (⋯) da barra da chamada (T17), no padrão WAI-ARIA "menu button":
// - Enter/Espaço/↓ no botão abrem com foco no 1º item; ↑ abre no último.
// - Setas andam em ciclo (pulando desativados), Home/End vão às pontas.
// - Esc fecha e devolve o foco ao botão; Tab ou clique fora fecham.
// A lógica de teclado mora em lib/callControls.ts (testada sem DOM).
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { Check, MoreHorizontal } from 'lucide-react';

import { cn } from '../lib/utils';
import { menuKeyAction, menuLeft, triggerKeyOpensAt } from '../lib/callControls';
import { Tooltip } from '../ui';

export interface MoreMenuItem {
  id: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  /** Item de liga/desliga (role="menuitemcheckbox"). */
  checked?: boolean;
  /** Abre um diálogo: o foco vai para ele, não volta ao ⋯. */
  opensDialog?: boolean;
  /** Atalho mostrado à direita (ex.: tecla do PTT). */
  hint?: string;
}

export interface MoreMenuProps {
  /** Texto do botão (tooltip + aria-label). */
  label: string;
  /** Texto curto visível embaixo do ícone (opcional). */
  caption?: string;
  items: MoreMenuItem[];
  buttonClassName?: string;
  captionClassName?: string;
}

const MENU_WIDTH = 256;

export function MoreMenu({ label, caption, items, buttonClassName, captionClassName }: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  const [focusIndex, setFocusIndex] = useState(-1);
  // Menu em posição fixa, preso à janela (em 320 px o ⋯ fica no meio e o menu sairia pela esquerda).
  const [menuPos, setMenuPos] = useState<{ left: number; bottom: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const reduceMotion = useReducedMotion();
  const disabled = items.map((i) => Boolean(i.disabled));

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setFocusIndex(-1);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  const openAt = (index: number): void => {
    setOpen(true);
    setFocusIndex(index);
  };

  useEffect(() => {
    if (!open) return;
    const place = (): void => {
      const r = triggerRef.current?.getBoundingClientRect();
      if (!r) return;
      setMenuPos({ left: menuLeft(r.right, MENU_WIDTH, window.innerWidth), bottom: window.innerHeight - r.top + 10 });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  // Foca o item ativo quando o menu abre ou o índice muda.
  useEffect(() => {
    if (open && focusIndex >= 0) itemRefs.current[focusIndex]?.focus();
  }, [open, focusIndex]);

  // Clique fora fecha (sem roubar o foco de onde a pessoa clicou).
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent): void => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [open, close]);

  const onTriggerKeyDown = (e: KeyboardEvent<HTMLButtonElement>): void => {
    if (open) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      }
      return;
    }
    const at = triggerKeyOpensAt(e.key, disabled);
    if (at === null) return;
    e.preventDefault();
    openAt(at);
  };

  const onMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const result = menuKeyAction(e.key, focusIndex, disabled);
    if (result.type === 'none') return;
    if (result.type === 'close') {
      // Tab segue o fluxo normal da página; Esc não pode vazar (ex.: fechar o painel lateral).
      if (result.returnFocus) {
        e.preventDefault();
        e.stopPropagation();
      }
      close(result.returnFocus);
      return;
    }
    e.preventDefault();
    setFocusIndex(result.index);
  };

  const select = (item: MoreMenuItem): void => {
    if (item.disabled) return;
    close(!item.opensDialog);
    item.onSelect();
  };

  return (
    <div className="relative flex flex-col items-center">
      <Tooltip content={label}>
        <button
          ref={triggerRef}
          type="button"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          onClick={() => (open ? close(false) : openAt(0))}
          onKeyDown={onTriggerKeyDown}
          className={cn(buttonClassName, open && 'border-[var(--ds-primary)] text-[var(--ds-primary)]')}
        >
          <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>
      </Tooltip>
      {caption && (
        <span aria-hidden="true" className={captionClassName}>
          {caption}
        </span>
      )}

      <AnimatePresence>
        {open && (
          <motion.div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={label}
            onKeyDown={onMenuKeyDown}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
            transition={{ duration: reduceMotion ? 0 : 0.2, ease: 'easeOut' }}
            style={menuPos ? { left: menuPos.left, bottom: menuPos.bottom } : { visibility: 'hidden' }}
            className="fixed z-50 w-64 max-w-[calc(100vw-1rem)] rounded-[var(--ds-radius-lg)] border border-[var(--ds-border)] bg-[var(--ds-surface)] p-1 shadow-2xl"
          >
            {items.map((item, i) => {
              const isCheckbox = item.checked !== undefined;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    itemRefs.current[i] = el;
                  }}
                  type="button"
                  role={isCheckbox ? 'menuitemcheckbox' : 'menuitem'}
                  aria-checked={isCheckbox ? item.checked : undefined}
                  aria-disabled={item.disabled || undefined}
                  aria-haspopup={item.opensDialog ? 'dialog' : undefined}
                  tabIndex={i === focusIndex ? 0 : -1}
                  onClick={() => select(item)}
                  onFocus={() => setFocusIndex(i)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-[#e6f1f8] transition-colors duration-200 ease-out motion-reduce:transition-none',
                    'hover:bg-white/5 focus-visible:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06d6f0]',
                    item.disabled && 'cursor-not-allowed opacity-50',
                  )}
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[#9db2c7]" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1">{item.label}</span>
                  {item.hint && (
                    <kbd className="rounded border border-[#223449] bg-[#070b10] px-1 font-mono text-[10px] text-[#9db2c7]">
                      {item.hint}
                    </kbd>
                  )}
                  {isCheckbox && (
                    <Check
                      className={cn('h-4 w-4 shrink-0 text-[#06d6f0]', !item.checked && 'invisible')}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
