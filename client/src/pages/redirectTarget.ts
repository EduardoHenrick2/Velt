// client/src/pages/redirectTarget.ts

/** Só o app e a página de convite: /app... e /invite/CODIGO. //host não passa. */
function isInternalTarget(path: string): boolean {
  return path === '/app' || path.startsWith('/app/') || path.startsWith('/invite/');
}

/**
 * Para onde ir depois do login: a página protegida que o usuário tentou abrir
 * (guardada em `location.state.from` pelo ProtectedRoute) ou /app.
 * Só aceita caminhos internos do app, para ninguém montar um link que mande o
 * usuário para fora depois de entrar.
 */
export function redirectTarget(state: unknown): string {
  if (typeof state === 'object' && state !== null) {
    const from = (state as Record<string, unknown>)['from'];
    if (typeof from === 'string' && isInternalTarget(from)) return from;
  }
  return '/app';
}
