// client/src/hooks/useVeltRelativeNow.ts
//
// Um único relógio para todos os horários relativos da tela ("há 2 minutos"):
// um timer só, e só quem usa o hook redesenha a cada tick, não a lista inteira.
import { useSyncExternalStore } from 'react';

const TICK_MS = 30_000;

let now = Date.now();
let timer: number | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    // O valor guardado pode ser de horas atrás (ninguém ouvia): atualiza já.
    now = Date.now();
    timer = window.setInterval(() => {
      now = Date.now();
      listeners.forEach((l) => l());
    }, TICK_MS);
    listener();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.clearInterval(timer);
  };
}

function getSnapshot(): number {
  return now;
}

/** Hora atual em ms, atualizada a cada 30 s. */
export function useVeltRelativeNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
