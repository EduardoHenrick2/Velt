// client/src/components/layout/FriendsView.tsx
//
// Tela 2 — Amigos & DMs (espaço social completamente separado dos Hubs de Servidor):
// - Abas: Online / Todos / Pendentes + formulário "+ Adicionar Amigo"
// - Lista de amigos (sincronizada com membros online reais + amigos locais) com ações diretas DM / Ligar
// - Painel lateral direito de Mensagem Direta (DM) rápida
import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Check, MessageSquare, Phone, Send, UserPlus, Users, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { AuthUser, Channel, Member } from '../../types/api';
import { Avatar } from '../ui/Avatar';

type FriendFilter = 'online' | 'all' | 'pending';

interface FriendEntry {
  id: string;
  username: string;
  tag: string;
  avatarUrl: string | null;
  status: 'online' | 'offline' | 'pending';
  activity: string;
  fromPresence?: boolean;
}

interface DirectMessage {
  id: string;
  sender: string;
  isSelf: boolean;
  text: string;
  time: string;
}

export interface FriendsViewProps {
  currentUser: AuthUser;
  /** Membros online reais do servidor atual (excluindo o próprio usuário). */
  members: Member[];
  /** Sala de voz disponível para iniciar chamada rápida P2P. */
  primaryVoiceChannel: Channel | null;
  onStartCall: () => void;
  addFriendOpen?: boolean;
  onAddFriendOpenChange?: (open: boolean) => void;
}

const STORAGE_KEY = 'velt_custom_friends_v1';

function loadCustomFriends(): FriendEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as FriendEntry[]) : [];
  } catch {
    return [];
  }
}

function saveCustomFriends(list: FriendEntry[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Storage indisponível (modo privado/quota).
  }
}

function shortTag(id: string): string {
  const digits = id.replace(/[^0-9a-f]/gi, '').slice(-4).toUpperCase();
  return `#${digits || '0000'}`;
}

