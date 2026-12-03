# Guia de Contribuição — Velt

Obrigado pelo interesse em contribuir com o **Velt**! Este guia explica como configurar o ambiente, rodar todas as suítes de testes e seguir as convenções do projeto.

---

## 1. Pré-requisitos

- **Node.js** 20+ (e npm)
- **Go** 1.22+
- **Docker** (PostgreSQL 16 local e execução do detector `-race` em container Linux)
- **Rust (stable) + WebView2 + Visual Studio Build Tools** *(apenas para desenvolvimento/build do app desktop Tauri)*

---

## 2. Configuração do Ambiente Local

```bash
# Clone o repositório
git clone https://github.com/EduardoHenrick2/Velt.git
cd Velt

# Instale as dependências do cliente
npm --prefix client install

# Suba o ambiente completo (PostgreSQL + servidor Go + cliente Vite)
npm run local:dev
```

- Servidor Go: `http://localhost:8080`
- Cliente Web: `http://localhost:5173`
- Para abrir no App Desktop (com o servidor já rodando): `npm --prefix client run tauri:dev`

---

## 3. Executando os Testes

Antes de abrir um Pull Request, garanta que todas as verificações abaixo passem:

### Backend Go

```bash
# Testes unitários e de protocolo (sem necessidade de banco)
cd server
go test ./...

# Testes completos incluindo integração com PostgreSQL
# (com `docker compose up -d --wait postgres` rodando)
# PowerShell:
$env:VELT_TEST_DATABASE_URL = "postgres://velt:velt_dev_password@localhost:5432/velt?sslmode=disable"
go test -count=1 ./...

# Detector de data races (executa `go test -race ./...` em container Linux via Docker)
npm run test:race
```

### Frontend React / TypeScript

```bash
# Testes unitários (Node test runner)
npm --prefix client run test:unit

# Checagem estrita de tipos TypeScript
npm --prefix client run typecheck

# Lint (ESLint)
npm --prefix client run lint
```

### Testes End-to-End (E2E)

```bash
# Valida o fluxo completo da v1.0 (registro, servidor, convite, presença, chat, voz e switch)
npm run test:e2e
```

> Certifique-se de que o Docker Desktop esteja em execução antes de rodar `npm run test:e2e` ou `npm run test:race`.

---

## 4. Arquitetura e Fluxo Contract-First

O Velt segue uma abordagem **Contract-First** com separação clara por camadas (detalhada em [agents.md](./agents.md)):

- `server/` — Backend Go (REST API, autenticação, PostgreSQL, presença, chat e hub de sinalização WebSocket).
- `client/src/hooks/` e `client/src/services/` — Lógica de WebRTC, sinalização, chat e presença.
- `client/src/components/` e `client/src/store/` — Interface React + Tailwind + Framer Motion + Zustand.
- `client/src-tauri/` — Integração nativa desktop (Rust / Tauri v2).
- `docs/protocol.md` — **Fonte de verdade do contrato** de API REST e eventos WebSocket.

**Regra fundamental:** nunca altere formatos de mensagens WebSocket, códigos de fechamento ou rotas da API sem atualizar primeiro `docs/protocol.md` e manter cliente e servidor sincronizados.

---

## 5. Padrões de Código e Pull Requests

- **Go:** código idiomático (`gofmt`), sem data races (`npm run test:race`), erros tratados explicitamente e comentários claros em decisões de concorrência/segurança.
- **TypeScript / React:** tipagem estrita (`tsc --noEmit` sem erros), componentes acessíveis (atributos ARIA e navegação por teclado), sem `any` desnecessário e sem segredos em variáveis `VITE_*`.
- **Segurança:** qualquer novo endpoint deve aplicar validação de entrada, verificação de permissão/membro e rate limiting quando aplicável.
- **Checklist do PR:**
  1. Atualize `docs/protocol.md` se o contrato mudou.
  2. Adicione ou atualize testes cobrindo a alteração (Go, unitários do cliente ou E2E).
  3. Confirme que `go test ./...`, `npm run test:race`, `npm --prefix client run test:unit`, `npm --prefix client run typecheck` e `npm run build` passam sem erros. O CI (`.github/workflows/ci.yml`, detalhes em [docs/ci.md](./docs/ci.md)) roda tudo isso em cada PR; os checks `go` e `client` precisam passar.
  4. Descreva claramente o contexto, o que mudou e como testar no corpo do PR.
