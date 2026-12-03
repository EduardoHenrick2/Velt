// client/src/services/authSession.ts
//
// Sessão de login: leitura do JWT e persistência (localStorage). Sem dependência
// de `import.meta.env`, para os testes (node --test) importarem direto.
//
// Segurança: o token fica no localStorage (web e Tauri), então um XSS poderia
// lê-lo. Por isso o app não usa innerHTML nem HTML de terceiros, e o token vale
// só JWT_TTL no servidor. O servidor, e não este arquivo, é quem decide se o
// token é válido: aqui só se descarta o que já expirou.

import { jwtDecode } from 'jwt-decode';
import type { AuthUser } from '../types/api';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface Session {
  /** Access token (JWT curto, ~15 min). */
  token: string;
  user: AuthUser;
  /**
   * Refresh token da sessão (protocol.md, "Sessão e renovação"). Ausente em
   * logins antigos (antes das sessões): esses saem quando o token vence.
   */
  refreshToken?: string;
}

export const SESSION_KEY = 'velt.session.v1';

/** Margem para não usar um token que expira no meio da chamada de rede. */
const EXPIRY_SKEW_SECONDS = 30;

export interface TokenClaims {
  /** Id da conta (claim `sub`). É também o `userId` na sala de voz. */
  sub: string;
  username: string;
  /** Expiração, em segundos desde 1970. */
  exp: number;
  /** Emissão, em segundos desde 1970 (ausente em tokens malformados de teste). */
  iat?: number;
}

/** Lê as claims sem verificar a assinatura (quem verifica é o servidor). Null se malformado. */
export function readClaims(token: string): TokenClaims | null {
  try {
    const raw = jwtDecode<Record<string, unknown>>(token);
    const { sub, username, exp, iat } = raw;
    if (typeof sub !== 'string' || sub === '') return null;
    if (typeof username !== 'string' || username === '') return null;
    if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
    return typeof iat === 'number' && Number.isFinite(iat) ? { sub, username, exp, iat } : { sub, username, exp };
  } catch {
    return null;
  }
}

/** Id da conta dentro do token, ou null se o token não for legível. */
export function tokenUserId(token: string): string | null {
  return readClaims(token)?.sub ?? null;
}

/** Token ilegível ou vencido (com margem) conta como expirado. */
export function isTokenExpired(token: string, nowMs: number = Date.now()): boolean {
  const claims = readClaims(token);
  if (!claims) return true;
  return claims.exp * 1000 <= nowMs + EXPIRY_SKEW_SECONDS * 1000;
}

/** Milissegundos até o token vencer (0 se já venceu ou ilegível). */
export function msUntilExpiry(token: string, nowMs: number = Date.now()): number {
  const claims = readClaims(token);
  if (!claims) return 0;
  return Math.max(0, claims.exp * 1000 - nowMs);
}

function isAuthUser(value: unknown): value is AuthUser {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v['id'] === 'string' && typeof v['username'] === 'string' && typeof v['email'] === 'string';
}

/**
 * Sessão salva, ou null se não houver, estiver corrompida, vencida ou o token
 * não for da conta guardada. Nunca lança.
 */
export function loadSession(storage: StorageLike | null, nowMs: number = Date.now()): Session | null {
  try {
    const text = storage?.getItem(SESSION_KEY);
    if (!text) return null;
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== 'object' || raw === null) return null;
    const { token, user, refreshToken } = raw as Record<string, unknown>;
    if (typeof token !== 'string' || !isAuthUser(user)) return null;
    if (tokenUserId(token) !== user.id) return null;
    const hasRefresh = typeof refreshToken === 'string' && refreshToken !== '';
    // Com refresh token, um access token vencido ainda serve: é renovado ao abrir.
    if (!hasRefresh && isTokenExpired(token, nowMs)) return null;
    return hasRefresh ? { token, user, refreshToken } : { token, user };
  } catch {
    return null;
  }
}

