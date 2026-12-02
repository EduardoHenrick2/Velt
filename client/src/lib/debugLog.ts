// client/src/lib/debugLog.ts
//
// Log de diagnóstico (ICE, sinalização, negociação). Só imprime em desenvolvimento:
// o Vite troca import.meta.env.DEV por false no build de produção.
// Erros e avisos continuam em console.error/console.warn.

/** console.log apenas em 
pm run dev / 	auri dev. */
export function debugLog(...args: unknown[]): void {
  if (import.meta.env.DEV) console.log(...args);
}
