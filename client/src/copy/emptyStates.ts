// Textos de estados vazios (T19).
// Regras: pt-BR, tom amigável, no máximo 2 frases no corpo, sempre apontando
// uma ação. Nada de jargão técnico (ver tests/copy.test.ts).
//
// Formato: { title, body, action? } — o componente decide o layout.
// Onde usar está indicado em comentário acima de cada chave.

/** Mínimo para um estado vazio: título curto + corpo de até 2 frases. */
export interface EmptyStateCopy {
  readonly title: string;
  readonly body: string;
  readonly action?: string;
  readonly secondaryAction?: string;
}

export const EMPTY_STATES = {
  // App.tsx:529-543 — usuário sem nenhum servidor. Texto atual mantido
  // (o baseline aprovou o tom); serve de referência para os outros.
  noServers: {
    title: 'Crie seu primeiro servidor',
    body: 'Um servidor reúne suas salas de voz e canais de texto. Crie um agora ou entre usando um convite.',
    action: 'Criar servidor',
    secondaryAction: 'Tenho um convite',
  },

  // RoomView.tsx (grade de vídeo) — você está na chamada e mais ninguém.
  voiceRoomAlone: {
    title: 'Ninguém aqui ainda',
    body: 'Convide alguém para começar a conversa!',
    action: 'Convidar pessoas',
  },

  // RoomCard.tsx:110-112 — sala de voz vista do hub com 0 pessoas
  // (só faz sentido depois do T10, quando o hub souber a ocupação real).
  voiceRoomIdle: {
    title: 'Sala livre',
    body: 'Ninguém conversando agora. Entre e chame a galera!',
    action: 'Entrar',
  },

  // ChatMessageList.tsx:125 — chat da chamada sem mensagens.
  // O aviso de que o chat não é salvo fica fixo no topo (LABELS.callChatNotice).
  callChatEmpty: {
    title: 'Nenhuma mensagem ainda',
    body: 'Diga oi para quem está na chamada!',
  },

  // ServerHubView.tsx:389-392 — servidor sem salas de voz.
  noVoiceChannels: {
    title: 'Nenhuma sala de voz',
    body: 'Este servidor ainda não tem salas de voz. Peça para quem cuida do servidor criar uma.',
  },

  // ServerHubView.tsx:623-626 — servidor sem canais de texto.
  noTextChannels: {
    title: 'Nenhum canal de texto',
    body: 'Este servidor ainda não tem canais de texto. Peça para quem cuida do servidor criar um.',
  },

  // ServerHubView.tsx:517-525 e HomeOverview.tsx:730-780 — "Salas Temporárias"
  // sem nenhuma ativa (substitui o parágrafo que falava em "Swarm").
  // Melhor ainda: esconder a seção quando vazia (T13); usar isto só se ficar visível.
  temporaryRoomsEmpty: {
    title: 'Nenhuma sala temporária',
    body: 'Crie uma sala sobre um assunto para conversar rapidinho. Ela é arquivada sozinha depois de 10 minutos parada.',
    action: 'Nova sala temporária',
  },

  // MemberList.tsx:87 — ninguém online no servidor (lista de membros vazia).
  nobodyOnline: {
    title: 'Ninguém online agora',
    body: 'Convide alguém para o servidor e conversem juntos.',
    action: 'Convidar pessoas',
  },

  // ServerHubView.tsx:293 (lista de membros aberta) — só você online no servidor.
  onlyYouOnline: {
    title: 'Só você por aqui',
    body: 'Chame seus amigos para o servidor e conversem juntos.',
    action: 'Convidar',
  },
} as const satisfies Record<string, EmptyStateCopy>;

/**
 * TextChannelView.tsx (lista de mensagens) — canal de texto sem mensagens.
 * `channelName` sem o "#"; o texto já coloca.
 */
export function textChannelEmpty(channelName: string): EmptyStateCopy {
  return {
    title: `Bem-vindo a #${channelName}`,
    body: 'Este é o começo do canal. Mande a primeira mensagem!',
  };
}