/** Salva a sessão. Falha de armazenamento (modo privado, cota) não derruba o login. */
export function saveSession(storage: StorageLike | null, session: Session): void {
  try {
    storage?.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Sem persistência: o usuário só precisará entrar de novo ao reabrir o app.
  }
}

export function clearSession(storage: StorageLike | null): void {
  try {
    storage?.removeItem(SESSION_KEY);
  } catch {
    // Nada a fazer.
  }
}

/** localStorage, ou null onde o acesso é bloqueado. */
export function browserSessionStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Renovação silenciosa (protocol.md, "Sessão e renovação")
// ---------------------------------------------------------------------------

/** Fração da validade do access token em que a renovação é agendada. */
export const REFRESH_AT_FRACTION = 0.8;

/**
 * Em quantos ms renovar: por volta de 80% da validade do token, adiantado em
 * até 10% (random) para várias abas não baterem juntas. 0 = agora (vencido,
 * perto de vencer ou ilegível).
 */
export function refreshDelayMs(token: string, nowMs: number = Date.now(), random: () => number = Math.random): number {
  const claims = readClaims(token);
  if (!claims) return 0;
  const expMs = claims.exp * 1000;
  const iatMs = (claims.iat ?? claims.exp - 15 * 60) * 1000;
  const lifetime = Math.max(0, expMs - iatMs);
  const target = iatMs + lifetime * REFRESH_AT_FRACTION - lifetime * 0.1 * random();
  return Math.max(0, Math.min(target, expMs - EXPIRY_SKEW_SECONDS * 1000) - nowMs);
}

/** Executa `fn` com a trava `name` (exclusiva entre abas). */
export type LockFn = <T>(name: string, fn: () => Promise<T>) => Promise<T>;

/** Erro de renovação recusada pelo servidor (sessão acabou): sair. */
export class SessionEndedError extends Error {
  constructor() {
    super('sessão expirada');
    this.name = 'SessionEndedError';
  }
}

export interface SessionExpirationDecision {
  sessionExpired: boolean;
  /** Limpa a sessão local e desmonta o app imediatamente fora de chamada ativa. */
  shouldDropLocal: boolean;
}

/**
 * Decide como reagir a uma falha definitiva de sessão (401, `SessionEndedError`
 * ou fechamento 4005). Em chamada ativa, preserva a sessão em memória para não
 * desmontar a sala nem encerrar WebRTC/mídia, sinalizando `sessionExpired`.
 */
export function resolveSessionExpiration(callActive: boolean): SessionExpirationDecision {
  return callActive
    ? { sessionExpired: true, shouldDropLocal: false }
    : { sessionExpired: false, shouldDropLocal: true };
}

export interface RefreshResult {
  token: string;
  refreshToken: string;
  user: AuthUser;
}

export interface RefresherDeps {
  lock: LockFn;
  /** Sessão salva agora (relida DEPOIS de pegar a trava). */
  read(): Session | null;
  write(session: Session): void;
  clear(): void;
  /** POST /api/auth/refresh. Lança SessionEndedError se o servidor recusar (401). */
  call(refreshToken: string): Promise<RefreshResult>;
}

export const REFRESH_LOCK = 'velt-refresh';

/**
 * Cria a função que renova a sessão sem nunca apresentar o mesmo refresh
 * token duas vezes (o servidor revoga a sessão inteira no reuso, sem janela de
 * tolerância): pega a trava entre abas, RELÊ o armazenamento e, se outra aba
 * já renovou (refresh token diferente do que esta aba conhecia), usa o par
 * novo sem chamar o servidor.
 *
 * Devolve a sessão renovada, ou null se a sessão acabou (já limpa). Falha de
 * rede lança o erro e mantém a sessão (tenta de novo depois).
 */
