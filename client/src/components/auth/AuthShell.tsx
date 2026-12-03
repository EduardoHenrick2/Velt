// client/src/components/auth/AuthShell.tsx
import { useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { motion } from 'framer-motion';
import { TriangleAlert } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Badge, Button, Card, Input } from '../../ui';
import { VeltLogo } from '../ui/VeltLogo';
import { LegalModal } from './LegalModal';
import type { LegalDoc } from './LegalModal';

const BRAND_BAR_HEIGHTS = [30, 52, 40, 78, 96, 64, 110, 84, 50, 92, 70, 44, 60, 34, 22];

function LegalFooterLinks({
  onOpenDoc,
  className,
}: {
  onOpenDoc: (doc: Exclude<LegalDoc, null>) => void;
  className?: string;
}) {
  return (
    <div className={cn('flex items-center gap-1.5 font-mono text-xs text-[var(--ds-text-muted)]', className)}>
      <button
        type="button"
        onClick={() => onOpenDoc('terms')}
        className="cursor-pointer underline-offset-2 transition-colors hover:text-[var(--ds-primary)] hover:underline"
      >
        Termos
      </button>
      <span aria-hidden="true">·</span>
      <button
        type="button"
        onClick={() => onOpenDoc('privacy')}
        className="cursor-pointer underline-offset-2 transition-colors hover:text-[var(--ds-primary)] hover:underline"
      >
        Privacidade
      </button>
      <span aria-hidden="true">·</span>
      <span>Velt</span>
    </div>
  );
}

/** Painel de marca lateral da Tela 1 (v4): logo, medidor animado e assinatura. */
function BrandPanel({ onOpenDoc }: { onOpenDoc: (doc: Exclude<LegalDoc, null>) => void }) {
  return (
    <aside
      aria-label="Identidade Velt"
      className="hidden flex-col justify-between border-r border-[var(--ds-border)] bg-gradient-to-br from-[var(--ds-bg)] to-[var(--ds-surface)] p-8 lg:flex"
    >
      <div className="flex items-center gap-3">
        <VeltLogo size={42} decorative />
        <span className="font-display text-2xl font-bold tracking-[0.16em] text-[var(--ds-text)]">VELT</span>
      </div>

      <div className="my-8 flex flex-col gap-4">
        <div className="flex h-[110px] items-end gap-[3px]" aria-hidden="true">
          {BRAND_BAR_HEIGHTS.map((height, idx) => (
            <span
              key={idx}
              className="velt-brand-bar block w-2.5 rounded-[1px] bg-[var(--ds-primary)]"
              style={{ height: `${height}px`, animationDelay: `${(idx * 0.17).toFixed(2)}s` }}
            />
          ))}
        </div>

        <h2 className="font-display text-velt-screen font-bold leading-[1.1] text-[var(--ds-text)]">
          Sua sala.
          <br />
          <span className="text-[var(--ds-primary)]">Seu sinal.</span>
        </h2>
        <p className="max-w-xs text-velt-body text-[var(--ds-text-muted)]">
          Voz e vídeo de baixa latência entre quem você escolhe.
        </p>
      </div>

      <LegalFooterLinks onOpenDoc={onOpenDoc} />
    </aside>
  );
}

