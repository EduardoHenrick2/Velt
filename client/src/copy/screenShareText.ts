// Dicas de áudio do compartilhamento de tela (T36), usadas por
// services/screenShare.ts audioHint().
// SEM imports de propósito: screenShare.ts roda no node --test e importa este
// arquivo por caminho relativo (o teste resolve o '.ts' com registerHooks).
// O resto dos textos de tela fica em copy/labels.ts (SCREEN_SHARE_COPY).

export const SCREEN_SHARE_AUDIO = {
  // audioHint('none') — navegador não captura som da tela
  audioNotCaptured: 'Este navegador não envia o som da tela, só a imagem.',
  // audioHint('system') — dá para enviar som de aba ou do sistema
  audioPickOption: 'Para enviar o som, marque a opção de áudio quando escolher o que compartilhar.',
  // audioHint('tab') — som só ao compartilhar uma aba
  audioTabOnly: 'O som só vai junto quando você compartilha uma aba (marque a opção de áudio).',
} as const;
