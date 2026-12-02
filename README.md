# Velt: Vídeo P2P Ultra-Low Latency

Chamadas de vídeo e voz para grupos de até 6 pessoas, feitas para jogar junto. A mídia vai direto entre os participantes (WebRTC, malha P2P). Um servidor Go leve só apresenta os participantes uns aos outros e não vê nem processa áudio ou vídeo.

## 🚀 Comece a Usar o Velt

Você pode usar o Velt como **App Desktop nativo (Windows)** ou diretamente pela **Versão Web (PWA instalável)** em qualquer dispositivo.

### Opção 1: App Desktop (Windows)

- **Download:** **[Velt_0.1.0_x64-setup.exe](LINK_DO_DOWNLOAD_AQUI)** *(troque pelo link da Release no GitHub)*.
- **Benefícios:**
  - Atalhos globais (`Ctrl+Shift+M` para mutar, `Ctrl+Shift+C` para câmera) mesmo com jogos em tela cheia.
  - Bandeja do sistema (System Tray): fechar a janela mantém a chamada ativa em segundo plano.
  - Desempenho nativo e baixo consumo de memória (Tauri v2 + WebView2).
- **Instalação rápida:**
  1. Execute o instalador `.exe`. Como o app ainda não possui assinatura digital, o Windows SmartScreen pode exibir *"O Windows protegeu o seu PC"* — clique em **Mais informações** → **Executar assim mesmo**.
  2. Abra o Velt e permita o acesso à câmera e ao microfone quando o Windows pedir.
  3. Escolha seus dispositivos no lobby, digite seu apelido e o **nome da sala** (e uma senha opcional) e compartilhe com seus amigos.

### Opção 2: Versão Web / PWA (Todos os Dispositivos)