/** Moldura das telas de login, cadastro e convite (v4). */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
  compact = false,
  headerBadge,
  termsVersion = null,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
  /** Layout centralizado (usado em /entrar e /invite/:code). */
  compact?: boolean;
  /** Etiqueta mono opcional exibida no topo compacto (ex.: link do convite). */
  headerBadge?: ReactNode;
  /** Versão vigente dos termos (quando já carregada pela página). */
  termsVersion?: string | null;
}) {
  const [openLegalDoc, setOpenLegalDoc] = useState<LegalDoc>(null);

  if (compact) {
    return (
      <div className="velt-ambient flex min-h-dvh flex-col">
        <header className="ds-safe-header flex min-h-14 shrink-0 items-center justify-between border-b border-[var(--ds-border)] bg-[var(--ds-surface)]/90 px-4 backdrop-blur">
          <div className="flex items-center gap-2.5">
            <VeltLogo size={30} decorative />
            <span className="font-display text-lg font-bold tracking-[0.12em] text-[var(--ds-text)]">VELT</span>
          </div>
          {headerBadge}
        </header>
        <main className="flex flex-1 items-center justify-center p-4 sm:p-6">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
            className="w-full max-w-md"
          >
            <Card padding="lg" className="flex flex-col gap-5 shadow-2xl">
              <header className="flex flex-col gap-1">
                <h1 className="font-display text-velt-card text-[var(--ds-text)]">{title}</h1>
                <p className="text-velt-support text-[var(--ds-text-muted)]">{subtitle}</p>
              </header>
              {children}
              {footer && <footer className="text-center text-velt-support text-[var(--ds-text-muted)]">{footer}</footer>}
              <LegalFooterLinks onOpenDoc={setOpenLegalDoc} className="justify-center" />
            </Card>
          </motion.div>
        </main>
        <LegalModal doc={openLegalDoc} version={termsVersion} onClose={() => setOpenLegalDoc(null)} />
      </div>
    );
  }

  return (
    <div className="velt-ambient flex min-h-dvh items-center justify-center p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: 'easeOut' }}
        className="w-full max-w-[440px] lg:max-w-[960px]"
      >
        <Card
          padding="none"
          className="grid w-full overflow-hidden shadow-2xl lg:min-h-[580px] lg:grid-cols-[44%_1fr]"
        >
          <BrandPanel onOpenDoc={setOpenLegalDoc} />
          <main className="flex items-center justify-center p-6 sm:p-8 lg:p-10">
            <div className="flex w-full max-w-[360px] flex-col gap-5">
              <div className="flex items-center gap-2.5 lg:hidden">
                <VeltLogo size={34} decorative />
                <span className="font-display text-xl font-bold tracking-[0.14em] text-[var(--ds-text)]">VELT</span>
              </div>
              <header className="flex flex-col gap-1">
                <h1 className="font-display text-[26px] font-bold leading-tight text-[var(--ds-text)]">{title}</h1>
                <p className="text-velt-support text-[var(--ds-text-muted)]">{subtitle}</p>
              </header>
              {children}
              {footer && <footer className="text-center text-velt-support text-[var(--ds-text-muted)]">{footer}</footer>}
              <LegalFooterLinks onOpenDoc={setOpenLegalDoc} className="justify-center lg:hidden" />
            </div>
          </main>
        </Card>
      </motion.div>
      <LegalModal doc={openLegalDoc} version={termsVersion} onClose={() => setOpenLegalDoc(null)} />
    </div>
  );
}

interface FieldProps extends Omit<ComponentProps<'input'>, 'id' | 'className' | 'size'> {
  label: string;
  hint?: string;
  error?: string | null;
  endAdornment?: ReactNode;
  /** Para campos de senha: mostra botão "Mostrar / Ocultar". */
  passwordToggle?: boolean;
}

/** Campo de texto v4 com rótulo, dica, erro e alternância opcional de senha. */
export function Field({ label, hint, error, endAdornment, passwordToggle = false, type, ...inputProps }: FieldProps) {
  const [revealed, setRevealed] = useState(false);
  const resolvedType = passwordToggle ? (revealed ? 'text' : 'password') : type;
  const adornment = passwordToggle ? (
    <button
      type="button"
      onClick={() => setRevealed((v) => !v)}
      aria-pressed={revealed}
      className="rounded-[var(--ds-radius-sm)] px-2 py-1 text-xs font-semibold text-[var(--ds-text-muted)] transition-colors hover:text-[var(--ds-primary)]"
    >
      {revealed ? 'Ocultar' : 'Mostrar'}
    </button>
  ) : (
    endAdornment
  );

  return (
    <Input
      label={label}
      hint={hint}
      error={error}
      type={resolvedType}
      endAdornment={adornment}
      {...inputProps}
    />
  );
}

/** Botão tracejado reservado ao login com Google (Tela 1 · v4). */
export function GooglePlaceholderButton({ label, compact = false }: { label: string; compact?: boolean }) {
  return (
    <button
      type="button"
      aria-disabled="true"
      onClick={(e) => e.preventDefault()}
      className={cn(
        'flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-[var(--ds-radius-md)] border border-dashed border-[var(--ds-border)] bg-[var(--ds-bg)]/80 text-[var(--ds-text-muted)]',
        compact ? 'min-h-[36px] px-3 text-velt-support font-semibold' : 'min-h-[44px] px-4 text-velt-body font-semibold',
      )}
    >
      <span>{label}</span>
      <Badge variant="neutral">Em breve</Badge>
    </button>
  );
}

/** Erro do formulário (credenciais recusadas, servidor fora do ar...). */
export function FormError({ message, action }: { message: string | null; action?: ReactNode }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-[var(--ds-radius-md)] border border-[var(--ds-danger)]/40 bg-[var(--ds-danger-soft)] px-3 py-2 text-sm text-[var(--ds-danger)]"
    >
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="flex-1">{message}</span>
      {action}
    </div>
  );
}

export function SubmitButton({ busy, disabled = false, children }: { busy: boolean; disabled?: boolean; children: ReactNode }) {
  return (
    <Button
      type="submit"
      variant="primary"
      size="md"
      loading={busy}
      disabled={disabled}
      className="w-full"
    >
      {children}
    </Button>
  );
}
