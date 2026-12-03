// Rótulos de interface (T23/T24): nomes de seções sem jargão, contadores que
// dizem o que contam e status de conexão.
// Nunca usar "P2P", "Swarm", "mesh", "efêmera" etc. em texto de usuário.

import type { ServerRole } from '../types/api';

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
  // ServerSidebar.tsx:547 — botão da barra lateral sem servidores
  createFirstServerButton: 'Criar primeiro servidor',
  // HomeOverview.tsx:669 — era "Pronto para sua primeira sala P2P"
  readyForFirstCall: 'Pronto para sua primeira chamada',
  // HomeOverview.tsx:1145 — era "Web P2P"
  webApp: 'Navegador',
  desktopApp: 'App Desktop',
  // FriendsView.tsx:173 — era "Chamada P2P"
  directCall: 'Chamada direta',
  // FriendsView.tsx:1700 — era title="Ligar P2P"
  callFriend: 'Ligar',
  // Versão curta de "Conexão direta" para espaços apertados (badges)
  directShort: 'Direta',
  // HomeOverview (era "Alvo P2P" / métricas de qualidade)
  qualityTarget: 'Qualidade de vídeo',

  // --- Salas temporárias: card (T23) -----------------------------------------
  // aria-label do card de sala temporária
  temporaryRoomAria: (title: string): string => `Sala temporária: ${title}`,
  // Card de sala temporária sem ninguém dentro
  temporaryRoomIdle: 'Ninguém conversando agora',

  // --- Barra da chamada: rótulos curtos sob os ícones (T17) -------------------
  dockMic: 'Microfone',
  dockCamera: 'Câmera',
  dockScreen: 'Tela',
  dockChat: 'Chat',
  dockMore: 'Mais',
  // Item do menu "Mais" (modo aperte-para-falar)
  pushToTalkMenuItem: 'Falar só segurando uma tecla',
  // ControlsBar.tsx:227 — badge sobre o botão do mic
  micBadgeMuted: 'MUTADO',
  micBadgeUnavailable: 'SEM MIC',

  // --- Avatar (T4, AvatarUploader) --------------------------------------------
  changePhoto: 'Trocar foto',
  uploadingPhoto: 'Enviando…',

  // --- Ações (T5 CallToast / T6 menu do servidor) -----------------------------
  // Botão do toast "Ana começou uma chamada em Sala de voz"
  joinCallAction: 'Entrar',
  // Item do menu do servidor
  invitePeople: 'Convidar pessoas',
  // Menu do servidor (T6)
  renameServer: 'Renomear servidor',
  // ServerHubView / RoomCard — ocupação real das salas de voz (T10/T3)
  inVoiceNow: (n: number): string => `${n} em chamada agora`,
  // Botão de tópico/sala temporária: antes e depois de entrar
  joinTopic: 'Participar',
  joinedTopic: 'Participando',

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

// --- Badge de papel no servidor (T24) ---------------------------------------
// ServerHubView.tsx:270-273 — remove "Verificado" (não existe verificação no
// backend; aparecia para qualquer servidor que não é seu). Mostrar o papel real
// vindo de server.role (types/api.ts:23 ServerRole).

export const ROLE_BADGE = {
  owner: 'Dono',
  admin: 'Admin',
  member: 'Membro',
} as const satisfies Record<ServerRole, string>;

/** Tooltip do badge de papel. */
export const ROLE_BADGE_TOOLTIP = {
  owner: 'Você criou este servidor e pode mudar tudo nele',
  admin: 'Você ajuda a cuidar deste servidor',
  member: 'Você participa deste servidor',
} as const satisfies Record<ServerRole, string>;

export function roleBadge(role: ServerRole): string {
  return ROLE_BADGE[role];
}

// --- Aviso fixo no topo do painel de chat da chamada (T24/T7) ---------------
// RoomView.tsx:1110-1125, substituindo o texto escondido em ChatMessageList.tsx:125.

// Modo anônimo/sem conta: o chat da chamada não é salvo.
export const CALL_CHAT_NOTICE = 'As mensagens desta chamada não são salvas e somem quando você sai.';

// T7 aprovado: com conta, o chat da chamada fica salvo no servidor.
export const CALL_CHAT_SAVED_NOTICE = 'As mensagens desta chamada ficam salvas e os membros do servidor podem ver.';

// --- Avisos de entrada/saída na chamada (T24; usados pelo T5) ---------------
// Toast/CallStatusBar — substitui as linhas "X entrou na sala." no chat
// (services/chat.ts:368, :376).

/** "Ana entrou na chamada". */
export function userJoinedCall(name: string): string {
  return `${name} entrou na chamada`;
}

/** "Ana saiu da chamada". */
export function userLeftCall(name: string): string {
  return `${name} saiu da chamada`;
}

