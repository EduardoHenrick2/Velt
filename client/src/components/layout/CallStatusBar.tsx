// client/src/components/layout/CallStatusBar.tsx
import { LoaderCircle, PhoneOff, Volume2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';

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
 * Painel da chamada na coluna de canais (v4).
 */
export function CallStatusBar({ label, migratingTo, viewingCall, onReturn, onLeave }: CallStatusBarProps) {
  return (
    <section
      aria-label="Chamada de voz"
      className="flex shrink-0 flex-col gap-2 border-t border-velt-live/30 bg-velt-live-soft/50 px-3 py-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <p role="status" aria-live="polite" className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-velt-text-secondary">
          {migratingTo !== null ? (
            <>
              <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-velt-accent motion-reduce:animate-none" aria-hidden="true" />
              <span className="truncate">Migrando para {migratingTo}...</span>
            </>
          ) : (
            <>
              <Volume2 className="h-3.5 w-3.5 shrink-0 text-velt-success" aria-hidden="true" />
              <span className="font-semibold text-velt-success">Voz conectada</span>
            </>
          )}
        </p>
        {migratingTo === null && (
          <Chip variant="live" size="sm" className="px-2 py-0 text-[10px]">
            AO VIVO
          </Chip>
        )}
      </div>
      <p className="truncate font-display text-sm font-semibold text-velt-text-primary" title={label}>
        {label}
      </p>
      <div className="flex gap-2">
        {!viewingCall && (
          <Button size="sm" variant="primary" shape="cut" className="flex-1" onClick={onReturn}>
            Voltar à chamada
          </Button>
        )}
        <Button
          size="sm"
          variant={viewingCall ? 'off' : 'ghost'}
          shape="cut"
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
