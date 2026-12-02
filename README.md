# Velt: Vídeo P2P Ultra-Low Latency

Chamadas de vídeo e voz para grupos de até 6 pessoas, feitas para jogar junto. A mídia vai direto entre os participantes (WebRTC, malha P2P). Um servidor Go leve só apresenta os participantes uns aos outros e não vê nem processa áudio ou vídeo.

## Como usar (para usuários)

1. Baixe o instalador: **[Velt_0.1.0_x64-setup.exe](LINK_DO_DOWNLOAD_AQUI)** (placeholder: troque pelo link da release).
2. Execute o instalador. Como o app ainda não tem assinatura digital, o Windows SmartScreen pode mostrar "O Windows protegeu o seu PC". Clique em **Mais informações** e depois em **Executar assim mesmo**.
3. Abra o Velt e permita o acesso à câmera e ao microfone quando o Windows pedir.
4. Na tela inicial, escolha seus dispositivos, digite seu apelido e o **nome da sala**. Quem digitar o mesmo nome entra na mesma sala. Se quiser, defina uma senha de sala.
5. Passe o nome da sala (e a senha, se houver) para seus amigos.

## Como rodar (para desenvolvedores)

Pré-requisitos: Node.js 20+, Go 1.22+, Rust (stable) com as dependências do Tauri v2 para Windows (WebView2 e Build Tools do Visual Studio).

```bash
# Terminal 1: servidor de sinalização em http://localhost:8080
cd server
go run ./cmd/server

# Terminal 2: cliente web em http://localhost:5173
cd client
npm install
npm run dev

# Alternativa: app desktop em modo desenvolvimento
npm run tauri:dev
```

Sem `VITE_SIGNALING_URL`, o cliente usa `ws://localhost:8080` em desenvolvimento. Testes: `npm run test:unit` (cliente) e `go test ./...` (servidor).

### Build de produção (gera o .exe apontando para o Render)

```bash
cd client
npm install
npm run build:prod
```

O comando roda `tauri build` com `VITE_SIGNALING_URL` embutida no bundle. A URL vem, nesta ordem, de:

1. variável de ambiente `VITE_SIGNALING_URL`;
2. arquivo `client/.env.production` (não versionado; modelo em `client/.env.example`);
3. padrão do script: `wss://velt-5488.onrender.com`.

Informe só o endereço, sem `/ws` (o cliente acrescenta o caminho). Para outro servidor:

```powershell
$env:VITE_SIGNALING_URL = "wss://meu-servidor.onrender.com"; npm run build:prod
```

Os instaladores saem em `client/src-tauri/target/release/bundle/nsis/` (`.exe`) e `.../msi/`. A URL fica fixa no app: trocar de servidor exige novo build.

## Deploy do servidor (Render)

1. No Render, crie um **Web Service** a partir de https://github.com/EduardoHenrick2/Velt, com **Runtime: Docker**, **Root Directory: `server`** (usa `server/Dockerfile`) e plano Free.
2. Defina **Health Check Path** como `/health`.
3. Variáveis de ambiente:

| Variável | Valor |
|---|---|
| `PORT` | `8080` (o Render roteia para a porta definida aqui) |
| `VELT_ENV` | `production` (exige `ALLOWED_ORIGINS`) |
| `ALLOWED_ORIGINS` | `http://tauri.localhost,https://tauri.localhost,tauri://localhost` mais a origem web, se houver |
| `TRUST_PROXY` | `true` (o Render fica na frente e envia `X-Forwarded-For`) |

4. Confira: `curl https://SEU-SERVICO.onrender.com/health` deve responder 200.
5. **Keep-alive:** o plano Free hiberna após cerca de 15 minutos sem tráfego e a primeira conexão seguinte demora até um minuto. No [UptimeRobot](https://uptimerobot.com), crie um monitor HTTP(s) em `https://SEU-SERVICO.onrender.com/health` com intervalo de 5 minutos.

Todas as variáveis do servidor estão em `server/.env.example`. Mais detalhes em [docs/DEPLOY.md](./docs/DEPLOY.md). Antes de lançar, siga o [CHECKLIST_DEPLOY.md](./CHECKLIST_DEPLOY.md).

## Limitações conhecidas

- **Salas cheias reduzem a qualidade de vídeo.** Cada participante envia um fluxo separado a cada outro. O Velt limita o vídeo por peer: 8 Mbps com 1 peer, 4,5 Mbps com 2 a 3 e 2,5 Mbps com 4 ou mais. O áudio recebe prioridade máxima, então em redes limitadas a voz é preservada antes da imagem. 1080p60 pleno só é esperado em salas pequenas e com bom upload.
- **Sem servidor TURN no Render.** O Render Free não expõe UDP, então não há relay. Quem está atrás de NAT simétrico ou CGNAT pode não conseguir conectar. O cliente usa STUN público. Veja [docs/DEPLOY.md](./docs/DEPLOY.md) para hospedar um coturn.
- **Primeira conexão lenta** quando o servidor Free hibernou (mitigado pelo UptimeRobot).
- **Instalador não assinado:** o Windows mostra o aviso do SmartScreen.
- **Compartilhamento de tela** soma um segundo fluxo de vídeo por peer, aumentando o upload.
- Máximo de 6 pessoas por sala.

## Arquitetura e documentação

- **Controle:** servidor Go (WebSocket) só roteia mensagens JSON. **Mídia:** WebRTC P2P.
- **Stack:** Go + gorilla/websocket, React + TypeScript + Tailwind + Zustand, Tauri v2 (Rust).
- [Arquitetura](./.kiro/steering/architecture.md), [Protocolo](./.kiro/specs/protocol.md), [Design System](./.kiro/steering/design-system.md), [Agentes](./agents.md).