/** Para quem está fora da chamada (depende do T10): "Ana começou uma chamada em Sala de voz". */
export function callStarted(name: string, roomName: string): string {
  return `${name} começou uma chamada em ${roomName}`;
}

/** services/chat.ts:309-310 — resumo ao entrar (só no início, uma vez). */
export function youJoinedCall(othersHere: readonly string[]): string {
  if (othersHere.length === 0) return 'Você entrou na chamada. Ninguém mais por aqui ainda.';
  return `Você entrou na chamada com ${joinNames(othersHere)}.`;
}

/** ["Ana"] → "Ana"; ["Ana","Bia"] → "Ana e Bia"; ["Ana","Bia","Caio"] → "Ana, Bia e Caio". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

// --- Excluir servidor (T24; diálogo do T6) ----------------------------------

export const DELETE_SERVER = {
  // Item do menu "Configurações do servidor" (só para role === 'owner')
  menuItem: 'Excluir servidor',
  warning: 'Isso apaga o servidor para todo mundo, com todas as salas, canais e mensagens. Não dá para desfazer.',
  inputPlaceholder: 'Nome do servidor',
  confirm: 'Excluir servidor',
  cancel: 'Cancelar',
  deleting: 'Excluindo…',
} as const;

/** Título do diálogo: 'Excluir "Meu servidor"?'. */
export function deleteServerTitle(serverName: string): string {
  return `Excluir "${serverName}"?`;
}

/** Instrução acima do campo: 'Digite Meu servidor para confirmar'. */
export function deleteServerConfirmPrompt(serverName: string): string {
  return `Digite ${serverName} para confirmar`;
}

/** Toast depois de excluir. */
export function serverDeleted(serverName: string): string {
  return `"${serverName}" foi excluído.`;
}

// --- Renomear servidor (T6) -------------------------------------------------

export const RENAME_SERVER = {
  title: 'Renomear servidor',
  field: 'Novo nome',
  placeholder: 'Nome do servidor',
  save: 'Salvar',
  cancel: 'Cancelar',
  saving: 'Salvando…',
  hint: 'De 1 a 64 caracteres.',
} as const;

/** Toast depois de renomear: 'Agora o servidor se chama "Galera".' */
export function serverRenamed(newName: string): string {
  return `Agora o servidor se chama "${newName}".`;
}

// --- T25: textos que ainda tinham jargão ------------------------------------

export const SETTINGS_COPY = {
  // SettingsModal.tsx:80 — aba (era "Integrações & Swarm")
  tabIntegrations: 'Integrações e assistentes',
  // SettingsModal.tsx:114 — qualidade "Auto" (era "Adapta pela malha P2P")
  qualityAutoHint: 'Ajusta sozinho conforme a conexão de quem está na chamada',
  // SettingsModal.tsx:175-176 — simulação de cenários (era "Squad 3 peers", "Grupo 5 peers")
  scenarioSmallGroup: 'Grupo pequeno, 3 pessoas (55ms)',
  scenarioGroup: 'Grupo, 5 pessoas (110ms)',
  // SettingsModal.tsx:444/454 (era "Squad (3 peers)", "Grupo (5 peers)")
  smallGroup: 'Grupo pequeno (3 pessoas)',
  group: 'Grupo (5 pessoas)',
  // SettingsModal.tsx:490 — subtítulo sem status (era "Painel contextual Velt Swarm")
  profileSubtitle: 'Seu perfil e preferências',
  // SettingsModal.tsx:933 — economia de dados (era "...por peer...")
  dataSaverHint: 'Limita o vídeo a 480p para gastar menos internet e processador.',
  // SettingsModal.tsx:1307 (era "Swarm Audit Log")
  activityLog: 'Registro de atividades',
} as const;

/** SettingsModal.tsx:957 — "4 Mbps por pessoa" (era "Mbps/peer"). */
export function bitratePerPerson(mbps: number | string): string {
  return `${mbps} Mbps por pessoa`;
}

/** SettingsModal.tsx:1616 — "Assistentes do Velt (5)" (era "Velt Swarm (N Agentes)"). */
export function assistantsCount(n: number): string {
  return `Assistentes do Velt (${n})`;
}

export const SUMMARY_COPY = {
  // TextChannelView.tsx:420 (era "Mostrar ou ocultar TL;DR gerado pelo Swarm")
  toggle: 'Mostrar ou esconder o resumo da conversa',
  // TextChannelView.tsx:421 (era "TL;DR Swarm (disponível a partir de 3 mensagens)")
  unavailable: 'Resumo disponível a partir de 3 mensagens',
  // TextChannelView.tsx:431 (botão, era "TL;DR")
  button: 'Resumo',
  // TextChannelView.tsx:1035/1041 (era "TL;DR gerado pelo Swarm")
  title: 'Resumo automático',
  // TextChannelView.tsx:1059 (X do painel)
  hide: 'Esconder resumo',
  // TextChannelView.tsx:1115 (era "O Swarm precisa de pelo menos 3 mensagens...")
  needsMessages: 'O resumo aparece quando o canal tiver pelo menos 3 mensagens.',
} as const;

