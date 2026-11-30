# Velt - Definição de Agentes

## Visão Geral

O Velt utiliza uma abordagem "Contract-First + Sessões Temáticas" onde diferentes especializações (agentes) são ativadas conforme a camada do sistema sendo desenvolvida. Cada agente possui contexto isolado e responsabilidades claras.

## Agentes Definidos

### Agente 1: Backend Go Engineer

**Responsabilidade:** `server/` inteiro

**Especializações:**

- Go 1.22+, gorilla/websocket, sync.RWMutex
- Concorrência com canais bufferizados
- Roteamento de mensagens (target vs broadcast)
- Docker multi-stage build (imagem < 20MB)

**Contexto:** Servidor de sinalização leve que NÃO processa mídia, apenas roteia mensagens JSON.

**Arquivos:** `server/internal/models/message.go`, `server/internal/hub/hub.go`, `server/cmd/server/main.go`, `server/Dockerfile`

### Agente 2: WebRTC Engineer

**Responsabilidade:** `client/src/hooks/`, `client/src/services/`

**Especializações:**

- WebRTC API nativa, negociação P2P
- Captura de mídia (getDisplayMedia, getUserMedia)
- Forçamento de qualidade (8Mbps, 1080p60, maintain-framerate)
- Reconexão automática e tratamento de ICE candidates

**Contexto:** Hooks que gerenciam a topologia mesh e a comunicação com o servidor Go via WebSocket.

**Arquivos:** `client/src/hooks/useSignaling.ts`, `client/src/hooks/useWebRTC.ts`, `client/src/services/webrtcConfig.ts`, `client/src/types/protocol.ts`

### Agente 3: UI/UX Engineer

**Responsabilidade:** `client/src/components/`, `client/src/store/`

**Especializações:**

- React, TypeScript, Tailwind CSS, Zustand
- Componentes acessíveis (ARIA, keyboard navigation)
- Animações com Framer Motion
- Design system Cyber Ciano (shadcn/ui inspired)

**Contexto:** Interface moderna, dark mode, responsiva, com feedback visual e indicadores de qualidade.

**Arquivos:** `client/src/store/useVeltStore.ts`, `client/src/components/VideoGrid.tsx`, `client/src/components/ControlsBar.tsx`, `client/src/App.tsx`

### Agente 4: Native Systems Engineer

**Responsabilidade:** `client/src-tauri/`

**Especializações:**

- Rust, Tauri v2, tauri-plugin-global-shortcut
- Atalhos globais (Push-to-Talk, mute, câmera)
- System Tray e gerenciamento de janela
- Permissões e capabilities do WebView2

**Contexto:** App desktop leve (<50MB RAM) para gamers, funcionando em tela cheia.

**Arquivos:** `client/src-tauri/tauri.conf.json`, `client/src-tauri/capabilities/default.json`, `client/src-tauri/src/main.rs`, `client/src-tauri/Cargo.toml`

### Agente 5: Integration & QA Engineer

**Responsabilidade:** Testes, validação, troubleshooting

**Especializações:**

- Testes E2E (Playwright, Cypress)
- Debug WebRTC (chrome://webrtc-internals)
- Validação de contrato (protocol.md)
- Troubleshooting de NAT/TURN

**Contexto:** Garante que todas as camadas funcionam juntas corretamente.

## Fluxo de Trabalho

1. Sessão 1: Agente 1 implementa o backend Go.
2. Validação: Testar com `go run` e `wscat`.
3. Sessão 2: Agente 2 implementa os hooks WebRTC.
4. Validação: Conectar ao backend real.
5. Sessão 3: Agente 3 implementa a UI React.
6. Validação: Testar componentes.
7. Sessão 4: Agente 4 configura o Tauri.
8. Validação: Rodar `npm run tauri dev`.
9. Sessão 5: Agente 5 valida tudo integrado.

## Regras de Transição

- Antes de passar para o próximo agente, valide o trabalho atual.
- Sempre consulte o `.kiro/specs/protocol.md` para garantir coerência.
- Se houver inconsistência, volte ao agente anterior e corrija.
- Nunca modifique o contrato sem atualizar o protocol.md primeiro.
