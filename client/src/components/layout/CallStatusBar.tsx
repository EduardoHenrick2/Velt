// client/src/components/layout/CallStatusBar.tsx
import { LoaderCircle, PhoneOff, Volume2 } from 'lucide-react';
import { Badge, Button } from '../../ui';

export interface CallStatusBarProps {
  /** "Servidor / canal" da chamada. */
  label: string;
  /** Nome do canal para onde a chamada está migrando; null = sem troca em andamento. */
  migratingTo: string | null;
  /** A tela da chamada está visível agora? Se não, mostra "Voltar à chamada". */
  viewingCall: boolean;
  onReturn: () => void;
  onLeave: () => void;
}

/**
 * Painel compacto da chamada ativa em segundo plano ou na barra lateral.
 */
export function CallStatusBar({ label, migratingTo, viewingCall, onReturn, onLeave }: CallStatusBarProps) {
  return (
    <section
      aria-label="Chamada de voz"
      className="flex shrink-0 flex-col gap-2.5 border-t border-[var(--ds-border)] bg-[#0a111a]/95 px-3.5 py-3 text-[var(--ds-text)]"
    >
      <div className="flex items-center justify-between gap-2">
        <p role="status" aria-live="polite" className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-[var(--ds-text-muted)]">
          {migratingTo !== null ? (
            <>
              <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--ds-primary)] motion-reduce:animate-none" aria-hidden="true" />
              <span className="truncate">Migrando para {migratingTo}...</span>
            </>
          ) : (
            <>
              <Volume2 className="h-3.5 w-3.5 shrink-0 text-[var(--ds-success)]" aria-hidden="true" />
              <span className="font-semibold text-[var(--ds-success)]">Voz conectada</span>
            </>
          )}
        </p>
        {migratingTo === null && (
          <Badge variant="warning" className="font-mono text-[10px]">
            AO VIVO
          </Badge>
        )}
      </div>

      <p className="truncate text-sm font-semibold text-[var(--ds-text)]" title={label}>
        {label}
      </p>

      <div className="flex flex-wrap gap-2">
        {!viewingCall && (
          <Button
            size="sm"
            variant="primary"
            className="flex-1"
            onClick={onReturn}
          >
            Voltar à chamada
          </Button>
        )}
        <Button
          size="sm"
          variant="danger"
          className={viewingCall ? 'flex-1' : undefined}
          onClick={onLeave}
          aria-label="Sair da chamada de voz"
        >
          <PhoneOff className="h-4 w-4" aria-hidden="true" />
          Sair
        </Button>
      </div>
    </section>
  );
}
