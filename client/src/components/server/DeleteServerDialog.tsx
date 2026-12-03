// client/src/components/server/DeleteServerDialog.tsx
//
// Confirmação de "Excluir servidor" (T6): a pessoa digita o nome do servidor
// para liberar o botão. A exclusão em si entra por prop (`onDelete`, a mutation
// do backend); 404 conta como excluído, 403 mostra que só o dono pode.
import { useEffect, useState } from 'react';
import { LoaderCircle, Trash2 } from 'lucide-react';

import { DELETE_SERVER, ERRORS, deleteServerConfirmPrompt, deleteServerTitle } from '@/copy';
import { canConfirmDelete, deleteOutcome } from '../../lib/serverActions';
import { Button } from '../ui/Button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/Dialog';
import { TextField } from '../ui/TextField';

export interface DeleteServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  serverName: string;
  /** Exclui no backend. Lança erro (com `status` HTTP) se falhar. */
  onDelete: () => Promise<void>;
  /** Depois de excluir (inclusive 404): encerrar chamada, navegar, toast. */
  onDeleted?: () => void;
}

export function DeleteServerDialog({ open, onOpenChange, serverName, onDelete, onDeleted }: DeleteServerDialogProps) {
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Cada abertura começa limpa.
  useEffect(() => {
    if (!open) return;
    setTyped('');
    setError(null);
    setDeleting(false);
  }, [open]);

  const confirmed = canConfirmDelete(typed, serverName);

  const handleDelete = async (): Promise<void> => {
    if (!confirmed || deleting) return;
    setDeleting(true);
    setError(null);
    let failure: unknown = null;
    try {
      await onDelete();
    } catch (caught) {
      failure = caught ?? new Error('delete failed');
    }
    const outcome = deleteOutcome(failure);
    setDeleting(false);
    if (outcome === 'deleted') {
      onOpenChange(false);
      onDeleted?.();
      return;
    }
    setError(
      outcome === 'forbidden'
        ? ERRORS.deleteServerForbidden
        : `${ERRORS.deleteServerFailed.title}. ${ERRORS.deleteServerFailed.body}`,
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !deleting && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{deleteServerTitle(serverName)}</DialogTitle>
          <DialogDescription>{DELETE_SERVER.warning}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleDelete();
          }}
        >
          <TextField
            label={deleteServerConfirmPrompt(serverName)}
            placeholder={DELETE_SERVER.inputPlaceholder}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            disabled={deleting}
            error={error ?? undefined}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={deleting} onClick={() => onOpenChange(false)}>
              {DELETE_SERVER.cancel}
            </Button>
            <Button type="submit" variant="danger" disabled={!confirmed || deleting}>
              {deleting ? (
                <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              )}
              {deleting ? DELETE_SERVER.deleting : DELETE_SERVER.confirm}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
