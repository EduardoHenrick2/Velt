// Mensagens de erro (T20).
// Regra: dizer o que aconteceu + o que a pessoa pode fazer. Uma mensagem por
// situação — nada de repetir "Conexão perdida" a cada tentativa: o texto da
// queda aparece UMA vez e só o contador de tentativas muda.

export interface ErrorCopy {
  readonly title: string;
  readonly body: string;
  readonly action?: string;
}

/** Tentativas de reconexão mostradas ao usuário antes de desistir. */
export const RECONNECT_MAX_ATTEMPTS = 5;

/** Limite e formatos aceitos no upload de avatar (alinhar com o backend do T4). */
export const AVATAR_MAX_MB = 5;
export const AVATAR_FORMATS = ['PNG', 'JPG', 'GIF'] as const;

export const ERRORS = {
  // --- Conexão (bugfixer T2 / ui-cleaner T15) --------------------------------
  // Banner/indicador único da chamada. Substitui as linhas repetidas no chat
  // (services/chat.ts:303 "Conexão restabelecida." e :326 "Conexão perdida...").
  // Mostrar só se a queda durar mais que alguns segundos.
  connectionLost: {
    title: 'Sua conexão caiu',
    body: 'Tentando reconectar… Se não voltar, verifique sua internet.',
  },
  // Depois de RECONNECT_MAX_ATTEMPTS sem sucesso: parar de tentar sozinho e
  // oferecer o botão.
  reconnectFailed: {
    title: 'Não deu para reconectar',
    body: 'Verifique sua internet e tente de novo.',
    action: 'Reconectar',
  },
  // Toast curto quando volta (não registrar no chat).
  connectionRestored: 'Conexão de volta!',
  // ChatWindow.tsx:375 e TextChannelView — banner do canal de texto.
  textChatReconnecting: 'Reconectando… Mensagens novas podem demorar a aparecer.',

  // --- Entrar na chamada (RoomView.tsx:169-186 rejectionMessage) -------------
  joinCallFailed: {
    title: 'Não foi possível entrar na sala',
    body: 'Verifique sua internet e tente de novo.',
    action: 'Tentar de novo',
  },
  // CloseCode.DuplicateUser (4002)
  joinDuplicateSession: 'Você já está nesta sala em outra conexão. Saia e entre de novo.',
  // CloseCode.InvalidProtocol (4003)
  joinInvalidData: 'Não deu para entrar com esses dados. Confira o nome da sala e a senha.',
  // CloseCode.WrongPassword (4004) — mantém o sentido de WRONG_PASSWORD_MESSAGE
  joinWrongPassword: 'Senha incorreta. Se a sala não tem senha, deixe o campo em branco.',
  // CloseCode.Unauthorized (4005)
  sessionExpired: 'Sua sessão expirou. Entre na sua conta de novo para continuar.',
  // CloseCode.SessionReplaced (4006)
  sessionReplaced: 'Você entrou nesta sala em outra aba ou dispositivo, então esta janela saiu da chamada.',
  // default
  joinRefused: 'A sala não aceitou sua entrada agora. Tente de novo em instantes.',

  // --- Microfone/câmera ------------------------------------------------------
  micPermissionDenied: 'O navegador bloqueou o microfone. Libere o acesso nas permissões do site para falar.',
  cameraPermissionDenied: 'O navegador bloqueou a câmera. Libere o acesso nas permissões do site para aparecer.',
  noMicFound: 'Nenhum microfone encontrado. Conecte um e tente de novo.',

  // --- Avatar (T4) -----------------------------------------------------------
  avatarUploadFailed: {
    title: 'Não deu para trocar sua foto',
    body: 'Algo falhou no envio. Tente de novo em instantes.',
    action: 'Tentar de novo',
  },
  avatarInvalidType: `Esse arquivo não é uma imagem que a gente aceita. Use ${AVATAR_FORMATS.join(', ').replace(/, ([^,]*)$/, ' ou $1')}.`,
  // Dica fixa embaixo do botão "Trocar foto".
  avatarHint: `${AVATAR_FORMATS.join(', ').replace(/, ([^,]*)$/, ' ou $1')}, até ${AVATAR_MAX_MB} MB.`,

  // --- Servidor (T6) ---------------------------------------------------------
  deleteServerFailed: {
    title: 'Não foi possível excluir o servidor',
    body: 'Nada foi apagado. Tente de novo em instantes.',
    action: 'Tentar de novo',
  },
  // HTTP 403 genérico.
  noPermission: 'Você não tem permissão para fazer isso.',
  // HTTP 403 no DELETE /api/servers/{id}.
  deleteServerForbidden: 'Só o dono do servidor pode excluí-lo.',
  // HTTP 404 — servidor sumiu (excluído por outra pessoa).
  serverNotFound: 'Esse servidor não existe mais. Talvez ele tenha sido excluído.',
  // RenameServerDialog — validação do nome (1 a 64 caracteres; ver serverNameTooLong)
  serverNameEmpty: 'Digite um nome para o servidor.',
  // `max` = SERVER_NAME_MAX (lib/serverActions.ts:10)
  serverNameTooLong: (max: number = 64): string => `O nome pode ter até ${max} caracteres.`,
  renameServerFailed: {
    title: 'Não foi possível renomear o servidor',
    body: 'O nome continua o mesmo. Tente de novo em instantes.',
    action: 'Tentar de novo',
  },

  // --- Chat da chamada salvo (T7) -------------------------------------------
  // Mensagem que não saiu: mostrar junto da mensagem, com ação de reenviar.
  callChatSendFailed: {
    title: 'Mensagem não enviada',
    body: 'Verifique sua internet e tente de novo.',
    action: 'Reenviar',
  },
  // Histórico não carregou ao abrir o painel.
  callChatLoadFailed: {
    title: 'Não deu para carregar as mensagens',
    body: 'As mensagens antigas não apareceram. Tente de novo em instantes.',
    action: 'Tentar de novo',
  },
} as const;

/** "Tentativa 2 de 5" — fica junto do ERRORS.connectionLost, sem repetir o aviso. */
export function reconnectAttempt(attempt: number, total: number = RECONNECT_MAX_ATTEMPTS): string {
  return `Tentativa ${attempt} de ${total}`;
}

/** Sala cheia (CloseCode.RoomFull, 4001). `max` = MAX_ROOM_USERS. */
export function roomFull(max: number): string {
  return `A sala está cheia (máximo de ${max} pessoas). Espere alguém sair ou tente outra sala.`;
}

/** Arquivo grande demais no upload de avatar. */
export function avatarTooLarge(maxMb: number = AVATAR_MAX_MB): string {
  return `A imagem passou de ${maxMb} MB. Escolha uma imagem menor.`;
}

