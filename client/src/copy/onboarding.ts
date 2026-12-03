// Tour de primeira sessão em 3 passos (T22).
// Cada passo: título curto + corpo de até 2 frases. `anchor` sugere onde o
// balão aponta (o ui-cleaner decide o componente; só sugestão).

export interface OnboardingStep {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  /** Elemento sugerido para o balão apontar. */
  readonly anchor: string;
}

export const ONBOARDING_STEPS = [
  {
    id: 'welcome',
    title: 'Bem-vindo ao Velt!',
    body: 'Tudo começa num servidor: crie um para sua turma ou entre num usando um convite.',
    // App.tsx:529-543 (sem servidor) ou ServerSidebar (lista de servidores)
    anchor: 'Botão "Criar servidor" / lista de servidores na barra lateral',
  },
  {
    id: 'join-voice',
    title: 'Entre numa sala de voz',
    body: 'Clique em "Entrar" numa sala para começar a conversar. Quem estiver lá ouve você na hora.',
    // RoomCard.tsx:188 (botão "Entrar")
    anchor: 'Botão "Entrar" do primeiro RoomCard',
  },
  {
    id: 'call-controls',
    title: 'Use os controles abaixo',
    body: 'Ligue ou desligue microfone e câmera, compartilhe a tela e saia quando quiser. Passe o mouse num botão para ver o que ele faz.',
    // ControlsBar.tsx:254 (barra "Controles da chamada")
    anchor: 'Barra de controles da chamada',
  },
] as const satisfies readonly OnboardingStep[];

export const ONBOARDING = {
  next: 'Próximo',
  back: 'Voltar',
  skip: 'Pular',
  done: 'Concluir',
  // aria-label do diálogo do tour
  dialogLabel: 'Tour de boas-vindas',
  // Link para rever o tour (ex.: nas Configurações)
  replay: 'Ver o tour de novo',
} as const;

/** "Passo 2 de 3". */
export function onboardingProgress(step: number, total: number = ONBOARDING_STEPS.length): string {
  return `Passo ${step} de ${total}`;
}

/** Rótulo do botão principal: "Próximo" até o penúltimo passo, "Concluir" no último. */
export function onboardingPrimaryAction(step: number, total: number = ONBOARDING_STEPS.length): string {
  return step >= total ? ONBOARDING.done : ONBOARDING.next;
}
