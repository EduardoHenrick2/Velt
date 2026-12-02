// client/src/components/layout/CallStatusBar.tsx
import { LoaderCircle, PhoneOff, Volume2 } from 'lucide-react';
import { Button } from '../ui/Button';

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
 * Painel da chamada na coluna de canais. A chamada continua enquanto o usuário
 * navega por outros canais e servidores; este painel mostra que ela segue de
 * pé, em que canal, a migração em andamento, e permite voltar a ela ou sair.
 */
export function CallStatusBar({ label, migratingTo, viewingCall, onReturn, onLeave }: CallStatusBarProps) {
  return (
    <section aria-label="Chamada de voz" className="flex shrink-0 flex-col gap-2 border-t border-velt-border px-3 py-2">
      <p role="status" aria-live="polite" className="flex items-center gap-2 font-mono text-xs text-velt-text-secondary">
        {migratingTo !== null ? (
          <>
            <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-velt-accent motion-reduce:animate-none" aria-hidden="true" />
            <span className="min-w-0 truncate">Migrando para {migratingTo}...</span>
          </>
        ) : (
          <>
            <Volume2 className="h-3.5 w-3.5 shrink-0 text-velt-success" aria-hidden="true" />
            <span className="text-velt-success">Voz conectada</span>
          </>
        )}
      </p>
      <p className="truncate text-sm text-velt-text-primary" title={label}>
        {label}
      </p>
      <div className="flex gap-2">
        {!viewingCall && (
          <Button size="sm" variant="secondary" className="flex-1" onClick={onReturn}>
            Voltar à chamada
          </Button>
        )}
        <Button
          size="sm"
          variant={viewingCall ? 'secondary' : 'ghost'}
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
