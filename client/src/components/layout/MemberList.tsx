// client/src/components/layout/MemberList.tsx
import { LoaderCircle } from 'lucide-react';
import { cn } from '../../lib/utils';
import { groupByRole } from '../../services/presence';
import type { Member, ServerRole } from '../../types/api';
import { Avatar } from '../ui/Avatar';
import { EMPTY_STATES } from '../../copy/emptyStates';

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

function MemberAvatar({ member }: { member: Member }) {
  return (
    <span className="relative inline-flex shrink-0">
      <Avatar name={member.username} size={28} src={member.avatarUrl} decorative />
      <span
        className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#090e15] bg-[#22c55e]"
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
    <section aria-label="Membros online" className="flex min-h-0 flex-col bg-[#090e15]">
      <h2 className="flex items-center justify-between px-3 pb-1.5 pt-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--ds-text-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--ds-success)]" aria-hidden="true" />
          <span>Online — {members.length}</span>
        </span>
        {stale && <span className="normal-case tracking-normal text-[var(--ds-warning)]">reconectando</span>}
      </h2>
      <div className="min-h-0 overflow-y-auto px-2 pb-2" aria-live="polite">
        {isLoading && members.length === 0 && (
          <p className="flex items-center gap-2 px-2 py-2 text-xs text-[var(--ds-text-muted)]" role="status">
            <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[var(--ds-primary)]" aria-hidden="true" />
            Carregando...
          </p>
        )}
        {error && members.length === 0 && (
          <p role="alert" className="px-2 py-2 text-xs text-[var(--ds-danger)]">
            {error}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.role} role="group" aria-label={`${ROLE_LABEL[group.role]}, ${group.members.length}`}>
            <h3 className="px-2 pb-1 pt-2 font-mono text-[10px] font-medium uppercase tracking-wider text-[var(--ds-text-muted)]">
              {ROLE_LABEL[group.role]} — {group.members.length}
            </h3>
            <ul className="space-y-0.5">
              {group.members.map((member) => (
                <li
                  key={member.userId}
                  className="flex items-center gap-2.5 rounded-[var(--ds-radius-md)] px-2 py-1.5 transition-colors hover:bg-white/5"
                >
                  <MemberAvatar member={member} />
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate text-xs',
                      member.role === 'owner' ? 'font-semibold text-[var(--ds-text)]' : 'font-medium text-[var(--ds-text-muted)]',
                    )}
                    title={member.username}
                  >
                    {member.username}
                    {member.userId === currentUserId && <span className="text-[var(--ds-text-muted)]"> (você)</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {!isLoading && !error && members.length === 0 && (
          <p className="px-2 py-2 text-xs text-[var(--ds-text-muted)]">{EMPTY_STATES.nobodyOnline.title}</p>
        )}
      </div>
    </section>
  );
}
