// client/src/pages/RegisterPage.tsx
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthShell, Field, FormError, GooglePlaceholderButton, SubmitButton } from '../components/auth/AuthShell';
import { useAuth } from '../hooks/useAuth';
import { cn } from '../lib/utils';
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

function passwordStrength(password: string): { bars: number; label: string; color: string } | null {
  if (password.length === 0) return null;
  let score = 0;
  if (password.length >= PASSWORD_MIN) score += 1;
  if (password.length >= 12) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/[0-9]/.test(password) || /[^A-Za-z0-9]/.test(password)) score += 1;
  if (score <= 1) return { bars: 1, label: 'fraca', color: 'bg-velt-error' };
  if (score === 2) return { bars: 2, label: 'razoável', color: 'bg-velt-warning' };
  if (score === 3) return { bars: 3, label: 'média', color: 'bg-velt-warning' };
  return { bars: 4, label: 'forte', color: 'bg-velt-success' };
}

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

  const loadTerms = useCallback(() => {
    let alive = true;
    setTermsError(null);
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

  useEffect(() => loadTerms(), [loadTerms]);

  const target = redirectTarget(location.state);
  if (token) return <Navigate to={target} replace />;

  const strength = passwordStrength(password);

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
          <Link to="/login" state={location.state} className="font-semibold text-velt-accent underline-offset-2 hover:underline">
            Entrar
          </Link>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <GooglePlaceholderButton label="Criar com Google" compact />
        <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-3.5">
          <Field
            label="Nome de usuário"
            placeholder="seu_apelido"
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
            placeholder="nome@email.com"
            autoComplete="email"
            value={email}
            error={fieldErrors.email}
            required
            onChange={(e) => setEmail(e.target.value)}
          />
          <div className="flex flex-col gap-1.5">
            <Field
              label="Senha"
              passwordToggle
              placeholder="••••••••"
              autoComplete="new-password"
              value={password}
              error={fieldErrors.password}
              hint={`Pelo menos ${PASSWORD_MIN} caracteres.`}
              required
              onChange={(e) => setPassword(e.target.value)}
            />
            {strength && (
              <div className="flex items-center gap-2 text-xs text-velt-text-secondary" aria-live="polite">
                <span>Força:</span>
                <span className="inline-flex items-end gap-0.5" aria-hidden="true">
                  {[1, 2, 3, 4].map((bar) => (
                    <span
                      key={bar}
                      className={cn(
                        'block w-1.5 rounded-[1px] transition-colors',
                        bar <= strength.bars ? strength.color : 'bg-velt-border',
                      )}
                      style={{ height: `${4 + bar * 2}px` }}
                    />
                  ))}
                </span>
                <span className="font-medium text-velt-text-primary">{strength.label}</span>
              </div>
            )}
          </div>

          <label className="velt-cut velt-cut-outline flex min-h-control cursor-pointer items-start gap-3 bg-velt-bg-secondary px-3 py-2.5 text-velt-support text-velt-text-secondary [--velt-cut:10px] [--velt-cut-edge:var(--velt-text-muted)]">
            <input
              type="checkbox"
              checked={accepted}
              disabled={termsVersion === null}
              onChange={(e) => setAccepted(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-velt-accent"
            />
            <span>
              Li e aceito os <strong className="text-velt-text-primary">Termos de Uso</strong> e a{' '}
              <strong className="text-velt-text-primary">Política de Privacidade</strong> (LGPD)
              {termsVersion !== null ? ` · versão ${termsVersion}` : ''}.
            </span>
          </label>

          <FormError
            message={error ?? termsError}
            action={
              termsError && !error ? (
                <button
                  type="button"
                  onClick={() => void loadTerms()}
                  className="shrink-0 text-xs font-semibold underline underline-offset-2 hover:text-velt-text-primary"
                >
                  Tentar de novo
                </button>
              ) : undefined
            }
          />
          <SubmitButton busy={busy} disabled={!accepted || termsVersion === null}>
            {busy ? 'Criando...' : 'Criar conta'}
          </SubmitButton>
        </form>
      </div>
    </AuthShell>
  );
}
