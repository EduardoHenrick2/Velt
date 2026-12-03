import { useId } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { CircleAlert, Loader2 } from 'lucide-react';

import { joinIds } from '../lib/a11y';
import { cn } from '../lib/utils';

export interface InputProps extends Omit<ComponentProps<'input'>, 'aria-invalid' | 'size'> {
  /** Rótulo sempre visível acima do campo. */
  label?: ReactNode;
  /** Texto auxiliar exibido abaixo do campo. */
  hint?: ReactNode;
  /** Mensagem de erro; quando presente, aplica estado inválido e `aria-invalid`. */
  error?: ReactNode;
  /** Exibe indicador de carregamento e bloqueia edição durante validação. */
  loading?: boolean;
  /** Elemento opcional à direita dentro do campo. */
  endAdornment?: ReactNode;
  /** Classes do container externo. */
  className?: string;
  /** Classes aplicadas diretamente ao `<input>`. */
  inputClassName?: string;
}

/**
 * Campo de entrada de texto acessível do Design System.
 * Suporta estados hover, focus-within, disabled, loading e active, e largura >= 320px (`min-w-0`).
 */
export function Input({
  label,
  hint,
  error,
  loading = false,
  disabled,
  endAdornment,
  id: idProp,
  className,
  inputClassName,
  'aria-describedby': describedByProp,
  ...inputProps
}: InputProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const invalid = error != null && error !== false && error !== '';
  const isDisabled = Boolean(disabled || loading);

  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {label && (
        <label htmlFor={id} className="text-sm font-semibold text-[var(--ds-text)]">
          {label}
        </label>
      )}
      <div
        data-loading={loading ? 'true' : undefined}
        className={cn(
          'flex h-11 min-h-[44px] min-w-0 items-center rounded-[var(--ds-radius-md)] border bg-[var(--ds-bg)] transition-colors duration-150',
          'hover:border-[var(--ds-text-muted)]',
          'focus-within:border-[var(--ds-primary)] focus-within:ring-2 focus-within:ring-[var(--ds-primary)]/30',
          invalid ? 'border-[var(--ds-danger)]' : 'border-[var(--ds-border)]',
          isDisabled && 'cursor-not-allowed opacity-60',
        )}
      >
        <input
          id={id}
          disabled={isDisabled}
          aria-invalid={invalid || undefined}
          aria-busy={loading || undefined}
          aria-describedby={joinIds(describedByProp, hint ? hintId : undefined, invalid ? errorId : undefined)}
          className={cn(
            'h-full min-w-0 flex-1 rounded-[var(--ds-radius-md)] bg-transparent px-3 text-sm text-[var(--ds-text)]',
            'placeholder:text-[var(--ds-text-muted)] focus:outline-none disabled:cursor-not-allowed',
            inputClassName,
          )}
          {...inputProps}
        />
        {(loading || endAdornment) && (
          <div className="flex shrink-0 items-center gap-1 pr-2">
            {loading && <Loader2 className="h-4 w-4 animate-spin text-[var(--ds-primary)]" aria-hidden="true" />}
            {endAdornment}
          </div>
        )}
      </div>
      {hint && (
        <p id={hintId} className="text-xs text-[var(--ds-text-muted)]">
          {hint}
        </p>
      )}
      {invalid && (
        <p id={errorId} className="flex items-start gap-1.5 text-xs text-[var(--ds-danger)]">
          <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
