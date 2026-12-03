// client/src/hooks/useAuth.tsx
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, setUnauthorizedHandler } from '../services/api';
import {
  browserSessionStorage,
  clearSession,
  loadSession,
  msUntilExpiry,
  saveSession,
  SESSION_KEY,
} from '../services/authSession';
import type { Session } from '../services/authSession';
import type { AuthResponse, AuthUser } from '../types/api';

export interface AuthContextValue {
  /** Conta logada, ou null. */
  user: AuthUser | null;
  /** JWT da conta, ou null. Vai no header das chamadas REST e na conexão WebSocket. */
  token: string | null;
  /** Lança ApiError (mensagem pronta para a tela) se as credenciais forem recusadas. */
  login: (email: string, password: string) => Promise<void>;
  register: (username: string, email: string, password: string, termsVersion?: string) => Promise<void>;
  logout: () => void;
  /**
   * Atualiza os dados da conta logada (ex.: avatarUrl depois do upload) sem
   * trocar o token. Salva na sessão: outras abas acompanham. Sem login, não faz nada.
   */
  updateUser: (patch: Partial<Pick<AuthUser, 'username' | 'avatarUrl'>>) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** setTimeout aceita no máximo 2^31-1 ms (~24,8 dias). */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * Estado de login do app. A sessão fica no localStorage e é descartada quando
 * vence, quando o servidor recusa o token e quando outra aba sai.
 * Precisa estar dentro do QueryClientProvider: sair limpa o cache de dados.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(() => loadSession(browserSessionStorage()));

  const logout = useCallback((): void => {
    clearSession(browserSessionStorage());
    setSession(null);
    // Os servidores e canais em cache são da conta que saiu.
    queryClient.clear();
  }, [queryClient]);

  const accept = useCallback((response: AuthResponse): void => {
    const next: Session = { token: response.token, user: response.user };
    saveSession(browserSessionStorage(), next);
    setSession(next);
  }, []);

  const login = useCallback(
    async (email: string, password: string): Promise<void> => {
      accept(await api.login(email, password));
    },
    [accept],
  );

  const register = useCallback(
    async (username: string, email: string, password: string, termsVersion?: string): Promise<void> => {
      accept(await api.register(username, email, password, termsVersion));
    },
    [accept],
  );

  // O servidor recusou o token em uma chamada autenticada.
  useEffect(() => {
    setUnauthorizedHandler(logout);
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  // Sai sozinho quando o token vence, em vez de esperar o primeiro erro 401.
  const token = session?.token ?? null;
  useEffect(() => {
    if (!token) return;
    const timer = window.setTimeout(logout, Math.min(msUntilExpiry(token), MAX_TIMER_MS));
    return () => window.clearTimeout(timer);
  }, [token, logout]);

  // Outra aba entrou ou saiu: acompanha.
  useEffect(() => {
    const onStorage = (event: StorageEvent): void => {
      if (event.key !== SESSION_KEY && event.key !== null) return;
      const next = loadSession(browserSessionStorage());
      setSession(next);
      if (next === null) queryClient.clear();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [queryClient]);

  const updateUser = useCallback((patch: Partial<Pick<AuthUser, 'username' | 'avatarUrl'>>): void => {
    setSession((current) => {
      if (!current) return current;
      const next: Session = { ...current, user: { ...current.user, ...patch } };
      saveSession(browserSessionStorage(), next);
      return next;
    });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user: session?.user ?? null, token, login, register, logout, updateUser }),
    [session, token, login, register, logout, updateUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Acesso ao login. Só funciona dentro de <AuthProvider>. */
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth precisa estar dentro de <AuthProvider>.');
  return context;
}