export function FriendsView({
  currentUser,
  members,
  primaryVoiceChannel,
  onStartCall,
  addFriendOpen: controlledAddOpen,
  onAddFriendOpenChange,
}: FriendsViewProps) {
  const [filter, setFilter] = useState<FriendFilter>('online');
  const [customFriends, setCustomFriends] = useState<FriendEntry[]>(() => loadCustomFriends());
  const [internalAddOpen, setInternalAddOpen] = useState(false);
  const [newFriendInput, setNewFriendInput] = useState('');
  const [addFeedback, setAddFeedback] = useState<string | null>(null);
  const [selectedFriendId, setSelectedFriendId] = useState<string | null>(null);
  const [dmInput, setDmInput] = useState('');
  const [threads, setThreads] = useState<Record<string, DirectMessage[]>>({});

  const addOpen = controlledAddOpen ?? internalAddOpen;
  const setAddOpen = (open: boolean) => {
    setInternalAddOpen(open);
    onAddFriendOpenChange?.(open);
  };

  // Combina membros online reais (sem o próprio usuário) + amigos adicionados manualmente.
  const allFriends = useMemo<FriendEntry[]>(() => {
    const presenceEntries: FriendEntry[] = members
      .filter((m) => m.userId !== currentUser.id)
      .map((m) => ({
        id: m.userId,
        username: m.username,
        tag: shortTag(m.userId),
        avatarUrl: m.avatarUrl,
        status: 'online',
        activity: primaryVoiceChannel
          ? `Online • Disponível para ${primaryVoiceChannel.name}`
          : 'Online • Disponível',
        fromPresence: true,
      }));

    const seen = new Set(presenceEntries.map((f) => f.username.toLowerCase()));
    const extras = customFriends.filter((f) => !seen.has(f.username.toLowerCase()));
    return [...presenceEntries, ...extras];
  }, [members, currentUser.id, primaryVoiceChannel, customFriends]);

  const onlineList = allFriends.filter((f) => f.status === 'online');
  const acceptedList = allFriends.filter((f) => f.status !== 'pending');
  const pendingList = allFriends.filter((f) => f.status === 'pending');

  const visibleFriends =
    filter === 'online' ? onlineList : filter === 'pending' ? pendingList : acceptedList;

  const selectedFriend =
    acceptedList.find((f) => f.id === selectedFriendId) ?? acceptedList[0] ?? null;

  const selectedMessages = selectedFriend ? threads[selectedFriend.id] ?? [] : [];

  const handleAddFriend = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newFriendInput.trim();
    if (!cleaned) return;

    const [rawName, rawTag] = cleaned.split('#');
    const username = rawName.trim();
    if (username.length < 2) {
      setAddFeedback('Digite pelo menos 2 caracteres para o nome de usuário.');
      return;
    }

    if (allFriends.some((f) => f.username.toLowerCase() === username.toLowerCase())) {
      setAddFeedback(`${username} já está na sua lista.`);
      return;
    }

    const entry: FriendEntry = {
      id: `local-${Date.now()}`,
      username,
      tag: rawTag ? `#${rawTag.trim().slice(0, 6)}` : `#${Math.floor(1000 + Math.random() * 9000)}`,
      avatarUrl: null,
      status: 'pending',
      activity: 'Pedido enviado • Aguardando confirmação',
    };

    const next = [entry, ...customFriends];
    setCustomFriends(next);
    saveCustomFriends(next);
    setNewFriendInput('');
    setAddFeedback(`Pedido enviado para ${username}.`);
    setFilter('pending');
  };

  const handleAcceptPending = (id: string) => {
    const next = customFriends.map((f) =>
      f.id === id ? { ...f, status: 'online' as const, activity: 'Online • Disponível' } : f,
    );
    setCustomFriends(next);
    saveCustomFriends(next);
    setSelectedFriendId(id);
    setFilter('online');
  };

  const handleRemovePending = (id: string) => {
    const next = customFriends.filter((f) => f.id !== id);
    setCustomFriends(next);
    saveCustomFriends(next);
  };

  const handleSendDm = (e: FormEvent) => {
    e.preventDefault();
    const text = dmInput.trim();
    if (!text || !selectedFriend) return;

    const now = new Date();
    const time = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const msg: DirectMessage = {
      id: `${Date.now()}`,
      sender: currentUser.username,
      isSelf: true,
      text,
      time,
    };

    setThreads((prev) => ({
      ...prev,
      [selectedFriend.id]: [...(prev[selectedFriend.id] ?? []), msg],
    }));
    setDmInput('');
  };

  const tabClass = (active: boolean) =>
    cn(
      'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
      active
        ? 'bg-velt-accent/14 font-semibold text-velt-accent'
        : 'text-[#8ba1b8] hover:bg-white/5 hover:text-velt-text-primary',
    );

  return (
    <main className="grid h-full min-h-0 grid-cols-1 lg:grid-cols-5">
      {/* Centro (3 cols): Filtros + Adicionar Amigo + Lista de Amigos */}
      <section
        aria-label="Lista de Amigos"
        className="flex min-h-0 flex-col gap-4 overflow-y-auto border-b border-velt-border p-4 sm:p-5 lg:col-span-3 lg:border-b-0 lg:border-r velt-scroll"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filtrar amigos">
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'online'}
              onClick={() => setFilter('online')}
              className={tabClass(filter === 'online')}
            >
              Online ({onlineList.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              onClick={() => setFilter('all')}
              className={tabClass(filter === 'all')}
            >
              Todos ({acceptedList.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'pending'}
              onClick={() => setFilter('pending')}
              className={tabClass(filter === 'pending')}
            >
              Pendentes ({pendingList.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setAddOpen(!addOpen);
              setAddFeedback(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-velt-accent px-3 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Adicionar Amigo</span>
          </button>
        </div>

        {/* Formulário inline de Adicionar Amigo */}
        {addOpen && (
          <form
            onSubmit={handleAddFriend}
            className="space-y-2 rounded-xl border border-velt-accent/30 bg-[#0b1520] p-3.5"
          >
            <div className="flex items-center justify-between">
              <label htmlFor="add-friend-input" className="text-xs font-semibold text-velt-text-primary">
                Adicionar por nome de usuário
              </label>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                aria-label="Fechar formulário"
                className="rounded p-0.5 text-velt-text-secondary hover:text-velt-text-primary"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                id="add-friend-input"
                type="text"
                value={newFriendInput}
                onChange={(e) => setNewFriendInput(e.target.value)}
                placeholder="Ex.: Lucas#0427"
                className="min-w-0 flex-1 rounded-xl border border-[#1e2f42] bg-[#0f1824] px-3 py-2 text-xs text-velt-text-primary outline-none focus:border-velt-accent"
              />
              <button
                type="submit"
                className="rounded-xl bg-velt-accent px-4 py-2 text-xs font-bold text-[#041016] transition hover:brightness-110"
              >
                Enviar pedido
              </button>
            </div>
            {addFeedback && <p className="text-xs text-velt-accent">{addFeedback}</p>}
          </form>
        )}

        {/* Lista de Amigos */}
        {visibleFriends.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border border-velt-border bg-velt-bg-secondary/60 p-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#132233] text-velt-accent">
              <Users className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-velt-text-primary">
                {filter === 'pending'
                  ? 'Nenhum pedido pendente'
                  : filter === 'online'
                    ? 'Nenhum amigo online agora'
                    : 'Sua lista de amigos está vazia'}
              </p>
              <p className="max-w-xs text-xs text-[#8ba1b8]">
                Membros online nos seus servidores aparecem aqui automaticamente, ou você pode
                adicionar amigos pelo nome.
              </p>
            </div>
          </div>
        ) : (
          <ul className="space-y-2.5" role="list">
            {visibleFriends.map((friend) => {
              const isSelected = selectedFriend?.id === friend.id && friend.status !== 'pending';
              const statusDot =
                friend.status === 'online'
                  ? 'bg-velt-success'
                  : friend.status === 'pending'
                    ? 'bg-velt-warning'
                    : 'bg-[#64748b]';

              return (
                <li
                  key={friend.id}
                  className={cn(
                    'flex items-center justify-between gap-3 rounded-xl border p-3 transition-colors',
                    isSelected
                      ? 'border-velt-accent/45 bg-[#101c28]'
                      : 'border-[#172433] bg-velt-bg-secondary hover:border-velt-accent/35',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="relative shrink-0">
                      <Avatar
                        name={friend.username}
                        size={32}
                        src={friend.avatarUrl}
                        className="h-9 w-9 border-velt-bg-secondary"
                        decorative
                      />
                      <span
                        className={cn(
                          'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-velt-bg-secondary',
                          statusDot,
                        )}
                        aria-hidden="true"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-velt-text-primary">
                        {friend.username}{' '}
                        <span className="font-mono font-normal text-[#5c7288]">{friend.tag}</span>
                      </div>
                      <div className="truncate text-xs text-[#8ba1b8]">{friend.activity}</div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {friend.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleAcceptPending(friend.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-velt-accent px-2.5 py-1.5 text-xs font-bold text-[#041016] transition hover:brightness-110"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          Aceitar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemovePending(friend.id)}
                          aria-label={`Recusar ${friend.username}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#203247] bg-[#111c29] text-velt-text-secondary hover:text-velt-error"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setSelectedFriendId(friend.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#203247] bg-[#111c29] px-2.5 py-1.5 text-xs font-medium text-velt-text-primary transition hover:border-velt-accent/40 hover:bg-white/5"
                        >
                          <MessageSquare className="h-3.5 w-3.5 text-velt-accent" aria-hidden="true" />
                          <span>DM</span>
                        </button>
                        <button
                          type="button"
                          onClick={onStartCall}
                          disabled={!primaryVoiceChannel}
                          title={
                            primaryVoiceChannel
                              ? `Iniciar chamada P2P em ${primaryVoiceChannel.name}`
                              : 'Crie um servidor com sala de voz para ligar'
                          }
                          aria-label={`Ligar para ${friend.username}`}
                          className="inline-flex h-7 w-8 items-center justify-center rounded-lg bg-velt-accent/14 text-velt-accent transition hover:bg-velt-accent/25 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Direita (2 cols): Painel de DM Direta */}
      <aside
        aria-label="Mensagem direta"
        className="flex min-h-[280px] flex-col justify-between bg-[#090f17] p-4 lg:col-span-2 lg:min-h-0"
      >
        {selectedFriend ? (
          <>
            <div className="flex min-h-0 flex-1 flex-col">
              {/* Cabeçalho da DM */}
              <div className="flex items-center justify-between gap-2 border-b border-velt-border pb-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar
                    name={selectedFriend.username}
                    size={32}
                    src={selectedFriend.avatarUrl}
                    className="h-9 w-9 border-[#090f17]"
                    decorative
                  />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-velt-text-primary">
                      {selectedFriend.username}
                    </div>
                    <div className="truncate text-xs text-[#4ade80]">{selectedFriend.activity}</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onStartCall}
                  disabled={!primaryVoiceChannel}
                  title="Ligar P2P"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-velt-accent/14 px-2.5 py-1.5 text-xs font-semibold text-velt-accent transition hover:bg-velt-accent/25 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ligar</span>
                </button>
              </div>

              {/* Mensagens */}
              <div className="flex-1 space-y-2.5 overflow-y-auto py-3 text-xs velt-scroll">
                {selectedMessages.length === 0 ? (
                  <div className="rounded-xl border border-velt-border bg-[#0c131d] p-3 text-[#8ba1b8]">
                    Inicie uma conversa direta com{' '}
                    <strong className="text-velt-text-primary">{selectedFriend.username}</strong> ou
                    clique em <strong className="text-velt-accent">Ligar</strong> para abrir uma
                    chamada P2P.
                  </div>
                ) : (
                  selectedMessages.map((m) => (
                    <div
                      key={m.id}
                      className={cn(
                        'max-w-[85%] rounded-xl p-2.5',
                        m.isSelf
                          ? 'ml-auto border border-velt-accent/25 bg-velt-accent/14'
                          : 'bg-[#111c29]',
                      )}
                    >
                      <div className="mb-0.5 flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            'font-semibold',
                            m.isSelf ? 'text-velt-accent' : 'text-[#60a5fa]',
                          )}
                        >
                          {m.sender}
                        </span>
                        <span className="font-mono text-[10px] text-[#5c7288]">{m.time}</span>
                      </div>
                      <div className="break-words text-velt-text-primary">{m.text}</div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Composer da DM */}
            <form
              onSubmit={handleSendDm}
              className="flex items-center gap-2 border-t border-velt-border pt-3"
            >
              <input
                type="text"
                value={dmInput}
                onChange={(e) => setDmInput(e.target.value)}
                placeholder={`Mensagem direta para ${selectedFriend.username}...`}
                className="min-w-0 flex-1 rounded-xl border border-[#1e2f42] bg-[#0f1824] px-3 py-2 text-xs text-velt-text-primary outline-none focus:border-velt-accent"
              />
              <button
                type="submit"
                aria-label="Enviar mensagem direta"
                className="inline-flex h-8 w-9 shrink-0 items-center justify-center rounded-xl bg-velt-accent text-[#041016] transition hover:brightness-110"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
            <MessageSquare className="h-6 w-6 text-[#5c7288]" aria-hidden="true" />
            <p className="text-xs text-[#8ba1b8]">
              Selecione um amigo à esquerda para abrir uma conversa direta.
            </p>
          </div>
        )}
      </aside>
    </main>
  );
}