- **Acesso direto:** **[https://velt-omega.vercel.app](https://velt-omega.vercel.app)** *(atualize se usar domínio próprio)*.
- **Benefícios:**
  - Zero instalação necessária — abra o link e entre na chamada imediatamente.
  - Compatível com **Windows, macOS, Linux, Android e iOS**.
  - Atualizações automáticas em segundo plano (Service Worker `autoUpdate`).
- **Como instalar como App (PWA):**
  - **Desktop (Chrome / Edge):** Abra o link e clique no **ícone de instalar** (`+` / monitor com seta) na barra de endereço.
  - **Android (Chrome):** Toque no menu `⋮` → **Instalar app** (ou **Adicionar à tela inicial**).
  - **iOS (Safari):** Toque em **Compartilhar** (`↑`) → **Adicionar à Tela de Início**.

> **Nota técnica:** Ambas as versões (App Desktop Tauri e Versão Web PWA) compartilham exatamente o **mesmo código-base React + WebRTC**, conectam ao mesmo servidor de sinalização (`wss://velt-5488.onrender.com`) e oferecem a mesma qualidade de vídeo/áudio P2P — usuários no `.exe` e no navegador podem conversar juntos na mesma sala normalmente.

---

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

### Gerar/Atualizar ícones PWA

Os ícones em `client/public/` (`pwa-192x192.png`, `pwa-512x512.png`, `apple-touch-icon.png` e `favicon.ico`) são derivados de `client/src-tauri/icons/icon.png` e `icon.ico`. Caso troque o ícone principal do Tauri, regere os PNGs com:

```bash
# Exemplo com sharp-cli (ou redimensionando client/src-tauri/icons/icon.png para 192x192, 512x512 e 180x180)
npx sharp-cli -i client/src-tauri/icons/icon.png -o client/public/pwa-192x192.png resize 192 192
npx sharp-cli -i client/src-tauri/icons/icon.png -o client/public/pwa-512x512.png resize 512 512
npx sharp-cli -i client/src-tauri/icons/icon.png -o client/public/apple-touch-icon.png resize 180 180
cp client/src-tauri/icons/icon.ico client/public/favicon.ico
```

### Build de produção (App Desktop `.exe`)

```bash
cd client
npm install
npm run build:prod
```

O comando roda `tauri build` com `VITE_SIGNALING_URL` embutida no bundle. A URL vem, nesta ordem, de:

1. variável de ambiente `VITE_SIGNALING_URL`;
2. arquivo `client/.env.production` (não versionado; modelo em `client/.env.example`);
3. padrão do script: `wss://velt-5488.onrender.com`.

Informe só o endereço base, sem `/ws` (o cliente acrescenta o caminho automaticamente). Para outro servidor:

```powershell
$env:VITE_SIGNALING_URL = "wss://meu-servidor.onrender.com"; npm run build:prod
```

Os instaladores saem em `client/src-tauri/target/release/bundle/nsis/` (`.exe`) e `.../msi/`. A URL fica fixa no app: trocar de servidor exige novo build.

---

## Deploy Web (Vercel — PWA)

O repositório já contém `vercel.json` e `.vercelignore` na raiz apontando para `client/`:

1. Conecte o repositório na **Vercel** (Framework: Other / Vite, Root Directory: raiz `.` — o `vercel.json` cuida de `cd client && npm run build` e `client/dist`).
2. Em **Project Settings → Environment Variables**, cadastre:
   - `VITE_SIGNALING_URL` = `wss://velt-5488.onrender.com`
3. **Importante (CORS / Origin no Render):** Adicione a URL final da Vercel (ex.: `https://seu-projeto.vercel.app`) à variável `ALLOWED_ORIGINS` do servidor Go no Render, sem barra no final — caso contrário o servidor recusará conexões WebSocket com HTTP `403`.
4. Siga o [PWA_DEPLOY_CHECKLIST.md](./PWA_DEPLOY_CHECKLIST.md) para validar Service Worker e instalação PWA.

---

## Deploy do servidor (Render)

1. No Render, crie um **Web Service** a partir de https://github.com/EduardoHenrick2/Velt, com **Runtime: Docker**, **Root Directory: `server`** (usa `server/Dockerfile`) e plano Free.
2. Defina **Health Check Path** como `/health`.
3. Variáveis de ambiente:

| Variável | Valor |
|---|---|
| `PORT` | `8080` (o Render roteia para a porta definida aqui) |
| `VELT_ENV` | `production` (exige `ALLOWED_ORIGINS`) |
| `ALLOWED_ORIGINS` | `http://tauri.localhost,https://tauri.localhost,tauri://localhost,https://velt-omega.vercel.app` |
| `TRUST_PROXY` | `true` (o Render fica na frente e envia `X-Forwarded-For`) |

4. Confira: `curl https://SEU-SERVICO.onrender.com/health` deve responder `200`.
5. **Keep-alive:** o plano Free hiberna após cerca de 15 minutos sem tráfego e a primeira conexão seguinte demora até um minuto. No [UptimeRobot](https://uptimerobot.com), crie um monitor HTTP(s) em `https://SEU-SERVICO.onrender.com/health` com intervalo de 5 minutos.

Todas as variáveis do servidor estão em `server/.env.example`. Mais detalhes em [docs/DEPLOY.md](./docs/DEPLOY.md). Antes de lançar, siga o [CHECKLIST_DEPLOY.md](./CHECKLIST_DEPLOY.md).

---

## Limitações conhecidas

- **Salas cheias reduzem a qualidade de vídeo.** Cada participante envia um fluxo separado a cada outro. O Velt limita o vídeo por peer: 8 Mbps com 1 peer, 4,5 Mbps com 2 a 3 e 2,5 Mbps com 4 ou mais. O áudio recebe prioridade máxima, então em redes limitadas a voz é preservada antes da imagem. 1080p60 pleno só é esperado em salas pequenas e com bom upload.
- **Sem servidor TURN no Render.** O Render Free não expõe UDP, então não há relay. Quem está atrás de NAT simétrico ou CGNAT pode não conseguir conectar. O cliente usa STUN público. Veja [docs/DEPLOY.md](./docs/DEPLOY.md) para hospedar um coturn.
- **Primeira conexão lenta** quando o servidor Free hibernou (mitigado pelo UptimeRobot).
- **Instalador não assinado:** o Windows mostra o aviso do SmartScreen.
- **Compartilhamento de tela** soma um segundo fluxo de vídeo por peer, aumentando o upload.
- Máximo de 6 pessoas por sala.

## Arquitetura e documentação

- **Controle:** servidor Go (WebSocket) só roteia mensagens JSON. **Mídia:** WebRTC P2P.
- **Stack:** Go + gorilla/websocket, React + TypeScript + Tailwind + Zustand, Vite + PWA, Tauri v2 (Rust).
- [Arquitetura](./.kiro/steering/architecture.md), [Protocolo](./.kiro/specs/protocol.md), [Design System](./.kiro/steering/design-system.md), [Agentes](./agents.md).
