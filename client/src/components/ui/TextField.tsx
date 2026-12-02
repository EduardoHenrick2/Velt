// client/src/components/ui/TextField.tsx
import { useId } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { CircleAlert } from 'lucide-react';

import { joinIds } from '../../lib/a11y';
import { cn } from '../../lib/utils';

export interface TextFieldProps extends Omit<ComponentProps<'input'>, 'aria-invalid' | 'size'> {
  /** Rótulo sempre visível, acima do campo (placeholder não substitui rótulo). */
  label: ReactNode;
  /** Ajuda fixa abaixo do campo (ex.: "3 a 20 caracteres"). */
  hint?: ReactNode;
  /** Mensagem de erro. Presente = campo inválido (borda, ícone e texto). */
  error?: ReactNode;
  /** Ação à direita dentro do campo (ex.: botão "Mostrar" da senha). */
  endAdornment?: ReactNode;
  /** Classes do bloco inteiro (rótulo + campo + ajuda). */
  className?: string;
  /** Classes só do <input>. */
  inputClassName?: string;
}

/**
 * Campo de texto v4: retângulo simples (sem corte), 44 px, borda #6B7280.
 * Dica e erro ficam ligados ao input por aria-describedby; o erro também marca
 * aria-invalid. Quem controla o formulário leva o foco ao primeiro erro.
 *
 * @example
 * <TextField label="E-mail" type="email" autoComplete="email" error={erro} />
 */
export function TextField({
  label,
  hint,
  error,
  endAdornment,
  id: idProp,
  className,
  inputClassName,
  'aria-describedby': describedByProp,
  ...inputProps
}: TextFieldProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const invalid = error != null && error !== false && error !== '';

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-velt-support font-semibold text-velt-text-primary">
        {label}
      </label>
      <div
        className={cn(
          'flex h-control items-center rounded-sm border bg-velt-bg-primary transition-colors duration-150',
          'focus-within:border-velt-accent',
          invalid ? 'border-velt-error' : 'border-velt-text-muted',
        )}
      >
        <input
          id={id}
          aria-invalid={invalid || undefined}
          aria-describedby={joinIds(describedByProp, hint ? hintId : undefined, invalid ? errorId : undefined)}
          className={cn(
            'h-full min-w-0 flex-1 rounded-sm bg-transparent px-3 text-velt-body text-velt-text-primary',
            'placeholder:text-velt-text-secondary disabled:cursor-not-allowed disabled:opacity-50',
            inputClassName,
          )}
          {...inputProps}
        />
        {endAdornment && <div className="flex shrink-0 items-center pr-1.5">{endAdornment}</div>}
      </div>
      {hint && (
        <p id={hintId} className="text-xs text-velt-text-secondary">
          {hint}
        </p>
      )}
      {invalid && (
        <p id={errorId} className="flex items-start gap-1.5 text-xs text-velt-error">
          <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
