// client/src/components/server/ServerActionsMenu.tsx
//
// Menu do servidor (T6/T25): "Convidar pessoas" (se pode convidar), "Renomear
// servidor" e "Excluir servidor" (só dono; excluir abre a confirmação
// digitando o nome). Dois modos:
// - botão próprio (engrenagem do hub): sem `contextPosition`;
// - menu de contexto (clique direito no servidor da barra lateral): o pai
//   passa `contextPosition` e `onContextClose`.
// Teclado: setas movem, Home/End vão às pontas, Esc fecha e devolve o foco.
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Link2, Pencil, Settings, Trash2 } from 'lucide-react';

import { DELETE_SERVER, LABELS, TOOLTIPS } from '@/copy';
import { serverMenuItems, type ServerMenuItem, type ServerRoleLike } from '../../lib/serverActions';
import { cn } from '../../lib/utils';
import { Tooltip } from '../ui/Tooltip';
import { DeleteServerDialog } from './DeleteServerDialog';
import { RenameServerDialog } from './RenameServerDialog';

// TODO(copy): trocar por RENAME_SERVER.menuItem quando entrar em client/src/copy/.
const LABEL_RENAME = 'Renomear servidor';

export interface ServerActionsMenuProps {
  server: { id: string; name: string; role: ServerRoleLike };
  canInvite?: boolean;
  onInvite?: () => void;
  /** Renomeia no backend (useUpdateServer). Ausente = sem o item "Renomear". */
  onRename?: (name: string) => Promise<void>;
  /** Exclui no backend (mutation do useVeltServers). Lança erro com `status` se falhar. */
  onDelete: () => Promise<void>;
  /** Depois de excluir: encerrar a chamada se for deste servidor, navegar, toast. */
  onDeleted?: () => void;
  /** Modo menu de contexto: posição do clique (clientX/clientY). null/ausente = modo botão. */
  contextPosition?: { x: number; y: number } | null;
  onContextClose?: () => void;
  className?: string;
}

export function ServerActionsMenu({
  server,
  canInvite = false,
  onInvite,
  onRename,
  onDelete,
  onDeleted,
  contextPosition,
  onContextClose,
  className,
}: ServerActionsMenuProps) {
  const contextMode = contextPosition !== undefined;
  const [buttonOpen, setButtonOpen] = useState(false);
  const open = contextMode ? contextPosition !== null : buttonOpen;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const items = serverMenuItems(server, canInvite && onInvite !== undefined).filter(
    (item) => item !== 'rename' || onRename !== undefined,
  );

  const close = (restoreFocus: boolean): void => {
    if (contextMode) onContextClose?.();
    else setButtonOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  // Abriu: foco no primeiro item. Clique fora fecha.
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
    // close muda a cada render; o efeito só depende de abrir/fechar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const buttons = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = (index + 1) % buttons.length;
    else if (event.key === 'ArrowUp') next = (index - 1 + buttons.length) % buttons.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      close(event.key === 'Escape');
      return;
    }
    if (next !== null && buttons.length > 0) {
      event.preventDefault();
      buttons[next]?.focus();
    }
  };

  const choose = (item: ServerMenuItem): void => {
    close(false);
    if (item === 'invite') onInvite?.();
    else if (item === 'rename') setRenameOpen(true);
    else setConfirmOpen(true);
  };

  if (items.length === 0 && !contextMode) return null;

  return (
    <div className={contextMode ? 'contents' : 'relative'}>
      {!contextMode && (
        <Tooltip content={TOOLTIPS.serverSettings}>
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          aria-label={TOOLTIPS.serverSettings}
          onClick={() => setButtonOpen((v) => !v)}
          className={cn(
            'inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[#22384f] bg-[#0f1b28] text-velt-text-secondary transition hover:border-velt-accent/50 hover:text-velt-text-primary',
            className,
          )}
        >
          <Settings className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        </Tooltip>
      )}

      {open && items.length > 0 && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={server.name}
          onKeyDown={onMenuKeyDown}
          className={cn(
            'z-50 min-w-48 rounded-xl border border-[#22384f] bg-[#0c131d] p-1 shadow-lg',
            contextMode ? 'fixed' : 'absolute right-0 mt-2',
          )}
          style={contextMode && contextPosition ? { left: contextPosition.x, top: contextPosition.y } : undefined}
        >
          {items.map((item) => (
            <button
              key={item}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => choose(item)}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm focus:outline-none',
                item === 'delete'
                  ? 'text-velt-error hover:bg-velt-error/10 focus:bg-velt-error/10'
                  : 'text-velt-text-primary hover:bg-white/5 focus:bg-white/5',
              )}
            >
              {item === 'delete' ? (
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              ) : item === 'rename' ? (
                <Pencil className="h-4 w-4 text-velt-accent" aria-hidden="true" />
              ) : (
                <Link2 className="h-4 w-4 text-velt-accent" aria-hidden="true" />
              )}
              {item === 'delete' ? DELETE_SERVER.menuItem : item === 'rename' ? LABEL_RENAME : LABELS.invitePeople}
            </button>
          ))}
        </div>
      )}

      {onRename && (
        <RenameServerDialog
          open={renameOpen}
          onOpenChange={setRenameOpen}
          currentName={server.name}
          onRename={onRename}
        />
      )}
      <DeleteServerDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        serverName={server.name}
        onDelete={onDelete}
        onDeleted={onDeleted}
      />
    </div>
  );
}
