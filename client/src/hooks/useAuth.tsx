// client/src/hooks/useAuth.tsx
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, api, setTokenRefresher, setUnauthorizedHandler } from '../services/api';
import {
  browserLock,
  browserSessionStorage,
  clearSession,
  createSessionRefresher,
  isTokenExpired,
  loadSession,
  msUntilExpiry,
  refreshDelayMs,
  resolveSessionExpiration,
  saveSession,
  SESSION_KEY,
  SessionEndedError,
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
   * Renova a sessão agora (ex.: um WebSocket recebeu 4005). Devolve o access
   * token novo, ou null se a sessão acabou (nesse caso o app já voltou ao login).
   */
  refreshSession: () => Promise<string | null>;
  /**
   * Atualiza os dados da conta logada (ex.: avatarUrl depois do upload) sem
   * trocar o token. Salva na sessão: outras abas acompanham. Sem login, não faz nada.
   */
  updateUser: (patch: Partial<Pick<AuthUser, 'username' | 'avatarUrl'>>) => void;
  /** True quando a sessão expirou durante chamada ativa (modal sem derrubar WebRTC/mídia). */
  sessionExpired: boolean;
  /** Informa se há chamada de voz/vídeo ativa no momento. */
  setCallActive: (active: boolean) => void;
  /** Marca sessão expirada (ex.: CloseCode.Unauthorized 4005 no WebSocket da sala). */
  markSessionExpired: () => void;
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
  const [sessionExpired, setSessionExpired] = useState(false);
  // Sessão mais recente para callbacks que não devem mudar a cada renovação.
  const sessionRef = useRef<Session | null>(session);
  sessionRef.current = session;
  const callActiveRef = useRef(false);
  const sessionExpiredRef = useRef(sessionExpired);
  sessionExpiredRef.current = sessionExpired;

  const dropLocal = useCallback((): void => {
    clearSession(browserSessionStorage());
    setSession(null);
    setSessionExpired(false);
    // Os servidores e canais em cache são da conta que saiu.
    queryClient.clear();
  }, [queryClient]);

  const handleSessionExpired = useCallback((): void => {
    const decision = resolveSessionExpiration(callActiveRef.current);
    if (decision.shouldDropLocal) {
      dropLocal();
      return;
    }
    if (decision.sessionExpired) {
      // Remove apenas do storage para que uma nova janela /login exiba o formulário de login,
      // mantendo a sessão em memória para preservar App/RoomView e a chamada WebRTC ativa.
      clearSession(browserSessionStorage());
      setSessionExpired(true);
    }
  }, [dropLocal]);

  const setCallActive = useCallback(
    (active: boolean): void => {
      callActiveRef.current = active;
      if (!active && sessionExpiredRef.current) {
        dropLocal();
      }
    },
    [dropLocal],
  );

  const logout = useCallback((): void => {
    // Revoga no servidor (derruba os sockets desta sessão); sem esperar a resposta.
    const refreshToken = sessionRef.current?.refreshToken;
    if (refreshToken) void api.logout(refreshToken).catch(() => undefined);
    dropLocal();
  }, [dropLocal]);

  // Renovação serializada entre abas (Web Locks; reserva no localStorage).
  const refresher = useMemo(() => {
    const storage = browserSessionStorage();
    const owner = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random());
    return createSessionRefresher({
      lock: browserLock(storage, owner),
      read: () => loadSession(storage),
      write: (next) => saveSession(storage, next),
      clear: () => clearSession(storage),
      call: async (refreshToken) => {
        try {
          const res = await api.refresh(refreshToken);
          if (!res.refreshToken) throw new SessionEndedError();
          return { token: res.token, refreshToken: res.refreshToken, user: res.user };
        } catch (error) {
          if (error instanceof ApiError && error.status === 401) throw new SessionEndedError();
          throw error;
        }
      },
    });
  }, []);

  const refreshSession = useCallback(async (): Promise<string | null> => {
    const known = sessionRef.current;
    if (!known?.refreshToken) return null;
    try {
      const next = await refresher(known);
      if (!next) {
        handleSessionExpired();
        return null;
      }
      setSession(next);
      setSessionExpired(false);
      return next.token;
    } catch {
      // Sem rede: mantém a sessão; tenta de novo no próximo agendamento.
      return null;
    }
  }, [refresher, handleSessionExpired]);

  const accept = useCallback((response: AuthResponse): void => {
    const next: Session = response.refreshToken
      ? { token: response.token, user: response.user, refreshToken: response.refreshToken }
      : { token: response.token, user: response.user };
    saveSession(browserSessionStorage(), next);
    setSession(next);
    setSessionExpired(false);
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

  // O servidor recusou o token mesmo depois de renovar: volta ao login (ou abre modal se em chamada).
  useEffect(() => {
    setUnauthorizedHandler(handleSessionExpired);
    return () => setUnauthorizedHandler(null);
  }, [handleSessionExpired]);

  // 401 numa chamada REST: o api.ts pede UMA renovação e repete.
  useEffect(() => {
    setTokenRefresher(async (stale) => {
      const current = sessionRef.current;
      // Outra renovação já trocou o token: usa o atual.
      if (current && current.token !== stale && !isTokenExpired(current.token)) return current.token;
      return refreshSession();
    });
    return () => setTokenRefresher(null);
  }, [refreshSession]);

  const token = session?.token ?? null;
  const hasRefresh = Boolean(session?.refreshToken);
  useEffect(() => {
    if (!token) return;
    if (!hasRefresh) {
      // Login antigo, sem sessão renovável: sai quando o token vence (ou sinaliza se em chamada).
      const timer = window.setTimeout(handleSessionExpired, Math.min(msUntilExpiry(token), MAX_TIMER_MS));
      return () => window.clearTimeout(timer);
    }
    // Renova por volta de 80% da validade (na hora, se já venceu ao abrir o app).
    const timer = window.setTimeout(() => void refreshSession(), Math.min(refreshDelayMs(token), MAX_TIMER_MS));
    // Ao voltar de segundo plano (timers podem ter atrasado), confere de novo.
    const onVisible = (): void => {
      if (document.visibilityState === 'visible' && refreshDelayMs(token) === 0) void refreshSession();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token, hasRefresh, handleSessionExpired, refreshSession]);

  // Outra aba entrou ou saiu: acompanha (em chamada ativa, preserva render e sinaliza modal).
  useEffect(() => {
    const onStorage = (event: StorageEvent): void => {
      if (event.key !== SESSION_KEY && event.key !== null) return;
      const next = loadSession(browserSessionStorage());
      if (next !== null) {
        setSession(next);
        setSessionExpired(false);
        return;
      }
      if (callActiveRef.current) {
        setSessionExpired(true);
        return;
      }
      setSession(null);
      setSessionExpired(false);
      queryClient.clear();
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
    () => ({
      user: session?.user ?? null,
      token,
      login,
      register,
      logout,
      refreshSession,
      updateUser,
      sessionExpired,
      setCallActive,
      markSessionExpired: handleSessionExpired,
    }),
    [session, token, login, register, logout, refreshSession, updateUser, sessionExpired, setCallActive, handleSessionExpired],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Acesso ao login. Só funciona dentro de <AuthProvider>. */
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth precisa estar dentro de <AuthProvider>.');
  return context;
}
