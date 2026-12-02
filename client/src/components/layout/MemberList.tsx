// client/src/components/layout/MemberList.tsx
import { LoaderCircle } from 'lucide-react';
import { cn } from '../../lib/utils';
import { groupByRole } from '../../services/presence';
import type { Member, ServerRole } from '../../types/api';

export interface MemberListProps {
  /** Membros online do servidor. */
  members: Member[];
  isLoading: boolean;
  /** Mensagem quando a lista não carregou. */
  error: string | null;
  /** Conta logada: aparece com "(você)". */
  currentUserId: string;
  /** A conexão de presença está caída: a lista pode estar desatualizada. */
  stale?: boolean;
}

const ROLE_LABEL: Record<ServerRole, string> = { owner: 'Dono', admin: 'Admins', member: 'Membros' };

function Avatar({ member }: { member: Member }) {
  return (
    <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-velt-border bg-velt-bg-primary text-xs font-semibold text-velt-text-secondary">
      {member.avatarUrl && /^https:\/\//.test(member.avatarUrl) ? (
        <img
          src={member.avatarUrl}
          alt=""
          referrerPolicy="no-referrer"
          className="h-full w-full rounded-full object-cover"
        />
      ) : (
        <span aria-hidden="true">{[...member.username].slice(0, 2).join('').toUpperCase()}</span>
      )}
      <span
        className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-velt-bg-secondary bg-velt-success"
        role="img"
        aria-label="Online"
      />
    </span>
  );
}

/** Quem está online no servidor, agrupado por cargo. Atualiza sozinha (member_update). */
export function MemberList({ members, isLoading, error, currentUserId, stale = false }: MemberListProps) {
  const groups = groupByRole(members);
  return (
    <section aria-label="Membros online" className="flex min-h-0 flex-col">
      <h2 className="flex items-center justify-between px-4 pb-1 pt-3 font-mono text-[11px] font-medium uppercase tracking-wider text-velt-text-muted">
        <span>Online — {members.length}</span>
        {stale && <span className="text-velt-warning normal-case tracking-normal">reconectando</span>}
      </h2>
      <div className="min-h-0 overflow-y-auto px-2 pb-2" aria-live="polite">
        {isLoading && members.length === 0 && (
          <p className="flex items-center gap-2 px-2 py-2 text-sm text-velt-text-muted" role="status">
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
            Carregando...
          </p>
        )}
        {error && members.length === 0 && (
          <p role="alert" className="px-2 py-2 text-sm text-velt-error">
            {error}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.role} role="group" aria-label={`${ROLE_LABEL[group.role]}, ${group.members.length}`}>
            <h3 className="px-2 pb-0.5 pt-2 text-[11px] font-medium text-velt-text-muted">
              {ROLE_LABEL[group.role]} — {group.members.length}
            </h3>
            <ul className="flex flex-col gap-0.5">
              {group.members.map((member) => (
                <li key={member.userId} className="flex items-center gap-2 rounded-md px-2 py-1">
                  <Avatar member={member} />
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate text-sm',
                      member.role === 'owner' ? 'text-velt-text-primary' : 'text-velt-text-secondary',
                    )}
                    title={member.username}
                  >
                    {member.username}
                    {member.userId === currentUserId && <span className="text-velt-text-muted"> (você)</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {!isLoading && !error && members.length === 0 && (
          <p className="px-2 py-2 text-sm text-velt-text-muted">Ninguém online.</p>
        )}
      </div>
    </section>
  );
}