export function createSessionRefresher(deps: RefresherDeps): (known: Session) => Promise<Session | null> {
  return (known) =>
    deps.lock(REFRESH_LOCK, async () => {
      const current = deps.read();
      if (!current || !current.refreshToken) return null;
      if (current.refreshToken !== known.refreshToken || current.user.id !== known.user.id) return current;
      try {
        const next = await deps.call(current.refreshToken);
        const session: Session = { token: next.token, user: next.user, refreshToken: next.refreshToken };
        deps.write(session);
        return session;
      } catch (error) {
        if (error instanceof SessionEndedError) {
          deps.clear();
          return null;
        }
        throw error;
      }
    });
}



export interface LeaseLockOptions {
  storage: StorageLike | null;
  /** Identifica esta aba. */
  owner: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Validade da trava, para uma aba que morreu segurando-a não travar as outras. */
  leaseMs?: number;
  /** Desiste de esperar e segue (melhor que travar o app). */
  maxWaitMs?: number;
  /** Avisa outras abas que a trava foi solta (BroadcastChannel), para acordarem antes. */
  onRelease?: () => void;
}

const LEASE_KEY = 'velt.refresh.lock';

/**
 * Trava de reserva para navegadores sem Web Locks: dentro da aba, uma fila
 * (promises encadeadas); entre abas, um "aluguel" no localStorage (dono +
 * validade) gravado e relido antes de valer. O aviso de liberação pode ir por
 * BroadcastChannel (`onRelease`).
 */
export function createLeaseLock(options: LeaseLockOptions): LockFn {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const leaseMs = options.leaseMs ?? 10_000;
  const maxWaitMs = options.maxWaitMs ?? 15_000;
  let queue: Promise<unknown> = Promise.resolve();

  const readLease = (): { owner: string; until: number } | null => {
    try {
      const raw = options.storage?.getItem(LEASE_KEY);
      if (!raw) return null;
      const v = JSON.parse(raw) as { owner?: unknown; until?: unknown };
      return typeof v.owner === 'string' && typeof v.until === 'number' ? { owner: v.owner, until: v.until } : null;
    } catch {
      return null;
    }
  };

  const acquire = async (): Promise<void> => {
    if (!options.storage) return;
    const deadline = now() + maxWaitMs;
    while (now() < deadline) {
      const lease = readLease();
      if (!lease || lease.until <= now() || lease.owner === options.owner) {
        try {
          options.storage.setItem(LEASE_KEY, JSON.stringify({ owner: options.owner, until: now() + leaseMs }));
        } catch {
          return;
        }
        // Outra aba pode ter gravado ao mesmo tempo: só vale se ainda for nosso.
        await sleep(25);
        if (readLease()?.owner === options.owner) return;
      }
      await sleep(50 + Math.floor(Math.random() * 100));
    }
  };

  const release = (): void => {
    try {
      if (readLease()?.owner === options.owner) options.storage?.removeItem(LEASE_KEY);
    } catch {
      // Nada a fazer: a trava vence sozinha.
    }
    options.onRelease?.();
  };

  return <T>(_name: string, fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(async () => {
      await acquire();
      try {
        return await fn();
      } finally {
        release();
      }
    });
    queue = run.catch(() => undefined);
    return run;
  };
}

interface NavigatorLocks {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

/** Web Locks quando existe (todos os navegadores atuais e WebView2/WKWebView); senão, o aluguel no storage. */
export function browserLock(storage: StorageLike | null, owner: string): LockFn {
  const locks = (typeof navigator !== 'undefined' ? (navigator as { locks?: NavigatorLocks }).locks : undefined) ?? null;
  if (locks && typeof locks.request === 'function') {
    return <T>(name: string, fn: () => Promise<T>) => locks.request<T>(name, fn);
  }
  let channel: BroadcastChannel | null = null;
  try {
    channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('velt-auth') : null;
  } catch {
    channel = null;
  }
  return createLeaseLock({ storage, owner, onRelease: () => channel?.postMessage('refresh-released') });
}
