// client/src/services/roomLimits.ts
//
// Limite de pessoas por sala de voz/vídeo, do lado do cliente.
//
// FONTE DE VERDADE: o servidor. O valor real é `MaxRoomUsers` em
// server/internal/models/types.go, aplicado pelo hub (server/internal/hub/hub.go)
// na entrada na sala e na troca de canal; acima dele o servidor fecha a conexão
// com 4001 (`CloseCodes.RoomFull` em types/protocol.ts). Esta constante serve só
// para a interface mostrar o limite ("3/6") e nunca substitui a recusa do servidor.
//
// Ao mudar o limite: altere primeiro o servidor e o .kiro/specs/protocol.md, depois
// este valor. tests/roomLimits.test.ts compara os dois e falha se divergirem.
//
// Sem dependências, para os testes importarem direto.

/** Máximo de participantes numa sala (malha P2P). Espelha `MaxRoomUsers` do servidor. */
export const MAX_ROOM_USERS = 6;

/** true quando a sala já tem o máximo de participantes. */
export function isRoomFull(participants: number): boolean {
  return participants >= MAX_ROOM_USERS;
}

/**
 * Acima disto a malha de conexões diretas pesa (cada pessoa envia o próprio
 * vídeo para todas as outras). Não bloqueia nada: só um aviso, uma vez por chamada.
 */
export const DIRECT_CALL_COMFORT_LIMIT = 4;

/** Mostrar o aviso "funciona melhor com até 4 pessoas"? Só uma vez por sessão de chamada. */
export function shouldShowLargeCallNotice(participants: number, alreadyShown: boolean): boolean {
  return !alreadyShown && participants > DIRECT_CALL_COMFORT_LIMIT;
}
