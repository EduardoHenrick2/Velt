// client/src/components/auth/AuthShell.tsx
import { useId } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { motion } from 'framer-motion';
import { LoaderCircle, TriangleAlert } from 'lucide-react';
import { cn } from '../../lib/utils';

const inputClass =
  'w-full rounded-md border border-velt-border bg-velt-bg-primary px-3 py-2 text-base text-velt-text-primary ' +
  'placeholder:text-velt-text-muted transition-colors duration-150 focus:border-velt-accent ' +
  'aria-[invalid=true]:border-velt-error';

/** Moldura das telas de login e cadastro: logo, título, formulário e rodapé. */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-velt-bg-primary p-4">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: 'easeOut' }}
        className="velt-card flex w-full max-w-sm flex-col gap-6 p-6"
      >
        <header className="flex flex-col gap-1">
          <p className="text-2xl font-semibold tracking-tight" aria-hidden="true">
            Velt<span className="text-velt-accent">.</span>
          </p>
          <h1 className="text-xl font-semibold">{title}</h1>
          <p className="text-sm text-velt-text-secondary">{subtitle}</p>
        </header>
        {children}
        <footer className="text-center text-sm text-velt-text-secondary">{footer}</footer>
      </motion.div>
    </main>
  );
}

interface FieldProps extends Omit<ComponentProps<'input'>, 'id' | 'className'> {
  label: string;
  hint?: string;
  error?: string | null;
}

/** Campo de texto com rótulo, dica e erro ligados por aria. */
export function Field({ label, hint, error, ...inputProps }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const described = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm text-velt-text-secondary">
        {label}
      </label>
      <input
        id={id}
        className={inputClass}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        {...inputProps}
      />
      {hint && (
        <p id={hintId} className="text-xs text-velt-text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-xs text-velt-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** Erro do formulário (credenciais recusadas, servidor fora do ar...). */
export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-md border border-velt-error/30 bg-velt-error/10 px-3 py-2 text-sm text-velt-error"
    >
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {message}
    </p>
  );
}

export function SubmitButton({ busy, disabled = false, children }: { busy: boolean; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="submit"
      disabled={busy || disabled}
      className={cn('velt-btn-primary flex min-h-11 items-center justify-center gap-2', 'disabled:cursor-wait disabled:opacity-70')}
    >
      {busy && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}
