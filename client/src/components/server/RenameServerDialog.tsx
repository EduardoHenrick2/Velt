// client/src/components/server/RenameServerDialog.tsx
//
// "Renomear servidor" (só dono): campo com o nome atual, validação de 1 a 64
// caracteres (lib/serverActions.validateServerName) e envio por prop
// (`onRename`, a mutation useUpdateServer). Erro do servidor aparece no campo.
import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';

import { ERRORS, RENAME_SERVER } from '@/copy';
import { SERVER_NAME_MAX, validateServerName } from '../../lib/serverActions';
import { Button } from '../ui/Button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/Dialog';
import { TextField } from '../ui/TextField';

// TODO(copy): dica e erros de validação do nome ainda não têm chave em client/src/copy/.
const VALIDATION = {
  hint: `De 1 a ${SERVER_NAME_MAX} caracteres.`,
  empty: 'Digite um nome para o servidor.',
  tooLong: `O nome pode ter até ${SERVER_NAME_MAX} caracteres.`,
};
const FAILED = `${ERRORS.renameServerFailed.title}. ${ERRORS.renameServerFailed.body}`;

export interface RenameServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentName: string;
  /** Salva no backend. Lança erro (ApiError com mensagem pronta) se falhar. */
  onRename: (name: string) => Promise<void>;
}

function messageOf(error: unknown): string {
  if (error instanceof Error && 'status' in error && error.message) return error.message;
  return FAILED;
}

export function RenameServerDialog({ open, onOpenChange, currentName, onRename }: RenameServerDialogProps) {
  const [value, setValue] = useState(currentName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setValue(currentName);
    setError(null);
    setSaving(false);
  }, [open, currentName]);

  const check = validateServerName(value, currentName);

  const handleSubmit = async (): Promise<void> => {
    if (saving) return;
    if (!check.ok) {
      if (check.reason === 'unchanged') onOpenChange(false);
      else setError(check.reason === 'empty' ? VALIDATION.empty : VALIDATION.tooLong);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onRename(check.name);
      setSaving(false);
      onOpenChange(false);
    } catch (caught) {
      setSaving(false);
      setError(messageOf(caught));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{RENAME_SERVER.title}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
        >
          <TextField
            label={RENAME_SERVER.field}
            placeholder={RENAME_SERVER.placeholder}
            hint={VALIDATION.hint}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
            maxLength={SERVER_NAME_MAX * 2}
            autoComplete="off"
            disabled={saving}
            error={error ?? undefined}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={saving} onClick={() => onOpenChange(false)}>
              {RENAME_SERVER.cancel}
            </Button>
            <Button type="submit" variant="primary" disabled={saving || (!check.ok && check.reason !== 'unchanged')}>
              {saving && <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
              {saving ? RENAME_SERVER.saving : RENAME_SERVER.save}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
