# CI do Velt

Workflow: [`.github/workflows/ci.yml`](../.github/workflows/ci.yml). Roda em todo pull request e em push para `main` e `audit/velt-ux-fixes`. Não usa secrets.

## Jobs

| Job | O que roda | Falha quando |
| --- | --- | --- |
| `go` | Em `server/`: `go vet ./...`, `go test -race -count=1 -p 1 ./...` e, por último, `gofmt -l .` (com o diff no log quando falha). Os três rodam sempre, mesmo que um anterior falhe. O `-p 1` roda um pacote por vez porque `api` e `chat` dividem o mesmo banco e cada teste roda a migração (`ALTER TABLE ... IF NOT EXISTS` pega lock exclusivo); em paralelo isso dava deadlock (SQLSTATE 40P01). Um PostgreSQL 16 efêmero (service container) fica disponível e `VELT_TEST_DATABASE_URL` aponta para ele, então os testes de integração de `internal/api` e `internal/chat` rodam de verdade (sem a variável, eles pulam). | Algum arquivo fora do gofmt, aviso do vet, teste falhando ou data race. |
| `client` | Em `client/` (Node 26): `npm ci`, `npm run typecheck`, `npm run lint`, `npm run test:unit`, `npm run build` com `VITE_SIGNALING_URL=wss://ci.invalid` (o `vite.config.ts` exige a variável no build de produção; `.invalid` nunca resolve). | Erro de tipos, de lint, teste unitário falhando ou build quebrado. |
| `e2e` | Preparado, mas desligado (`if: false`). Ver "E2E" abaixo. | — |

## Bloquear o merge quando o CI falha

Isso não é configurado no YAML, e sim na proteção de branch do GitHub (feito por quem administra o repositório):

1. Settings → Branches (ou Rules → Rulesets) → regra para `main`.
2. Marcar "Require status checks to pass before merging" e "Require branches to be up to date before merging".
3. Exigir os checks **`go`** e **`client`** (aparecem como "CI / go" e "CI / client" no PR). Eles só aparecem na lista depois de rodarem uma vez.
4. Quando o job `e2e` for ligado, exigir também **`e2e`**.

## E2E: o que falta para ligar o job

O `scripts/run-e2e.mjs` já sobe o servidor Go (`go run ./cmd/server`) e o Vite em portas isoladas e roda o Playwright (`tests/e2e/`). Para rodar no CI faltam:

1. **Banco:** o script começa com `docker compose up -d --wait postgres`. No CI o banco é o service container do job, na mesma porta 5432, então o compose conflitaria. Proposta: pular esse passo quando `CI=true` (ou com `E2E_SKIP_DB=1`) e usar o `DATABASE_URL` do ambiente, que o script já respeita.
2. **Navegador:** o `playwright.config.ts` usa `channel: 'chrome'` por padrão. O job já define `PLAYWRIGHT_CHROME_CHANNEL=chromium` e instala o Chromium com `npx playwright install --with-deps chromium`.
3. **Dependências:** o Playwright está no `package.json` da raiz e o Vite no `client/`; o job instala os dois (`npm ci` na raiz e em `client/`).
4. **Suíte:** o T34 define os testes que entram. Depois disso, trocar `if: false` por nada (ou por uma condição de caminho) e exigir o check `e2e`.
