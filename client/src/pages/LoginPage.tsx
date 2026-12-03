// client/src/pages/LoginPage.tsx
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthShell, Field, FormError, GooglePlaceholderButton, SubmitButton } from '../components/auth/AuthShell';
import { useAuth } from '../hooks/useAuth';
import { validateEmail } from '../services/authValidation';
import { redirectTarget } from './redirectTarget';

export function LoginPage() {
  const { token, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const target = redirectTarget(location.state);
  if (token) return <Navigate to={target} replace />;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    const invalid = validateEmail(email);
    setEmailError(invalid);
    setError(null);
    if (invalid) return;
    if (password === '') {
      setError('Informe a senha.');
      return;
    }
    setBusy(true);
    try {
      await login(email.trim(), password);
      navigate(target, { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Não foi possível entrar.');
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Entrar"
      subtitle="Use sua conta Velt para acessar seus servidores."
      footer={
        <>
          Ainda não tem conta?{' '}
          <Link to="/register" state={location.state} className="font-semibold text-[var(--ds-primary)] underline-offset-2 hover:underline">
            Criar conta
          </Link>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <GooglePlaceholderButton label="Continuar com Google" />
        <div className="flex items-center gap-3">
          <span className="h-px flex-1 bg-[var(--ds-border)]" aria-hidden="true" />
          <span className="text-xs text-[var(--ds-text-muted)]">ou com e-mail</span>
          <span className="h-px flex-1 bg-[var(--ds-border)]" aria-hidden="true" />
        </div>
        <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-4">
          <Field
            label="E-mail"
            type="email"
            placeholder="nome@email.com"
            autoComplete="email"
            value={email}
            error={emailError}
            required
            autoFocus
            onChange={(e) => setEmail(e.target.value)}
          />
          <Field
            label="Senha"
            passwordToggle
            placeholder="••••••••"
            autoComplete="current-password"
            value={password}
            required
            onChange={(e) => setPassword(e.target.value)}
          />
          <FormError message={error} />
          <SubmitButton busy={busy}>{busy ? 'Entrando...' : 'Entrar'}</SubmitButton>
        </form>
      </div>
    </AuthShell>
  );
}
