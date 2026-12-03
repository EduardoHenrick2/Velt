// Tooltips de botões só com ícone (T21).
// Regras: 1 frase, sem ponto final, verbo no começo ("Ligar câmera").
// O mesmo texto serve de aria-label; para atalhos use withShortcut().
// Cada chave diz qual elemento atende (arquivo:linha no baseline T1, caminhos
// relativos a client/src/components/).

export const TOOLTIPS = {
  // --- Barra da chamada: ControlsBar.tsx -------------------------------------
  // ControlsBar.tsx:224/274-302 (micLabel) — mic ligado → clique desativa
  micMute: 'Desativar microfone',
  // ControlsBar.tsx:224/274-302 — mic desligado → clique ativa
  micUnmute: 'Ativar microfone',
  // ControlsBar.tsx:285 (micUnavailable)
  micUnavailable: 'Nenhum microfone encontrado',
  // ControlsBar.tsx:225/329-349 (camLabel)
  cameraOff: 'Desligar câmera',
  cameraOn: 'Ligar câmera',
  // ControlsBar.tsx:353-386
  screenShareStart: 'Compartilhar sua tela, janela ou aba',
  screenShareStop: 'Parar de compartilhar a tela',
  // ControlsBar.tsx:391-405
  screenShareSwitch: 'Trocar o que está sendo compartilhado',
  // ControlsBar.tsx:307-323 — modo aperte-para-falar desligado (mic aberto)
  pushToTalkEnable: 'Falar só enquanto segura uma tecla',
  // ControlsBar.tsx:307-323 — modo aperte-para-falar ligado
  pushToTalkDisable: 'Deixar o microfone sempre aberto',
  // ControlsBar.tsx:410-436 (chatLabel)
  chatOpen: 'Abrir chat e participantes',
  chatClose: 'Fechar chat',
  // ControlsBar.tsx:440-453
  devices: 'Escolher microfone, câmera e alto-falante',
  // ControlsBar.tsx:457-469
  minimizeToTray: 'Minimizar para a bandeja',
  // ControlsBar.tsx:473-483
  leaveCall: 'Sair da chamada',
  // Menu "Mais" que o T17 vai criar na barra (PTT, trocar fonte, dispositivos, bandeja)
  moreOptions: 'Mais opções',
  // Botão "Reconectar" do banner de conexão (T15 / ERRORS.reconnectFailed)
  reconnect: 'Tentar reconectar agora',

  // --- RoomView.tsx ----------------------------------------------------------
  // RoomView.tsx:895-897
  fullscreenEnter: 'Tela cheia',
  fullscreenExit: 'Sair da tela cheia',
  // RoomView.tsx:944 e :957 (X dos avisos de compartilhamento de tela)
  dismissNotice: 'Fechar aviso',
  // RoomView.tsx:1099
  closeSidePanel: 'Fechar painel lateral',
  // RoomView.tsx:1158 (ícone MicOff na lista de participantes; ver peerMuted())
  participantMuted: 'Microfone desligado',

  // --- TopNavBar.tsx ---------------------------------------------------------
  // TopNavBar.tsx:50 (substitui "Presença online conectada • P2P Ready")
  presenceConnected: 'Você está online',
  // TopNavBar.tsx:50 (substitui "Reconectando presença...")
  presenceReconnecting: 'Reconectando ao servidor',
  // TopNavBar.tsx:109
  mobileMenuOpen: 'Abrir menu',
  mobileMenuClose: 'Fechar menu',
  // TopNavBar.tsx:124 (logo)
  home: 'Ir para o início',
  // TopNavBar.tsx:153 (usar com withShortcut(..., 'Ctrl+K'))
  search: 'Buscar servidores, salas e amigos',

  // --- ServerSidebar.tsx -----------------------------------------------------
  // ServerSidebar.tsx:829-833 (cartão de perfil no rodapé; o E2E se ancora neste texto)
  profileAndSettings: 'Seu perfil e configurações',
  // TopNavBar.tsx:197 (avatar no topo; rótulo diferente do da barra lateral)
  accountSettings: 'Abrir configurações da conta',

  // --- ServerHubView.tsx -----------------------------------------------------
  // ServerHubView.tsx:344-352 (engrenagem; hoje abre as configurações do usuário)
  settings: 'Configurações',
  // Engrenagem/menu do servidor que o T6 vai criar
  serverSettings: 'Configurações do servidor',
  // ServerHubView.tsx:324-331 ("Testar áudio": no celular só o ícone aparece e
  // não há aria-label — aplicar como aria-label + tooltip)
  audioTest: 'Testar microfone e alto-falante',
  // ServerHubView.tsx:334-341 (botão Convidar, se virar só ícone)
  invite: 'Convidar pessoas para o servidor',
  // ServerHubView.tsx:285-295 (botão que abre a lista de quem está online)
  membersList: 'Ver quem está online no servidor',

  // --- TextChannelView.tsx ---------------------------------------------------
  // TextChannelView.tsx:372
  backToServer: 'Voltar para o servidor',
  // TextChannelView.tsx:459
  closeShieldPanel: 'Fechar painel do Escudo de Conteúdo',
  // TextChannelView.tsx:921 (X do toast)
  dismissToast: 'Fechar aviso',
  // TextChannelView.tsx:969 (substitui "Dispensar sugestão de sala efêmera")
  dismissRoomSuggestion: 'Dispensar sugestão de sala temporária',
  // TextChannelView.tsx:1005 (substitui "Dispensar banner de mediação")
  dismissCallSuggestion: 'Dispensar sugestão de chamada',
  // TextChannelView.tsx:1059 (substitui "Ocultar TL;DR")
  hideSummary: 'Esconder resumo',
  // TextChannelView.tsx:1131 (substitui "Dispensar onboarding inteligente")
  dismissTips: 'Dispensar dicas',
  // TextChannelView.tsx:1355
  sendMessage: 'Enviar mensagem',

  // --- Integração (pendentes) ------------------------------------------------
  // SettingsModal.tsx:567 (aba Identidade) / menu do perfil
  logout: 'Sair da conta',
  // RoomCard.tsx:146-151 — preferência de entrada (não muda a chamada ao vivo)
  joinWithMicOn: 'Entrar com microfone ligado',
  joinWithMicOff: 'Entrar com microfone desligado',
  // RoomCard.tsx (botão de câmera ao lado do mic)
  joinWithCameraOn: 'Entrar com câmera ligada',
  joinWithCameraOff: 'Entrar com câmera desligada',
} as const;

