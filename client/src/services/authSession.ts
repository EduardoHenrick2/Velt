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
  token: string;
  user: AuthUser;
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
}

/** Lê as claims sem verificar a assinatura (quem verifica é o servidor). Null se malformado. */
export function readClaims(token: string): TokenClaims | null {
  try {
    const raw = jwtDecode<Record<string, unknown>>(token);
    const { sub, username, exp } = raw;
    if (typeof sub !== 'string' || sub === '') return null;
    if (typeof username !== 'string' || username === '') return null;
    if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
    return { sub, username, exp };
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
    const { token, user } = raw as Record<string, unknown>;
    if (typeof token !== 'string' || !isAuthUser(user)) return null;
    if (isTokenExpired(token, nowMs) || tokenUserId(token) !== user.id) return null;
    return { token, user };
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
