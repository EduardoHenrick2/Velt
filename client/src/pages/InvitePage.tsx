// client/src/pages/InvitePage.tsx
//
// /invite/:code, pública. Mostra o servidor do convite; quem já está logado
// entra sozinho e cai no servidor, e quem não está vai para o login/cadastro e
// volta aqui (o ProtectedRoute e o login guardam o caminho).
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LoaderCircle, TriangleAlert } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AuthShell } from '../components/auth/AuthShell';
import { Button } from '../components/ui/Button';
import { useAuth } from '../hooks/useAuth';
import { useAcceptInvite } from '../hooks/useVeltInvites';
import { api, ApiError } from '../services/api';
import { serverInitials } from '../components/layout/ServerSidebar';

function Status({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center justify-center gap-2 py-4 text-sm text-velt-text-secondary" role="status">
      <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
      {children}
    </p>
  );
}

export function InvitePage() {
  const { code = '' } = useParams();
  const { token } = useAuth();
  const navigate = useNavigate();
  const accept = useAcceptInvite();

  const preview = useQuery({
    queryKey: ['invite-preview', code],
    queryFn: ({ signal }) => api.previewInvite(code, signal),
    // Convite que não existe não passa a existir tentando de novo.
    retry: (failures, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failures < 2,
    staleTime: 0,
  });

  // Logado e convite válido: aceita uma vez (o StrictMode roda o efeito duas vezes em dev).
  const started = useRef(false);
  const { mutate } = accept;
  useEffect(() => {
    if (!token || !preview.isSuccess || started.current) return;
    started.current = true;
    mutate(code, {
      onSuccess: ({ server }) => navigate(`/app/${server.id}`, { replace: true }),
      onError: () => {
        started.current = false; // permite "Tentar de novo"
      },
    });
  }, [token, preview.isSuccess, code, mutate, navigate]);

  const loginState = { from: `/invite/${code}` };

  if (preview.isPending) {
    return (
      <AuthShell title="Convite" subtitle="Conferindo o convite..." footer={null}>
        <Status>Carregando...</Status>
      </AuthShell>
    );
  }

  if (preview.isError) {
    const notFound = preview.error instanceof ApiError && preview.error.status === 404;
    return (
      <AuthShell
        title={notFound ? 'Convite inválido' : 'Não foi possível abrir o convite'}
        subtitle={
          notFound
            ? 'Este convite não existe, expirou ou já atingiu o limite de usos. Peça um novo a quem convidou.'
            : preview.error.message
        }
        footer={null}
      >
        <div className="flex flex-col gap-2">
          {!notFound && (
            <Button onClick={() => void preview.refetch()} variant="secondary">
              Tentar de novo
            </Button>
          )}
          <Link to="/app" className="velt-btn-primary text-center">
            Ir para o Velt
          </Link>
        </div>
      </AuthShell>
    );
  }

  const server = preview.data;
  const badge = (
    <div className="flex items-center gap-3 rounded-lg border border-velt-border bg-velt-bg-primary p-3">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-velt-accent bg-velt-bg-secondary text-sm font-semibold text-velt-accent shadow-glow">
        {serverInitials(server.name)}
      </span>
      <div className="min-w-0">
        <p className="text-xs text-velt-text-muted">Você foi convidado para</p>
        <p className="truncate text-base font-semibold" title={server.name}>
          {server.name}
        </p>
      </div>
    </div>
  );

  if (!token) {
    return (
      <AuthShell
        title="Você recebeu um convite"
        subtitle="Entre na sua conta (ou crie uma) para aceitar."
        footer={null}
      >
        {badge}
        <div className="flex flex-col gap-2">
          <Link to="/login" state={loginState} className="velt-btn-primary text-center">
            Entrar para aceitar
          </Link>
          <Link to="/register" state={loginState} className="velt-btn-secondary text-center">
            Criar conta
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Entrando no servidor" subtitle="Só um instante." footer={null}>
      {badge}
      {accept.isError ? (
        <div className="flex flex-col gap-3">
          <p
            role="alert"
            className="flex items-start gap-2 rounded-md border border-velt-error/30 bg-velt-error/10 px-3 py-2 text-sm text-velt-error"
          >
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {accept.error.message}
          </p>
          <Button
            variant="primary"
            onClick={() => {
              started.current = true;
              accept.mutate(code, { onSuccess: ({ server: joined }) => navigate(`/app/${joined.id}`, { replace: true }) });
            }}
          >
            Tentar de novo
          </Button>
          <Link to="/app" className="text-center text-sm text-velt-text-secondary hover:text-velt-accent">
            Voltar ao Velt
          </Link>
        </div>
      ) : (
        <Status>Entrando...</Status>
      )}
    </AuthShell>
  );
}