export type TooltipKey = keyof typeof TOOLTIPS;

/** "Desativar microfone (M)" — texto + atalho de teclado entre parênteses. */
export function withShortcut(label: string, shortcut: string): string {
  return `${label} (${shortcut})`;
}

/** ControlsBar.tsx:224 — rótulo do mic conforme o estado atual. */
export function micTooltip(isMuted: boolean): string {
  return isMuted ? TOOLTIPS.micUnmute : TOOLTIPS.micMute;
}

/** ControlsBar.tsx:225 — rótulo da câmera conforme o estado atual. */
export function cameraTooltip(isCameraOff: boolean): string {
  return isCameraOff ? TOOLTIPS.cameraOn : TOOLTIPS.cameraOff;
}

/** ControlsBar.tsx:228-231 — chat com contador de não lidas. */
export function chatTooltip(isOpen: boolean, unread: number): string {
  if (isOpen) return TOOLTIPS.chatClose;
  if (unread <= 0) return TOOLTIPS.chatOpen;
  return `Abrir chat (${unread} ${unread === 1 ? 'mensagem nova' : 'mensagens novas'})`;
}

/** ServerSidebar.tsx:695 — seletor de status ("Disponível", "Ausente"...). */
export function presenceModeTooltip(statusLabel: string): string {
  return `Seu status: ${statusLabel} (clique para mudar)`;
}

/** RoomView.tsx:1158 — versão com nome, para leitores de tela. */
export function peerMuted(name: string): string {
  return `${name} está com o microfone desligado`;
}
