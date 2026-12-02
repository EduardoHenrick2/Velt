// client/src/components/layout/CreateServerDialog.tsx
import { useState } from 'react';
import type { FormEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import { validateServerName } from '../../services/authValidation';
import { Button } from '../ui/Button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/Dialog';
import { TextField } from '../ui/TextField';

export interface CreateServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Cria o servidor. Rejeita com a mensagem a mostrar ao usuário. */
  onCreate: (name: string) => Promise<void>;
}

function Form({ onCreate, onClose }: { onCreate: (name: string) => Promise<void>; onClose: () => void }) {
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
      <TextField
        label="Nome do servidor"
        value={name}
        maxLength={64}
        autoFocus
        autoComplete="off"
        placeholder="Ex.: Squad de sexta"
        hint="Ele já nasce com um canal de texto (geral) e um de voz (Sala de voz)."
        error={error}
        onChange={(e) => setName(e.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="control-sm" shape="cut" onClick={onClose} disabled={busy}>
          Cancelar
        </Button>
        <Button type="submit" variant="primary" size="control-sm" shape="cut" disabled={busy}>
          {busy && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {busy ? 'Criando...' : 'Criar servidor'}
        </Button>
      </div>
    </form>
  );
}

/** Modal de criação de servidor (v4). */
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
