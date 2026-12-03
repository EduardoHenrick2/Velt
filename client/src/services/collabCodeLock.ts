// client/src/services/collabCodeLock.ts
//
// Trava de edição do Código ao vivo (T36). Antes, duas pessoas digitando ao
// mesmo tempo mandavam patches com posições do próprio texto e cada lado
// aplicava o do outro sobre um texto diferente: as edições se perdiam ou
// corrompiam o código. Agora só uma pessoa edita por vez:
//
// - Digitar com a trava livre pega a trava (explícito com 'acquire' ou
//   implícito: o primeiro patch de alguém com a trava livre conta como pegar,
//   para clientes antigos que não mandam 'acquire').
// - Edição de quem não tem a trava é ignorada.
// - A trava se solta sozinha com LOCK_IDLE_MS sem atividade (+ folga), quando a
//   pessoa libera ou quando ela sai da sala.
// - Duas pessoas pegando ao mesmo tempo: vence o 'acquiredAt' menor (o mesmo
//   número em todos os lados, porque vem na mensagem); empate, o menor userId.
//   O vencedor reenvia o código inteiro (resyncNeeded) para todos convergirem.
// - Mensagens duplicadas ou fora de ordem do mesmo usuário são ignoradas (seq).
//
// Puro (relógio por parâmetro), para o node --test.

/** Sem digitar por este tempo, quem tem a trava a libera. */
export const LOCK_IDLE_MS = 10_000;
/** Folga para os outros considerarem a trava vencida (atraso de rede, timer atrasado). */
export const LOCK_GRACE_MS = 3_000;

export interface CodeLock {
  holderId: string | null;
  holderName: string | null;
  /** Quando o dono pegou a trava (relógio dele, vem na mensagem): desempate. */
  acquiredAt: number;
  /** Última atividade do dono (relógio local de quem recebe). */
  lastActivity: number;
  /** Último seq visto de cada usuário (descarta duplicadas/atrasadas). */
  lastSeq: Readonly<Record<string, number>>;
  /** Este lado venceu um conflito e precisa reenviar o código inteiro. */
  resyncNeeded: boolean;
}

export const FREE_LOCK: CodeLock = Object.freeze({
  holderId: null,
  holderName: null,
  acquiredAt: 0,
  lastActivity: 0,
  lastSeq: Object.freeze({}),
  resyncNeeded: false,
}) as CodeLock;

export interface LockMessage {
  action: 'acquire' | 'release';
  userId: string;
  name: string;
  /** Sequência por usuário, crescente. */
  seq: number;
  /** Momento em que pegou a trava (relógio de quem pegou). */
  acquiredAt: number;
}

/** Dono atual, ou null se livre ou vencida por inatividade. */
export function lockHolder(lock: CodeLock, now: number): { id: string; name: string } | null {
  if (lock.holderId === null) return null;
  if (now - lock.lastActivity > LOCK_IDLE_MS + LOCK_GRACE_MS) return null;
  return { id: lock.holderId, name: lock.holderName ?? '' };
}

/** `userId` pode editar agora? (trava livre, vencida ou dele). */
export function canEdit(lock: CodeLock, userId: string, now: number): boolean {
  const holder = lockHolder(lock, now);
  return holder === null || holder.id === userId;
}

/** a vence b? acquiredAt menor; empate, userId menor. */
function wins(a: { id: string; at: number }, b: { id: string; at: number }): boolean {
  return a.at < b.at || (a.at === b.at && a.id < b.id);
}

/**
 * Aplica uma mensagem de trava (local ou remota). `localId` é você: se você
 * tinha a trava e vence um conflito, marca resyncNeeded.
 */
export function applyLockMessage(lock: CodeLock, msg: LockMessage, now: number, localId: string): CodeLock {
  const seen = lock.lastSeq[msg.userId];
  if (seen !== undefined && msg.seq <= seen) return lock; // duplicada ou atrasada
  const base: CodeLock = { ...lock, lastSeq: { ...lock.lastSeq, [msg.userId]: msg.seq } };

  if (msg.action === 'release') {
    if (base.holderId !== msg.userId) return base;
    return { ...base, holderId: null, holderName: null, acquiredAt: 0, resyncNeeded: false };
  }

  const holder = lockHolder(base, now);
  if (holder === null || holder.id === msg.userId) {
    return {
      ...base,
      holderId: msg.userId,
      holderName: msg.name,
      acquiredAt: holder?.id === msg.userId ? Math.min(base.acquiredAt, msg.acquiredAt) : msg.acquiredAt,
      lastActivity: now,
      resyncNeeded: false,
    };
  }

  // Conflito: duas pessoas pegaram ao mesmo tempo.
  if (wins({ id: msg.userId, at: msg.acquiredAt }, { id: holder.id, at: base.acquiredAt })) {
    return {
      ...base,
      holderId: msg.userId,
      holderName: msg.name,
      acquiredAt: msg.acquiredAt,
      lastActivity: now,
      resyncNeeded: false,
    };
  }
  // O dono atual fica. Se o dono é você, reenvie o código para o outro descartar o que digitou.
  return { ...base, resyncNeeded: holder.id === localId };
}

/**
 * Chegou uma edição (patch/código inteiro) de `userId`. Com a trava livre, ela
 * conta como pegar a trava (cliente antigo); de quem tem a trava, renova a
 * atividade; de outra pessoa, é recusada.
 */
export function applyCodeEdit(
  lock: CodeLock,
  userId: string,
  name: string,
  now: number,
): { lock: CodeLock; accept: boolean } {
  const holder = lockHolder(lock, now);
  if (holder !== null && holder.id !== userId) return { lock, accept: false };
  if (holder === null) {
    return {
      lock: { ...lock, holderId: userId, holderName: name, acquiredAt: now, lastActivity: now, resyncNeeded: false },
      accept: true,
    };
  }
  return { lock: { ...lock, lastActivity: now }, accept: true };
}

/** Quem saiu da sala solta a trava na hora. */
export function releaseOnLeave(lock: CodeLock, userId: string): CodeLock {
  if (lock.holderId !== userId) return lock;
  return { ...lock, holderId: null, holderName: null, acquiredAt: 0, resyncNeeded: false };
}

/** O reenvio do código depois de um conflito foi feito. */
export function resyncDone(lock: CodeLock): CodeLock {
  return lock.resyncNeeded ? { ...lock, resyncNeeded: false } : lock;
}
