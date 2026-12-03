// Linhas de sistema do chat da chamada (services/chat.ts:368, :376).
// SEM imports de propósito: services/chat.ts importa este arquivo e precisa
// rodar no node --test sem o alias '@/'. Importar por caminho relativo:
//   import { userJoinedRoomLine } from '../copy/systemLines';
// (o teste do chat resolve o '.ts' com registerHooks, como tests/callStore.test.ts).

/** "Ana entrou na sala". */
export function userJoinedRoomLine(name: string): string {
  return `${name} entrou na sala`;
}

/** "Ana saiu da sala". */
export function userLeftRoomLine(name: string): string {
  return `${name} saiu da sala`;
}
