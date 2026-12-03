// Regras de exibição das seções do hub (T13). Módulo folha, sem React nem DOM,
// para ser testado com node --test.

export interface TemporaryRoomsVisibility {
  /** Salas temporárias ativas neste servidor. */
  activeCount: number;
  /** Formulário "Nova sala temporária" aberto. */
  spawnOpen: boolean;
  /** Lista de arquivadas aberta pelo usuário. */
  showArchived: boolean;
  /** Salas arquivadas guardadas. */
  archivedCount: number;
}

/**
 * A seção "Salas temporárias" só aparece quando tem algo para mostrar: alguma
 * sala ativa, o formulário de criação aberto ou a lista de arquivadas aberta
 * (com itens). Com 0 ativas ela não é renderizada; o ponto de entrada fica no
 * cabeçalho das salas de voz.
 */
export function shouldShowTemporaryRooms(v: TemporaryRoomsVisibility): boolean {
  if (v.activeCount > 0) return true;
  if (v.spawnOpen) return true;
  return v.showArchived && v.archivedCount > 0;
}

/**
 * Botão "Participar" da sala temporária (T14): marca/desmarca você como ativo
 * no tópico, sem entrar em chamada (o único "Entrar" é o do card da sala de voz).
 */
export function contextRoomAction(activeParticipantIds: readonly string[], userId: string): 'join' | 'leave' {
  return activeParticipantIds.includes(userId) ? 'leave' : 'join';
}
