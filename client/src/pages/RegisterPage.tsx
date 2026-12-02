// client/src/pages/RegisterPage.tsx
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthShell, Field, FormError, GooglePlaceholderButton, SubmitButton } from '../components/auth/AuthShell';
import { Button } from '../components/ui/Button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../components/ui/Dialog';
import { useAuth } from '../hooks/useAuth';
import { cn } from '../lib/utils';
import { api, ApiError } from '../services/api';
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

type LegalDoc = 'terms' | 'privacy' | null;

function LegalModal({ doc, version, onClose }: { doc: LegalDoc; version: string | null; onClose: () => void }) {
  const isTerms = doc === 'terms';
  return (
    <Dialog open={doc !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[82dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isTerms ? 'Termos de Uso do Velt' : 'Política de Privacidade (LGPD)'}</DialogTitle>
          <DialogDescription>
            Versão {version ?? '2026-12-rascunho'} · Texto provisório em fase de testes.
          </DialogDescription>
        </DialogHeader>

        {isTerms ? (
          <div className="flex flex-col gap-3 text-sm text-velt-text-secondary">
            <p>
              Ao criar uma conta no <strong className="text-velt-text-primary">Velt</strong>, você concorda em usar os
              canais de voz, vídeo e texto de forma respeitosa e legal, sem violar direitos de terceiros ou tentar
              comprometer a segurança da plataforma.
            </p>
            <p>
              Você é responsável pelas credenciais da sua conta e pelo conteúdo enviado nos servidores em que participa.
              Convites podem ser revogados pelos administradores do servidor a qualquer momento.
            </p>
            <p>
              O Velt está em evolução contínua e pode atualizar funcionalidades ou limites técnicos (como capacidade por
              sala) para manter a estabilidade das chamadas.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3 text-sm text-velt-text-secondary">
            <p>
              <strong className="text-velt-text-primary">Dados coletados:</strong> nome de usuário, e-mail, hash seguro
              da senha (bcrypt), servidores/canais criados e mensagens enviadas nos canais de texto.
            </p>
            <p>
              <strong className="text-velt-text-primary">Áudio e vídeo:</strong> trafegam ponto a ponto (WebRTC P2P)
              entre os participantes da sala e <strong className="text-velt-text-primary">não são gravados</strong> pelo
              servidor de sinalização.
            </p>
            <p>
              <strong className="text-velt-text-primary">Finalidade e direitos (LGPD):</strong> os dados são usados
              exclusivamente para autenticação, presença online e funcionamento dos servidores e chats. Não vendemos nem
              compartilhamos dados pessoais com terceiros para publicidade.
            </p>
          </div>
        )}

        <div className="mt-5 flex justify-end">
          <Button variant="primary" size="control-sm" shape="cut" onClick={onClose}>
            Entendi
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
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
  // LGPD: tenta buscar a versão vigente em GET /api/terms. Se o servidor ainda estiver
  // na versão anterior (404) ou indisponível no momento, o checkbox continua utilizável
  // e o cadastro segue no modo de transição do contrato (termsVersion opcional).
  const [termsVersion, setTermsVersion] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [openDoc, setOpenDoc] = useState<LegalDoc>(null);

  useEffect(() => {
    let alive = true;
    api
      .terms()
      .then((version) => {
        if (alive) setTermsVersion(version);
      })
      .catch((err: unknown) => {
        // Em 404 (backend ainda sem /api/terms) ou erro transitório, segue sem travar o cadastro.
        if (alive && !(err instanceof ApiError && err.status === 404)) {
          setTermsVersion(null);
        }
      });
    return () => {
      alive = false;
    };
  }, []);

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
    if (!accepted) {
      setError('Leia e aceite os termos para criar a conta.');
      return;
    }
    setBusy(true);
    try {
      await register(username.trim(), email.trim(), password, termsVersion ?? undefined);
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

          <div className="velt-cut velt-cut-outline flex min-h-control items-start gap-3 bg-velt-bg-secondary px-3 py-2.5 text-velt-support text-velt-text-secondary [--velt-cut:10px] [--velt-cut-edge:var(--velt-text-muted)]">
            <input
              id="register-accept-terms"
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-velt-accent"
            />
            <label htmlFor="register-accept-terms" className="cursor-pointer leading-snug">
              Li e aceito os{' '}
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setOpenDoc('terms');
                }}
                className="font-semibold text-velt-accent underline underline-offset-2 hover:text-velt-accent-hover"
              >
                Termos de Uso
              </button>{' '}
              e a{' '}
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setOpenDoc('privacy');
                }}
                className="font-semibold text-velt-accent underline underline-offset-2 hover:text-velt-accent-hover"
              >
                Política de Privacidade
              </button>{' '}
              (LGPD){termsVersion !== null ? ` · versão ${termsVersion}` : ''}.
            </label>
          </div>

          <FormError message={error} />
          <SubmitButton busy={busy} disabled={!accepted}>
            {busy ? 'Criando...' : 'Criar conta'}
          </SubmitButton>
        </form>
      </div>

      <LegalModal doc={openDoc} version={termsVersion} onClose={() => setOpenDoc(null)} />
    </AuthShell>
  );
}
