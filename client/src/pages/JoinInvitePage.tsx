// client/src/pages/JoinInvitePage.tsx
//
// /entrar, pública. Entrada por convite para quem recebeu só o código (ou o link
// colado) e não consegue abrir /invite/<código> direto, como no app desktop.
// Não confere o convite aqui: leva para /invite/<código>, que já consulta o
// servidor e cuida de login, aceite e erros.
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthShell, Field, FormError, SubmitButton } from '../components/auth/AuthShell';
import { parseInviteInput, INVITE_CODE_LENGTH } from '../services/inviteCode';

export function JoinInvitePage() {
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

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
      title="Entrar com convite"
      subtitle="Cole o código ou o link que você recebeu."
      footer={
        <Link to="/app" className="text-velt-accent underline-offset-2 hover:underline">
          Voltar ao Velt
        </Link>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <Field
          label="Código ou link do convite"
          value={value}
          spellCheck={false}
          autoComplete="off"
          autoFocus
          maxLength={2048}
          hint="Exemplo: ABC234 ou velt.app/invite/ABC234"
          onChange={(e) => setValue(e.target.value)}
        />
        <FormError message={error} />
        <SubmitButton busy={false}>Continuar</SubmitButton>
      </form>
    </AuthShell>
  );
}
