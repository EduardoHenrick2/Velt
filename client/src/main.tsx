import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import './styles/globals.css';
import { AuthProvider } from './hooks/useAuth';
import { AppRoutes } from './routes/AppRoutes';
import { ApiError } from './services/api';

// No app desktop (Tauri), limpa qualquer Service Worker / cache Workbox de builds
// anteriores para garantir que reinstalar o .exe sempre mostre a versão nova.
// Na web, recarrega automaticamente uma única vez quando um novo Service Worker assume o controle.
function setupServiceWorkerLifecycle(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const isTauri = '__TAURI_INTERNALS__' in window || window.location.hostname === 'tauri.localhost';

  if (isTauri) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    void navigator.serviceWorker
      .getRegistrations()
      .then(async (regs) => {
        if (regs.length === 0) return;
        await Promise.all(regs.map((r) => r.unregister()));
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if (hadController) window.location.reload();
      })
      .catch(() => undefined);
    return;
  }

  let hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
}
setupServiceWorkerLifecycle();

// Erros 4xx não melhoram tentando de novo (sem login, sem acesso); falha de rede e 5xx sim.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failures, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failures < 2,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
  },
});

const container = document.getElementById('root');
if (!container) {
  throw new Error('Elemento #root não encontrado');
}

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
