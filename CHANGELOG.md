# Changelog

Todas as mudanças notáveis do projeto **Velt** são documentadas neste arquivo.

O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto adota [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [1.0.0] - 2026-12-01 — Released

Primeira versão completa de produção do **Velt**, entregando uma plataforma integrada de comunicação ultra-low latency (Desktop Windows via Tauri v2 + Web PWA) com backend Go + PostgreSQL e mídia WebRTC P2P.

### Adicionado

- **Autenticação e Contas (`server/internal/auth`, `server/internal/api`, `client/src/hooks/useAuth.tsx`):**
  - Registro e login com validação estrita de usuário, e-mail e senha.
  - Emissão e verificação de tokens JWT (`HS256`, emissor `velt`, TTL configurável, expiração obrigatória).
  - Hash de senhas com `bcrypt` (custo 12) e equalização de tempo contra enumeração de contas (`BurnPasswordCheck`).
  - Persistência de sessão no cliente com limpeza automática em tokens expirados ou revogados (`4005`).
- **Servidores e Canais (`server/internal/api/server_handlers.go`, `server/db/schema.sql`):**
  - Criação e listagem de servidores com criação automática de canal de texto (`#geral`) e canal de voz (`Sala de voz`).
  - Controle de papéis por servidor (`owner`, `admin`, `member`) e limite de servidores por conta.
  - Migração automática e idempotente do schema PostgreSQL sob advisory lock na inicialização do servidor.
- **Convites Seguros (`server/internal/api/invite_handlers.go`, `client/src/components/layout/InviteModal.tsx`, `client/src/pages/InvitePage.tsx`):**
  - Geração de links de convite (`/invite/CODIGO`) com códigos criptográficos de 6 caracteres sem ambiguidade visual (`crypto/rand`).
  - Validade configurável (1 hora a 30 dias), limite opcional de usos (até 1000), listagem de convites ativos e revogação por Dono/Admin.
  - Pré-visualização pública do servidor e aceitação atômica com `SELECT ... FOR UPDATE` para evitar corrida no último uso.
- **Chat Persistente em Tempo Real (`server/internal/chat`, `server/internal/api/message_handlers.go`, `client/src/components/chat/`):**
  - Histórico persistido no PostgreSQL com paginação por cursor `(created_at, id)` e scroll infinito mantendo a âncora de leitura.
  - Entrega ao vivo via WebSocket `/ws/chat`, indicador *"digitando..."*, envio otimista com retry em falha de rede e ressincronização automática após queda de conexão.
  - Renderização de Markdown seguro via `react-markdown` (sem HTML cru, allowlist de elementos e bloqueio de URLs perigosas).
- **Presença Online (`server/internal/presence`, `server/internal/handler/presence.go`, `client/src/components/layout/MemberList.tsx`):**
  - WebSocket dedicado `/ws/presence` mantendo a lista de membros online sincronizada em tempo real.
  - Agrupamento por cargo (Dono, Admins, Membros) e atualização imediata ao aceitar convites ou criar servidores.
- **Chamadas de Vídeo e Voz P2P (`server/internal/hub`, `server/internal/handler/websocket.go`, `client/src/hooks/useWebRTC.ts`):**
  - Sinalização WebRTC em malha P2P para até 6 participantes por canal com recuperação automática de ICE/mídia.
  - Controle adaptativo de bitrate de vídeo (8 Mbps / 4,5 Mbps / 2,5 Mbps) preservando áudio em redes restritas.
  - Compartilhamento de tela com suporte opcional a áudio, Push-to-Talk (PTT), VAD (detecção de voz com histerese), controle individual de volume e teste de áudio/microfone no lobby.
  - Suporte a STUN/TURN (incluindo credenciais temporárias HMAC-SHA1 e integração Cloudflare TURN via `/ice-servers`).
- **Transição Suave de Canal (`channel_switch`):**
  - Troca de canal de voz na mesma conexão WebSocket sem passar pelo lobby, preservando câmera, microfone e estado de mute.
  - Rate limit dedicado para trocas de canal (`SwitchBurst` / `SwitchRate`) e verificação de senha de sala integrada ao `admit`.
  - Navegação para canais de texto mantendo a chamada ativa em segundo plano com barra de status (`CallStatusBar`).
- **Desktop Nativo (Tauri v2) & PWA (`client/src-tauri/`, `client/vite.config.ts`):**
  - Instaladores Windows (`.exe` NSIS e `.msi`), System Tray e atalhos globais (`Ctrl+Shift+M`, `Ctrl+Shift+C`).
  - PWA com `vite-plugin-pwa` (`autoUpdate`), manifesto instalável e política `NetworkOnly` para endpoints dinâmicos e WebSockets.
  - Code splitting com carregamento sob demanda (`React.lazy`) para Chat e VideoGrid.

### Segurança

- Validação obrigatória de `ALLOWED_ORIGINS` e `APP_URL` em modo produção (`VELT_ENV=production`).
- Rate limiting em múltiplas camadas (por IP, por conta e por conexão WebSocket) cobrindo autenticação, conexões, senhas de sala, convites, mensagens de chat e trocas de canal.
- Sanitização de logs escondendo tokens JWT e senhas de sala.
- Content Security Policy (CSP) restritiva no cliente Tauri.

### Infraestrutura e Qualidade

- Scripts unificados na raiz: `npm run local:dev`, `npm run test:race`, `npm run test:e2e` e `npm run build:prod`.
- Suíte completa de testes unitários e de integração em Go (incluindo detector `-race`), testes unitários no cliente React/TypeScript e teste E2E unificado validando o fluxo completo da v1.0.
- Modelo de produção documentado em `.env.production.example` e guias de deploy para Render (Docker) e Vercel (PWA).
