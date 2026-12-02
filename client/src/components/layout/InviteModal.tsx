// client/src/components/layout/InviteModal.tsx
import { useId, useRef, useState } from 'react';
import { Check, Copy, LoaderCircle, Trash2, TriangleAlert } from 'lucide-react';
import { useCreateInvite, useInvites, useRevokeInvite } from '../../hooks/useVeltInvites';
import { copyText } from '../../lib/clipboard';
import { EXPIRY_CHOICES, formatExpiry, formatUses, USES_CHOICES } from '../../services/inviteFormat';
import type { Invite } from '../../types/api';
import { Button } from '../ui/Button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/Dialog';

export interface InviteModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  serverId: string;
  serverName: string;
}

const selectClass =
  'h-control w-full rounded-sm border border-velt-text-muted bg-velt-bg-primary px-3 text-sm text-velt-text-primary ' +
  'transition-colors duration-150 hover:border-velt-accent focus:border-velt-accent';

/** Botão que copia o link e confirma por 2 s. */
function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  const handle = async (): Promise<void> => {
    setState((await copyText(text)) ? 'copied' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 2000);
  };
  return (
    <Button
      size="control-sm"
      shape="cut"
      variant={state === 'copied' ? 'primary' : 'outline'}
      onClick={() => void handle()}
      aria-label={label}
      className="shrink-0"
    >
      {state === 'copied' ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      <span role="status">{state === 'copied' ? 'Copiado!' : state === 'failed' ? 'Copie à mão' : 'Copiar'}</span>
    </Button>
  );
}

function InviteRow({
  invite,
  revoking,
  onRevoke,
}: {
  invite: Invite;
  revoking: boolean;
  onRevoke: (code: string) => void;
}) {
  return (
    <li className="velt-cut velt-cut-sm velt-cut-outline flex items-center gap-2 bg-velt-bg-primary/80 px-3 py-2 [--velt-cut-edge:var(--velt-border)]">
      <div className="min-w-0 flex-1">
        <p className="truncate font-mono text-sm font-semibold text-velt-accent" title={invite.url}>
          {invite.code}
        </p>
        <p className="truncate text-xs text-velt-text-secondary">
          {formatExpiry(invite.expiresAt)} · {formatUses(invite.usesCount, invite.maxUses)}
        </p>
      </div>
      <CopyButton text={invite.url} label={`Copiar link do convite ${invite.code}`} />
      <Button
        size="sm"
        variant="ghost"
        onClick={() => onRevoke(invite.code)}
        disabled={revoking}
        aria-label={`Revogar convite ${invite.code}`}
        className="shrink-0 hover:text-velt-error"
      >
        {revoking ? (
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        )}
      </Button>
    </li>
  );
}

function Body({ serverId }: { serverId: string }) {
  const expiryId = useId();
  const usesId = useId();
  const [hours, setHours] = useState(24);
  const [uses, setUses] = useState<number | null>(null);
  const [latest, setLatest] = useState<Invite | null>(null);
  const invites = useInvites(serverId, true);
  const create = useCreateInvite(serverId);
  const revoke = useRevokeInvite(serverId);

  const handleCreate = (): void => {
    create.mutate(
      { expiresInHours: hours, ...(uses !== null ? { maxUses: uses } : {}) },
      { onSuccess: (invite) => setLatest(invite) },
    );
  };
  const handleRevoke = (code: string): void => {
    revoke.mutate(code, { onSuccess: () => setLatest((current) => (current?.code === code ? null : current)) });
  };

  const error = create.error?.message ?? revoke.error?.message ?? null;
  const others = (invites.data ?? []).filter((invite) => invite.code !== latest?.code);

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={expiryId} className="text-velt-support font-semibold text-velt-text-primary">
            Expira em
          </label>
          <select id={expiryId} className={selectClass} value={hours} onChange={(e) => setHours(Number(e.target.value))}>
            {EXPIRY_CHOICES.map((choice) => (
              <option key={choice.hours} value={choice.hours}>
                {choice.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={usesId} className="text-velt-support font-semibold text-velt-text-primary">
            Limite de usos
          </label>
          <select
            id={usesId}
            className={selectClass}
            value={uses ?? ''}
            onChange={(e) => setUses(e.target.value === '' ? null : Number(e.target.value))}
          >
            {USES_CHOICES.map((choice) => (
              <option key={choice.label} value={choice.uses ?? ''}>
                {choice.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <Button variant="primary" size="control" shape="cut" onClick={handleCreate} disabled={create.isPending} className="w-full">
        {create.isPending && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {create.isPending ? 'Gerando...' : 'Gerar novo convite'}
      </Button>

      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-sm border border-velt-error/40 bg-velt-error/10 px-3 py-2 text-sm text-velt-error"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}

      {latest && (
        <div className="velt-cut velt-cut-outline flex flex-col gap-2 bg-velt-accent/10 p-3.5 [--velt-cut:14px] [--velt-cut-edge:var(--velt-accent)]">
          <label htmlFor={`${expiryId}-link`} className="velt-label text-velt-accent">
            Link do convite
          </label>
          <input
            id={`${expiryId}-link`}
            readOnly
            value={latest.url}
            onFocus={(e) => e.currentTarget.select()}
            className="h-control w-full rounded-sm border border-velt-text-muted bg-velt-bg-primary px-3 font-mono text-sm text-velt-text-primary"
          />
          <div className="flex items-center gap-2">
            <CopyButton text={latest.url} label="Copiar link do convite" />
            <Button
              size="control-sm"
              variant="ghost"
              onClick={() => handleRevoke(latest.code)}
              disabled={revoke.isPending}
              aria-label={`Revogar convite ${latest.code}`}
              className="shrink-0 hover:text-velt-error"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Revogar
            </Button>
          </div>
          <p className="font-mono text-xs text-velt-text-secondary">
            Código <strong className="text-velt-text-primary">{latest.code}</strong> · {formatExpiry(latest.expiresAt)} ·{' '}
            {formatUses(latest.usesCount, latest.maxUses)}
          </p>
        </div>
      )}

      <section aria-label="Convites ativos" className="flex flex-col gap-2">
        <h3 className="velt-label">Convites ativos</h3>
        {invites.isPending && (
          <p className="flex items-center gap-2 text-sm text-velt-text-secondary" role="status">
            <LoaderCircle className="h-4 w-4 animate-spin text-velt-accent" aria-hidden="true" />
            Carregando...
          </p>
        )}
        {invites.isError && (
          <p role="alert" className="text-sm text-velt-error">
            {invites.error.message}
          </p>
        )}
        {invites.isSuccess && others.length === 0 && !latest && (
          <p className="text-sm text-velt-text-secondary">Nenhum convite ativo.</p>
        )}
        <ul className="flex max-h-56 flex-col gap-2 overflow-y-auto">
          {others.map((invite) => (
            <InviteRow
              key={invite.code}
              invite={invite}
              revoking={revoke.isPending && revoke.variables === invite.code}
              onRevoke={handleRevoke}
            />
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Modal de convites do servidor (v4). */
export function InviteModal({ open, onOpenChange, serverId, serverName }: InviteModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Convidar para {serverName}</DialogTitle>
          <DialogDescription>
            Quem tiver o link ou código entra no servidor depois de entrar na conta. Revogue quando quiser.
          </DialogDescription>
        </DialogHeader>
        <Body serverId={serverId} />
      </DialogContent>
    </Dialog>
  );
}
