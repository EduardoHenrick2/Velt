// client/src/components/layout/CreateServerDialog.tsx
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { LoaderCircle, TriangleAlert } from 'lucide-react';
import { validateServerName } from '../../services/authValidation';
import { Button } from '../ui/Button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/Dialog';

export interface CreateServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Cria o servidor. Rejeita com a mensagem a mostrar ao usuário. */
  onCreate: (name: string) => Promise<void>;
}

function Form({ onCreate, onClose }: { onCreate: (name: string) => Promise<void>; onClose: () => void }) {
  const inputId = useId();
  const errorId = useId();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    const invalid = validateServerName(name);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCreate(name.trim());
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar o servidor.');
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className="text-sm text-velt-text-secondary">
          Nome do servidor
        </label>
        <input
          id={inputId}
          value={name}
          maxLength={64}
          autoFocus
          autoComplete="off"
          placeholder="Ex.: Squad de sexta"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-md border border-velt-border bg-velt-bg-primary px-3 py-2 text-base text-velt-text-primary placeholder:text-velt-text-muted transition-colors duration-150 focus:border-velt-accent"
        />
        <p className="text-xs text-velt-text-muted">
          Ele já nasce com um canal de texto (geral) e um de voz (Sala de voz).
        </p>
      </div>
      {error && (
        <p
          id={errorId}
          role="alert"
          className="flex items-start gap-2 rounded-md border border-velt-error/30 bg-velt-error/10 px-3 py-2 text-sm text-velt-error"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Cancelar
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {busy ? 'Criando...' : 'Criar servidor'}
        </Button>
      </div>
    </form>
  );
}

/** Modal de criação de servidor. O formulário é remontado a cada abertura (campos limpos). */
export function CreateServerDialog({ open, onOpenChange, onCreate }: CreateServerDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Criar servidor</DialogTitle>
          <DialogDescription>Reúna seus canais de texto e voz num só lugar.</DialogDescription>
        </DialogHeader>
        <Form onCreate={onCreate} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
