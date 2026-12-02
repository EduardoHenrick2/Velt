// client/src/pages/RegisterPage.tsx
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthShell, Field, FormError, SubmitButton } from '../components/auth/AuthShell';
import { useAuth } from '../hooks/useAuth';
import { api } from '../services/api';
import {
  PASSWORD_MIN,
  USERNAME_MAX,
  USERNAME_MIN,
  validateEmail,
  validatePassword,
  validateUsername,
} from '../services/authValidation';
import { redirectTarget } from './redirectTarget';

interface FieldErrors {
  username: string | null;
  email: string | null;
  password: string | null;
}

const NO_ERRORS: FieldErrors = { username: null, email: null, password: null };

export function RegisterPage() {
  const { token, register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>(NO_ERRORS);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // LGPD: a versão vigente vem do servidor. A versão só é enviada se a pessoa marcou o aceite.
  const [termsVersion, setTermsVersion] = useState<string | null>(null);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .terms()
      .then((version) => {
        if (alive) setTermsVersion(version);
      })
      .catch(() => {
        if (alive) setTermsError('Não foi possível carregar os termos. Tente de novo em instantes.');
      });
    return () => {
      alive = false;
    };
  }, []);

  const target = redirectTarget(location.state);
  if (token) return <Navigate to={target} replace />;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    const errors: FieldErrors = {
      username: validateUsername(username),
      email: validateEmail(email),
      password: validatePassword(password),
    };
    setFieldErrors(errors);
    setError(null);
    if (errors.username || errors.email || errors.password) return;
    if (!accepted || termsVersion === null) {
      setError('Leia e aceite os termos para criar a conta.');
      return;
    }
    setBusy(true);
    try {
      await register(username.trim(), email.trim(), password, termsVersion);
      navigate(target, { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar a conta.');
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Criar conta"
      subtitle="Leva um minuto. Depois você cria seu servidor e chama os amigos."
      footer={
        <>
          Já tem conta?{' '}
          <Link to="/login" state={location.state} className="text-velt-accent underline-offset-2 hover:underline">
            Entrar
          </Link>
        </>
      }
    >
      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-4">
        <Field
          label="Nome de usuário"
          autoComplete="username"
          spellCheck={false}
          value={username}
          error={fieldErrors.username}
          hint={`${USERNAME_MIN} a ${USERNAME_MAX} caracteres. É o nome que os outros veem na chamada.`}
          maxLength={USERNAME_MAX}
          required
          autoFocus
          onChange={(e) => setUsername(e.target.value)}
        />
        <Field
          label="E-mail"
          type="email"
          autoComplete="email"
          value={email}
          error={fieldErrors.email}
          required
          onChange={(e) => setEmail(e.target.value)}
        />
        <Field
          label="Senha"
          type="password"
          autoComplete="new-password"
          value={password}
          error={fieldErrors.password}
          hint={`Pelo menos ${PASSWORD_MIN} caracteres.`}
          required
          onChange={(e) => setPassword(e.target.value)}
        />
        <label className="flex items-start gap-3 text-sm text-velt-text-secondary">
          <input
            type="checkbox"
            checked={accepted}
            disabled={termsVersion === null}
            onChange={(e) => setAccepted(e.target.checked)}
            className="mt-1 h-4 w-4 accent-velt-accent"
          />
          <span>
            Li e aceito os Termos de Uso e a Política de Privacidade
            {termsVersion !== null ? ` (versão ${termsVersion})` : ''}.
          </span>
        </label>
        <FormError message={error ?? termsError} />
        <SubmitButton busy={busy} disabled={!accepted || termsVersion === null}>
          {busy ? 'Criando...' : 'Criar conta'}
        </SubmitButton>
      </form>
    </AuthShell>
  );
}
