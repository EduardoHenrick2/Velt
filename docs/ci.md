# CI do Velt

Workflow: [`.github/workflows/ci.yml`](../.github/workflows/ci.yml). Roda em todo pull request e em push para `main` e `audit/velt-ux-fixes`. Não usa secrets.

## Jobs

| Job | O que roda | Falha quando |
| --- | --- | --- |
| `go` | Em `server/`: `go vet ./...`, `go test -race -count=1 -p 1 ./...` e, por último, `gofmt -l .` (com o diff no log quando falha). Os três rodam sempre, mesmo que um anterior falhe. O `-p 1` roda um pacote por vez porque `api` e `chat` dividem o mesmo banco e cada teste roda a migração (`ALTER TABLE ... IF NOT EXISTS` pega lock exclusivo); em paralelo isso dava deadlock (SQLSTATE 40P01). Um PostgreSQL 16 efêmero (service container) fica disponível e `VELT_TEST_DATABASE_URL` aponta para ele, então os testes de integração de `internal/api` e `internal/chat` rodam de verdade (sem a variável, eles pulam). | Algum arquivo fora do gofmt, aviso do vet, teste falhando ou data race. |
| `client` | Em `client/` (Node 26): `npm ci`, `npm run typecheck`, `npm run lint`, `npm run test:unit`, `npm run build` com `VITE_SIGNALING_URL=wss://ci.invalid` (o `vite.config.ts` exige a variável no build de produção; `.invalid` nunca resolve). | Erro de tipos, de lint, teste unitário falhando ou build quebrado. |
| `e2e` | Depois de `go` e `client`: Postgres como service container, `npm ci` na raiz e em `client/`, Chromium do Playwright e `npm run test:e2e` (todos os arquivos de `tests/e2e`). O `run-e2e.mjs` sobe o servidor Go e o Vite; com `CI=true` ele não chama o `docker compose` e usa o `DATABASE_URL` do job. Os limites de taxa ficam desligados para a suíte. Se falhar, os traces e screenshots (`e2e-tests/`) ficam como artefato por 7 dias. O trecho do `full-flow-v1` que usa `docker exec` é pulado sem `E2E_HAS_DOCKER`. | Algum teste E2E falhar. |

## Bloquear o merge quando o CI falha

Isso não é configurado no YAML, e sim na proteção de branch do GitHub (feito por quem administra o repositório):

1. Settings → Branches (ou Rules → Rulesets) → regra para `main`.
2. Marcar "Require status checks to pass before merging" e "Require branches to be up to date before merging".
3. Exigir os checks **`go`** e **`client`** (aparecem como "CI / go" e "CI / client" no PR). Eles só aparecem na lista depois de rodarem uma vez.
4. Exigir também **`e2e`** (ligado).

## E2E local

```bash
npm run test:e2e                                 # tudo (sobe o Postgres pelo docker compose)
npm run test:e2e -- tests/e2e/velt-core.spec.ts  # um arquivo
E2E_SKIP_DB=1 DATABASE_URL=postgres://... npm run test:e2e   # banco já rodando
```
