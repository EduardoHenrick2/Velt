# Velt: voz, vídeo e chat em tempo real

Plataforma de comunicação para grupos pequenos: chamadas de voz e vídeo, compartilhamento de tela, canais de texto e presença online, no navegador (PWA) e em um app Windows (Tauri). O back-end é em **Go**, o cliente em **React e TypeScript** e os dados ficam no **PostgreSQL**.

## Como funciona

```mermaid
flowchart LR
    C[Cliente React<br>PWA ou Tauri] -->|REST e WebSocket| S[Servidor Go]
    S --> D[(PostgreSQL)]
    C -->|mídia, quando configurado| L[LiveKit SFU]
    C <-.->|mídia, alternativa P2P| C2[Outros participantes]
```

O servidor Go cuida de autenticação, permissões, convites, histórico, presença e sinalização. Para a mídia, o cliente usa o **LiveKit SFU** quando o servidor está configurado para isso e, caso contrário, cai para uma **malha WebRTC P2P**.

## Decisões técnicas que valem a leitura

- **Protocolo escrito antes do código:** [contrato REST e WebSocket](docs/protocol.md).
- **Duas rotas de mídia:** SFU com alternativa P2P, para a chamada não depender de um único caminho.
- **Segurança:** senhas com bcrypt, sessões com JWT e limite de requisições ([SECURITY.md](SECURITY.md)).
- **CI:** formatação, `go vet`, testes com detector de corrida, checagem de tipos, lint, build e testes de ponta a ponta.

---

## ✨ Funcionalidades da v1.0

- **Contas e Autenticação Segura:** Cadastro, login e sessão persistente com JWT (`HS256`) e senhas protegidas por `bcrypt`.
- **Servidores e Canais:** Criação de servidores com canais de texto (`#geral`) e de voz (`Sala de voz`), controle de papéis (`owner`, `admin`, `member`) e persistência em PostgreSQL.
- **Convites Seguros:** Geração de links compartilháveis (`/invite/CODIGO`) com prazo de validade configurável (1 h a 30 dias), limite opcional de usos, validação atômica no banco e revogação a qualquer momento.
- **Chat Persistente:** Canais de texto com histórico salvo no PostgreSQL, paginação por cursor (scroll infinito sem salto visual), entrega em tempo real via WebSocket (`/ws/chat`), formatação **Markdown segura**, indicador *"digitando..."*, envio otimista com retry e ressincronização automática após reconexão.
- **Presença Online:** Lista de membros atualizada em tempo real via `/ws/presence`, agrupada por cargo (**Dono**, **Admins**, **Membros**), indicando quem está online no servidor.
- **Chamadas de Vídeo e Voz:** LiveKit SFU quando configurado, ou WebRTC em malha P2P (até 6 pessoas por canal), bitrate adaptativo (até 8 Mbps / 1080p60 com prioridade para áudio), compartilhamento de tela com áudio, detecção de atividade de voz (VAD), controle de volume individual por participante, teste de microfone/saída no lobby, Push-to-Talk (PTT) e atalhos globais no desktop.
- **Transição Suave de Canal:** Troque de canal de voz durante uma chamada ativa com um clique (`channel_switch`) mantendo a mesma conexão WebSocket, câmera, microfone e estado de mute sem passar pelo lobby e sem derrubar a chamada.
- **Multiplataforma (Desktop + PWA):** App Desktop nativo para Windows em Tauri v2 (com System Tray e atalhos globais mesmo com jogos em tela cheia) e versão Web PWA instalável (Windows, macOS, Linux, Android e iOS) compartilhando a mesma base React + TypeScript.

---

## 🚀 Guia de Início Rápido

### Rodar localmente com um único comando

**Pré-requisitos:** Node.js 20+, Go 1.22+, Docker Desktop (para o PostgreSQL 16). Para rodar ou compilar o app desktop nativo, também é necessário Rust (stable) com WebView2 e Build Tools do Visual Studio.

```bash
# 1. Instale as dependências do cliente (apenas na primeira vez)
npm --prefix client install

# 2. Suba PostgreSQL + servidor Go + cliente Vite
npm run local:dev
```

