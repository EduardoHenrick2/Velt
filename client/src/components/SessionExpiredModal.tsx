import { ExternalLink, LogOut, ShieldAlert } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '../ui';

export interface SessionExpiredModalProps {
  open: boolean;
  onReauthenticate: () => void;
  onLeaveCall: () => void;
}

/**
 * Modal exibido sobre a chamada ativa quando o token expira e o refresh falha (T33).
 * Preserva WebRTC e mídia enquanto permite reautenticar em nova janela ou encerrar a chamada.
 */
export function SessionExpiredModal({ open, onReauthenticate, onLeaveCall }: SessionExpiredModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-expired-title"
      aria-describedby="session-expired-description"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ds-bg)]/80 p-4 backdrop-blur-sm"
    >
      <Card padding="lg" className="w-full max-w-md border-[var(--ds-warning)]/40 shadow-2xl">
        <CardHeader className="gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <Badge variant="warning">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Sessão expirada
            </Badge>
          </div>
          <CardTitle id="session-expired-title">Sua sessão expirou</CardTitle>
          <CardDescription id="session-expired-description">
            Sua chamada continua ativa. Faça login em uma nova janela para renovar a sessão sem perder o áudio ou vídeo, ou saia da chamada agora.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <div className="rounded-[var(--ds-radius-md)] border border-[var(--ds-border)] bg-[var(--ds-bg)]/70 px-3.5 py-2.5 text-xs text-[var(--ds-text-muted)]">
            Ao concluir o login na nova janela, este aviso será fechado automaticamente e sua sessão será retomada.
          </div>
        </CardContent>

        <CardFooter className="justify-end">
          <Button variant="danger" onClick={onLeaveCall}>
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
            Sair da chamada
          </Button>
          <Button variant="primary" onClick={onReauthenticate}>
            <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
            Fazer login em nova janela
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
