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
 * Painel compacto da chamada ativa em segundo plano ou na barra lateral.
 */
export function CallStatusBar({ label, migratingTo, viewingCall, onReturn, onLeave }: CallStatusBarProps) {
  return (
    <section
      aria-label="Chamada de voz"
      className="flex shrink-0 flex-col gap-2.5 border-t border-[#192b3d] bg-[#0a111a]/95 px-3.5 py-3 text-[#e6f1f8]"
    >
      <div className="flex items-center justify-between gap-2">
        <p role="status" aria-live="polite" className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-[#9db2c7]">
          {migratingTo !== null ? (
            <>
              <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-[#06d6f0] motion-reduce:animate-none" aria-hidden="true" />
              <span className="truncate">Migrando para {migratingTo}...</span>
            </>
          ) : (
            <>
              <Volume2 className="h-3.5 w-3.5 shrink-0 text-[#4ade80]" aria-hidden="true" />
              <span className="font-semibold text-[#4ade80]">Voz conectada</span>
            </>
          )}
        </p>
        {migratingTo === null && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#f97316] px-2 py-0.5 font-mono text-[10px] font-bold text-[#090e15]">
            AO VIVO
          </span>
        )}
      </div>

      <p className="truncate text-sm font-semibold text-[#e6f1f8]" title={label}>
        {label}
      </p>

      <div className="flex gap-2">
        {!viewingCall && (
          <Button
            size="sm"
            variant="primary"
            className="flex-1 rounded-xl bg-[#06d6f0] font-semibold text-[#041016] hover:bg-[#33e0f5]"
            onClick={onReturn}
          >
            Voltar à chamada
          </Button>
        )}
        <Button
          size="sm"
          variant={viewingCall ? 'off' : 'ghost'}
          className={
            viewingCall
              ? 'flex-1 rounded-xl border border-[#ef4444]/40 bg-[#ef4444]/15 text-[#f87171] hover:bg-[#ef4444] hover:text-white'
              : 'rounded-xl border border-[#223449] bg-[#121d2b] text-[#f87171] hover:border-[#ef4444] hover:bg-[#ef4444]/15'
          }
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