O script `npm run local:dev` inicia automaticamente:
- **PostgreSQL 16** via `docker compose up -d --wait postgres` (schema `server/db/schema.sql` aplicado automaticamente ao iniciar o servidor)
- **Servidor Go** em `http://localhost:8080`
- **Cliente Web (Vite)** em `http://localhost:5173`

Para encerrar o banco depois: `docker compose down` (ou `docker compose down -v` para limpar os dados).

Para testar o app desktop nativo em desenvolvimento (com o banco e o servidor já rodando):

```bash
npm --prefix client run tauri:dev
```

---

## 📘 Manual do Usuário

### 1. Criar conta e criar um servidor
1. Acesse o Velt (Web ou App Desktop) e clique em **Criar conta**.
2. Informe nome de usuário, e-mail e senha (mínimo de 8 caracteres).
3. Na tela inicial, clique em **Criar servidor** (ou no botão `+` na barra lateral esquerda), escolha o nome do servidor e confirme.
4. O servidor já nasce com um canal de texto (`#geral`) e um canal de voz (`Sala de voz`).

### 2. Gerar e compartilhar um link de convite
1. Como **Dono** ou **Admin**, clique no botão **Convidar** ao lado do nome do servidor.
2. Escolha a validade do link (de 1 hora até 30 dias) e o limite de usos (ou deixe ilimitado).
3. Clique em **Gerar link** e depois em **Copiar**.
4. Quem abrir o link (`/invite/CODIGO`) verá a prévia do servidor, poderá fazer login ou criar uma conta e entrará automaticamente no servidor, aparecendo imediatamente na lista **Online**.
5. Convites ativos podem ser revogados a qualquer momento no mesmo modal.

