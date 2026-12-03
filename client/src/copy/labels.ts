// Rótulos de interface (T23/T24): nomes de seções sem jargão, contadores que
// dizem o que contam e status de conexão.
// Nunca usar "P2P", "Swarm", "mesh", "efêmera" etc. em texto de usuário.

export const LABELS = {
  // --- Seções / nomes de recurso (T23) ---------------------------------------
  // ServerHubView.tsx:381 / :616
  voiceRooms: 'Salas de voz',
  textChannels: 'Canais de texto',
  // ServerHubView.tsx:429 e HomeOverview.tsx:736 — era "Salas de Contexto Dinâmico"
  temporaryRooms: 'Salas Temporárias',
  // ServerHubView.tsx:455 — era "Nova Sala Efêmera"
  newTemporaryRoom: 'Nova sala temporária',
  // ServerHubView.tsx:473 — era "Criar sala efêmera por tema, conversa ou link"
  newTemporaryRoomField: 'Sobre o que vai ser a conversa?',
  newTemporaryRoomPlaceholder: 'Ex.: Planejar o jantar, dúvidas de React, um link…',
  // ServerHubView.tsx:478 — aria-label do X (era "...nova sala efêmera")
  closeNewTemporaryRoom: 'Fechar criação de sala temporária',
  // ServerHubView.tsx:499
  createRoom: 'Criar sala',
  // ServerHubView.tsx:503
  quickSuggestions: 'Sugestões:',
  // ServerHubView.tsx:517-525 — substitui o parágrafo com "Swarm". Honesto:
  // o recurso é só local (swarm/contextRooms.ts:5) até virar compartilhado.
  temporaryRoomsHint: 'Salas para um assunto rápido: são arquivadas sozinhas depois de 10 minutos paradas.',
  temporaryRoomsLocalOnly: 'Por enquanto, só você vê as salas temporárias que criar.',

  // --- "P2P" → linguagem de usuário (T23) ------------------------------------
  // Termo geral quando precisar falar da tecnologia.
  directConnection: 'Conexão direta',
  // RoomCard.tsx:93 — era "P2P • 1080p60" (a qualidade não é garantida; ver T12)
  roomCardBadge: 'Conexão direta',
  // HomeOverview.tsx:356 — era "Sala P2P ao vivo (clique para voltar)"
  liveCallSubtitle: 'Chamada em andamento (clique para voltar)',
  // HomeOverview.tsx:407 — era "Crie seu primeiro servidor P2P"
  createFirstServer: 'Crie seu primeiro servidor',
  // HomeOverview.tsx:669 — era "Pronto para sua primeira sala P2P"
  readyForFirstCall: 'Pronto para sua primeira chamada',
  // HomeOverview.tsx:1145 — era "Web P2P"
  webApp: 'Navegador',
  desktopApp: 'App Desktop',
  // FriendsView.tsx:173 — era "Chamada P2P"
  directCall: 'Chamada direta',
  // FriendsView.tsx:1700 — era title="Ligar P2P"
  callFriend: 'Ligar',

  // --- Status de conexão (T23; usado pelo T15) -------------------------------
  // RoomView.tsx:795-801 (ponto no cabeçalho), ControlsBar.tsx:161-167 (STATUS_UI),
  // ServerHubView.tsx:300 ("• reconectando"). Chaves iguais a SignalingStatus
  // (hooks/useSignaling.ts:19) + 'disconnected' genérico (presença, chat de texto).
  status: {
    connected: 'Conectado',
    connecting: 'Conectando…',
    reconnecting: 'Reconectando…',
    closed: 'Desconectado',
    rejected: 'Não foi possível entrar',
    disconnected: 'Desconectado',
  },
} as const;

export type ConnectionStatusKey = keyof typeof LABELS.status;

/** Status de conexão para exibir; desconhecido cai em "Desconectado". */
export function connectionStatusLabel(status: string): string {
  return Object.hasOwn(LABELS.status, status)
    ? LABELS.status[status as ConnectionStatusKey]
    : LABELS.status.disconnected;
}

// --- Contadores: cada número diz o que conta (T23) --------------------------

/** RoomCard.tsx:110-112 — pessoas dentro de uma sala de voz: "3 na sala". */
export function inRoomCount(n: number): string {
  return `${n} na sala`;
}

/**
 * ServerHubView.tsx:293 ("Online agora: N") e :385 ("N online") — membros do
 * servidor com o app aberto. Não tem relação com a sala de voz.
 */
export function onlineInServerCount(n: number): string {
  return `${n} online no servidor`;
}

/** RoomView.tsx:806-811 — cabeçalho da chamada: "2/6 na chamada". */
export function inCallCount(n: number, max: number): string {
  return `${n}/${max} na chamada`;
}

/** aria-label do contador da chamada / RoomCard: "2 de 6 pessoas na chamada". */
export function inCallCountAria(n: number, max: number): string {
  return `${n} de ${max} ${max === 1 ? 'pessoa' : 'pessoas'} na chamada`;
}

/** ServerHubView.tsx:432 — "1 ativa" / "3 ativas". */
export function activeTemporaryRooms(n: number): string {
  return `${n} ${n === 1 ? 'ativa' : 'ativas'}`;
}

/** ServerHubView.tsx:445 — "Arquivadas (2)". */
export function archivedTemporaryRooms(n: number): string {
  return `Arquivadas (${n})`;
}
