// client/src/pages/JoinInvitePage.tsx
//
// /entrar, pública. Entrada por convite para quem recebeu só o código (ou o link
// colado) e não consegue abrir /invite/<código> direto, como no app desktop.
import { useState } from 'react';
import type { FormEvent } from 'react';
import { ClipboardPaste } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthShell, Field, FormError, SubmitButton } from '../components/auth/AuthShell';
import { Button } from '../components/ui/Button';
import { parseInviteInput, INVITE_CODE_LENGTH } from '../services/inviteCode';

export function JoinInvitePage() {
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handlePaste = async (): Promise<void> => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setValue(text.trim());
        setError(null);
      }
    } catch {
      // Sem permissão de área de transferência: usuário cola com Ctrl+V.
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const code = parseInviteInput(value);
    if (code === null) {
      setError(`Não reconheci o convite. Cole o código de ${INVITE_CODE_LENGTH} caracteres ou o link inteiro.`);
      return;
    }
    setError(null);
    navigate(`/invite/${code}`);
  };

  return (
    <AuthShell
      compact
      title="Entrar com convite"
      subtitle="Se você colar o link inteiro, achamos o código sozinhos."
      footer={
        <Link to="/app" className="font-semibold text-velt-accent underline-offset-2 hover:underline">
          Voltar ao Velt
        </Link>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field
              label="Código ou link do convite"
              value={value}
              spellCheck={false}
              autoComplete="off"
              autoFocus
              maxLength={2048}
              placeholder="ABC234 ou velt.app/invite/ABC234"
              hint="Exemplo: ABC234 ou velt.app/invite/ABC234"
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          {typeof navigator !== 'undefined' && 'clipboard' in navigator && (
            <Button
              variant="outline"
              size="control"
              shape="cut"
              onClick={() => void handlePaste()}
              className="mb-5 shrink-0"
              aria-label="Colar da área de transferência"
            >
              <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
              Colar
            </Button>
          )}
        </div>
        <FormError message={error} />
        <SubmitButton busy={false}>Continuar</SubmitButton>
      </form>
    </AuthShell>
  );
}