### 3. Usar o chat persistente
1. Selecione um canal de texto na barra lateral (ex.: `#geral`).
2. Digite sua mensagem e pressione `Enter` para enviar (`Shift+Enter` insere quebra de linha).
3. Você pode usar Markdown básico: `**negrito**`, `*itálico*`, `` `código` ``, blocos de código (` ``` `), listas, citações e links.
4. Role para cima para carregar páginas antigas do histórico automaticamente — todas as mensagens ficam salvas no banco de dados mesmo após recarregar a página.

### 4. Entrar em chamadas e migrar entre canais suavemente
1. Selecione um canal de voz para abrir o **Lobby**: teste microfone/saída de áudio, escolha câmera e microfone preferidos e clique em **Entrar na sala**.
2. Durante a chamada, você pode navegar para canais de texto sem encerrar a voz/vídeo — o painel inferior mostra a chamada ativa com atalho para voltar à grade de vídeo.
3. Para **migrar para outro canal de voz sem perder a chamada**, basta clicar diretamente no novo canal de voz na barra lateral. O Velt executa o protocolo `channel_switch` na mesma conexão: sua câmera, microfone e estado de mute continuam ativos e a chamada reconecta os peers do canal de destino automaticamente.
4. No App Desktop, use `Ctrl+Shift+M` (microfone) e `Ctrl+Shift+C` (câmera) globalmente, ou feche a janela para manter a chamada na bandeja do sistema (System Tray).

---

## ☁️ Deploy em Produção

### Backend no Render (Docker + PostgreSQL)

Consulte `.env.production.example` e `server/.env.example` para referência completa das variáveis.

1. Crie um banco **PostgreSQL** gerenciado (Render PostgreSQL, Neon ou Supabase) e copie a `DATABASE_URL` com `?sslmode=require`.
2. No [Render](https://render.com), crie um **Web Service** conectado a este repositório:
   - **Runtime:** `Docker`
   - **Root Directory:** `server` (usa `server/Dockerfile`, imagem multi-stage < 20 MB)
   - **Health Check Path:** `/health`
3. Configure as variáveis de ambiente obrigatórias:

| Variável | Descrição / Exemplo |
|---|---|
| `PORT` | `8080` |
| `VELT_ENV` | `production` (ativa validações estritas de segurança) |
| `DATABASE_URL` | `postgres://usuario:senha@host:5432/velt?sslmode=require` |
| `JWT_SECRET` | Segredo aleatório com 32+ caracteres (`openssl rand -hex 32`) |
| `ALLOWED_ORIGINS` | `https://seu-app.vercel.app,http://tauri.localhost,https://tauri.localhost,tauri://localhost` |
| `APP_URL` | `https://seu-app.vercel.app` (usado nos links de convite) |
| `TRUST_PROXY` | `true` (para rate limit por IP real atrás do proxy do Render) |
| `TURN_URLS` / `TURN_SECRET` | *(Opcional)* Servidor TURN para clientes atrás de NAT simétrico/CGNAT |

4. Valide o deploy em `GET https://SEU-SERVICO.onrender.com/health` (deve retornar HTTP `200`).
5. **Plano Free:** configure um monitor no [UptimeRobot](https://uptimerobot.com) apontando para `/health` a cada 5 minutos para evitar hibernação por inatividade.

### Frontend Web / PWA na Vercel

1. Conecte o repositório na **Vercel** mantendo o Root Directory na raiz (`.`) — o `vercel.json` já executa `cd client && npm run build` e publica `client/dist`.
2. Cadastre a variável de ambiente:
   - `VITE_SIGNALING_URL=wss://SEU-SERVICO.onrender.com` (sem `/ws` no final)
3. Adicione a URL final da Vercel em `ALLOWED_ORIGINS` e `APP_URL` no Render (sem barra final).
4. Valide o Service Worker e a instalação PWA seguindo o [PWA_DEPLOY_CHECKLIST.md](./PWA_DEPLOY_CHECKLIST.md).

### Build de Produção (App Desktop `.exe` / `.msi` + PWA)

```bash
npm run build:prod
```

O comando gera:
- **PWA (Web):** `client/dist/` (com code splitting de `ChatWindow` e `VideoGrid` + manifesto/Service Worker PWA).
- **Instaladores Windows (Tauri v2):** `client/src-tauri/target/release/bundle/nsis/` (`.exe`) e `client/src-tauri/target/release/bundle/msi/` (`.msi`).

A variável `VITE_SIGNALING_URL` é resolvida nesta ordem: variável de ambiente > `client/.env.production` > padrão do script `client/scripts/build-prod.mjs`.

---

## 🧪 Testes e Qualidade

```bash
# Backend Go (unitários + integração)
cd server && go test ./...

# Backend Go com detector de data races (via Docker Linux)
npm run test:race

# Cliente React/TypeScript (unitários + checagem de tipos)
npm --prefix client run test:unit
npm --prefix client run typecheck

# Teste E2E unificado da v1.0 (fluxo completo: registro, servidor, convite, presença, chat, voz e switch)
npm run test:e2e
```

---

## 📚 Documentação Adicional

- [CHANGELOG.md](./CHANGELOG.md) — Histórico de versões e novidades da v1.0
- [SECURITY.md](./SECURITY.md) — Arquitetura de segurança, criptografia, rate limiting e sanitização
- [CONTRIBUTING.md](./CONTRIBUTING.md) — Guia para desenvolvedores, testes e fluxo Contract-First
- [Protocolo e Contrato](./docs/protocol.md) — Especificação completa de REST e WebSockets
- [Guia de Deploy Avançado](./docs/DEPLOY.md) e [Checklist de Deploy](./CHECKLIST_DEPLOY.md)

---

## Limitações Conhecidas

- **Alternativa P2P Mesh (até 6 participantes por sala):** o bitrate de vídeo adapta-se automaticamente ao número de peers (8 Mbps com 1 peer, 4,5 Mbps com 2–3 peers, 2,5 Mbps com 4+ peers), sempre priorizando áudio.
- **NAT simétrico / CGNAT sem TURN:** sem um servidor TURN configurado (`TURN_URLS` ou Cloudflare TURN), redes muito restritivas podem não estabelecer conexão P2P direta.
- **Presença em memória:** o estado de presença (`/ws/presence`) reside na memória da instância do servidor Go; múltiplas réplicas horizontais exigiriam pub/sub externo (ex.: Redis).
- **Instalador Windows sem assinatura digital:** o Windows SmartScreen pode exibir aviso na primeira instalação.
