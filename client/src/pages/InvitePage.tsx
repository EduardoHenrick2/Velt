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
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { useAuth } from '../hooks/useAuth';
import { useAcceptInvite } from '../hooks/useVeltInvites';
import { api, ApiError } from '../services/api';

function Status({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center justify-center gap-2 py-4 text-sm text-velt-text-secondary" role="status">
      <LoaderCircle className="h-4 w-4 animate-spin text-velt-accent" aria-hidden="true" />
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
  const codeBadge = code ? (
    <Chip variant="neutral" size="sm">
      /invite/{code.toUpperCase()}
    </Chip>
  ) : undefined;

  if (preview.isPending) {
    return (
      <AuthShell compact headerBadge={codeBadge} title="Convite" subtitle="Conferindo o convite..." footer={null}>
        <Status>Carregando...</Status>
      </AuthShell>
    );
  }

  if (preview.isError) {
    const notFound = preview.error instanceof ApiError && preview.error.status === 404;
    return (
      <AuthShell
        compact
        headerBadge={codeBadge}
        title={notFound ? 'Convite inválido' : 'Não foi possível abrir o convite'}
        subtitle={
          notFound
            ? 'Este convite não existe, expirou ou já atingiu o limite de usos. Peça um novo a quem convidou.'
            : preview.error.message
        }
        footer={null}
      >
        <div className="flex flex-col gap-2.5">
          {!notFound && (
            <Button onClick={() => void preview.refetch()} variant="outline" size="control" shape="cut" className="w-full">
              Tentar de novo
            </Button>
          )}
          <Button asChild variant="primary" size="control" shape="cut" className="w-full">
            <Link to="/app">Ir para o Velt</Link>
          </Button>
        </div>
      </AuthShell>
    );
  }

  const server = preview.data;
  const badge = (
    <div className="velt-cut velt-cut-outline flex items-center gap-3.5 bg-velt-bg-primary/90 p-3.5 [--velt-cut:14px] [--velt-cut-edge:var(--velt-accent)]">
      <Avatar name={server.name} size={64} src={server.iconUrl} decorative />
      <div className="min-w-0">
        <p className="velt-label">Você foi convidado para</p>
        <p className="truncate font-display text-velt-card text-velt-text-primary" title={server.name}>
          {server.name}
        </p>
      </div>
    </div>
  );

  if (!token) {
    return (
      <AuthShell
        compact
        headerBadge={codeBadge}
        title="Você recebeu um convite"
        subtitle="Depois do login você volta automaticamente para este convite."
        footer={null}
      >
        {badge}
        <div className="flex flex-col gap-2.5">
          <Button asChild variant="primary" size="control" shape="cut" className="w-full">
            <Link to="/login" state={loginState}>
              Entrar para aceitar
            </Link>
          </Button>
          <Button asChild variant="outline" size="control" shape="cut" className="w-full">
            <Link to="/register" state={loginState}>
              Criar conta
            </Link>
          </Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell compact headerBadge={codeBadge} title="Entrando no servidor" subtitle="Só um instante." footer={null}>
      {badge}
      {accept.isError ? (
        <div className="flex flex-col gap-3">
          <p
            role="alert"
            className="flex items-start gap-2 rounded-sm border border-velt-error/40 bg-velt-error/10 px-3 py-2 text-sm text-velt-error"
          >
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {accept.error.message}
          </p>
          <Button
            variant="primary"
            size="control"
            shape="cut"
            className="w-full"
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