export const COLLAB_COPY = {
  // CollabWorkspace.tsx:807 (era "Workspace colaborativo P2P")
  region: 'Área de trabalho compartilhada',
  // CollabWorkspace.tsx:857 (era "Transporte direto via WebRTC DataChannel (velt-collab)")
  syncTooltip: 'As mudanças vão direto para quem está na chamada',
  // CollabWorkspace.tsx:864 (era "DataChannel sincronizando...")
  syncing: 'Sincronizando…',
  // CollabWorkspace.tsx:865 (era "DataChannel pronto")
  ready: 'Pronto para editar junto',
} as const;

/** CollabWorkspace.tsx:862 — "2/3 conectados" (era "DataChannel 2/3 P2P"). */
export function collabConnected(open: number, total: number): string {
  return `${open}/${total} conectados`;
}

/** FriendsView.tsx:1405 — "4 pessoas" (era "N peers"). */
export function peopleCount(n: number): string {
  return `${n} ${n === 1 ? 'pessoa' : 'pessoas'}`;
}

// TextChannelView.tsx:309 — toast (era 'Sala efêmera "X" criada!')
export function temporaryRoomCreated(title: string): string {
  return `Sala temporária "${title}" criada!`;
}

// TextChannelView.tsx:327/:351 — toast (era 'Você entrou na sala efêmera "X".')
export function joinedTemporaryRoom(title: string): string {
  return `Você entrou na sala temporária "${title}".`;
}

// TextChannelView.tsx:966 — botão da sugestão (era "Criar Sala Efêmera: X")
export function createTemporaryRoomFor(topic: string): string {
  return `Criar sala temporária: ${topic}`;
}

// CollabWorkspace.tsx:831/846 — abas (eram "Whiteboard" / "Live Code")
export const COLLAB_TABS = {
  whiteboard: 'Quadro',
  code: 'Código ao vivo',
} as const;

// QualityIndicator.tsx — qualidade da conexão na chamada
export const QUALITY_COPY = {
  // sem dados ainda (ConnectionQuality 'unknown')
  measuring: 'Medindo…',
} as const;

/** QualityIndicator.tsx (tooltip) — "variação 12 ms" (jitter, sem o termo técnico). */
export function jitterLabel(ms: number): string {
  return `variação ${Math.round(ms)} ms`;
}

// --- Chamada grande e destaque (T29) ----------------------------------------

/** Aviso quando a chamada passa de 4 pessoas. */
export const LARGE_CALL_NOTICE = 'A chamada fica mais estável com até 4 pessoas. Com mais gente, o vídeo pode travar.';

/** aria-label do participante fixado em destaque: "Em destaque: Ana". */
export function spotlightAria(name: string): string {
  return `Em destaque: ${name}`;
}

// --- Compartilhar tela (T36) ------------------------------------------------

// Dicas de áudio (audioNotCaptured etc.) ficam em copy/screenShareText.ts
// (SCREEN_SHARE_AUDIO), sem imports, porque services/screenShare.ts roda no node --test.
export const SCREEN_SHARE_COPY = {
  youAreSharing: 'Você está compartilhando a tela',
  stop: 'Parar',
  // Navegador sem suporte a capturar o som do sistema
  systemAudioUnsupported: 'Seu navegador não compartilha o som do computador, só a imagem.',
  // Usuário fechou o seletor de tela sem escolher nada
  pickerCancelled: 'Nada foi compartilhado. Escolha uma tela, janela ou aba quando quiser.',
  // "Ana está compartilhando a tela"
  someoneSharing: (name: string): string => `${name} está compartilhando a tela`,
} as const;

// --- Edição no quadro/código (trava de edição, T37) -------------------------

export const COLLAB_LOCK_COPY = {
  startEditing: 'Editar',
  releaseEditing: 'Liberar',
  // Toast/linha quando a pessoa que editava liberou
  lockReleased: 'Liberado! Agora qualquer pessoa pode editar.',
  // Faixa para quem está com a trava (CollabWorkspace.tsx:1401)
  youAreEditing: 'Você está editando',
  // "Ana está editando"
  editingBy: (name: string): string => `${name} está editando`,
} as const;

// --- Exportar conversa do canal de texto (T38) ------------------------------
// TextChannelView.tsx (botão no topo do canal)
export const EXPORT_COPY = {
  button: 'Exportar conversa',
  tooltip: 'Baixar o histórico deste canal (arquivo JSON)',
  exporting: 'Exportando…',
  failed: 'Não foi possível exportar a conversa. Tente de novo em instantes.',
} as const;
