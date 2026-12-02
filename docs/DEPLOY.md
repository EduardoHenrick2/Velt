# Velt — Instalação e deploy

Guia para rodar o Velt localmente e publicá-lo com HTTPS/WSS e TURN.

> **Estado:** os arquivos de `deploy/` são modelos e **ainda não foram testados** num deploy real. Revise cada passo no primeiro uso.

## 1. Peças

| Peça | O que faz | Onde |
|---|---|---|
| Servidor de sinalização (Go) | WebSocket `/ws`, `GET /ice-servers` (STUN + credencial TURN temporária), `/health` | `server/` |
| Cliente web (React) | Interface no navegador | `client/` → `client/dist` |
| App desktop (Tauri) | Mesmo cliente empacotado para Windows/macOS/Linux | `client/src-tauri/` |
| Proxy reverso (Caddy) | HTTPS/WSS automático, serve o cliente web | `deploy/Caddyfile` |
| TURN (coturn) | Relay de mídia para quem está atrás de NAT simétrico/CGNAT | `deploy/turnserver.conf` |

A mídia (áudio/vídeo) vai direto entre os participantes (P2P). O servidor Go só troca mensagens de sinalização. O coturn só carrega mídia quando a conexão direta falha.

## 2. Desenvolvimento local

Requisitos: Go 1.22+, Node 20+, e Rust 1.94+ para o app desktop.

```bash
# Terminal 1: servidor (sem variáveis: aceita qualquer origem, sem TURN)
cd server
go run ./cmd/server

# Terminal 2: cliente web
cd client
cp .env.example .env.development.local   # VITE_SIGNALING_URL=ws://localhost:8080
npm ci
npm run dev                               # http://localhost:5173

# Desktop (opcional)
npm run tauri:dev
```

No log do servidor aparecem avisos `warning: ALLOWED_ORIGINS is empty` e `TURN_URLS is empty`. Em desenvolvimento local isso é esperado.

Testes do servidor: `cd server && go test ./... && go vet ./...`.

## 3. Variáveis

- **Servidor:** todas documentadas em `server/.env.example`. O servidor **recusa iniciar** com valor inválido e, com `VELT_ENV=production`, sem `ALLOWED_ORIGINS`.
- **Cliente:** só `VITE_SIGNALING_URL` (`client/.env.example`). Ela entra no bundle na hora do build. `npm run build` e `npm run tauri:build` **falham** se ela estiver vazia. Nenhum segredo vai para o cliente.
- **Docker compose:** `deploy/.env.example` (`VELT_DOMAIN`, `TURN_SECRET`).

### Origens permitidas (`ALLOWED_ORIGINS`)

O navegador envia o header `Origin`, e o servidor compara com a lista exata, sem barra no final:

| Cliente | Origem |
|---|---|
| Web | `https://velt.example.com` |
| Tauri no Windows | `http://tauri.localhost` (e `https://tauri.localhost` se o app usar esquema https) |
| Tauri no macOS/Linux | `tauri://localhost` |
| Dev (Vite) | `http://localhost:5173` |

Se faltar a origem do Tauri, o app desktop recebe 403 ao conectar.

## 4. Produção com docker compose (VM com IP público)

Requisitos: VM Linux com Docker, domínio apontando para o IP da VM e UDP liberado.

1. **Firewall:**

   | Porta | Protocolo | Uso |
   |---|---|---|
   | 80, 443 | TCP | HTTP/HTTPS (Caddy) |
   | 443 | UDP | HTTP/3 (opcional) |
   | 3478 | TCP e UDP | TURN |
   | 49152-65535 | UDP | relay do TURN |
   | 5349 | TCP | TURN sobre TLS (só se habilitado) |

   A porta 8080 do servidor Go **não** deve ser aberta: só o Caddy fala com ela.

2. **Segredo TURN e domínio:**
   ```bash
   cp deploy/.env.example deploy/.env
   # edite VELT_DOMAIN e TURN_SECRET (openssl rand -hex 32)
   ```

3. **Servidor:**
   ```bash
   cp server/.env.example server/.env
   ```
   Ajuste:
   ```
   VELT_ENV=production
   ALLOWED_ORIGINS=https://<VELT_DOMAIN>,http://tauri.localhost,https://tauri.localhost,tauri://localhost
   TRUST_PROXY=true
   TURN_URLS=turn:<VELT_DOMAIN>:3478?transport=udp,turn:<VELT_DOMAIN>:3478?transport=tcp
   ```
   Deixe `TURN_SECRET` vazio aqui. O compose injeta o valor de `deploy/.env`.

4. **Cliente web:**
   ```bash
   cd client
   echo "VITE_SIGNALING_URL=wss://<VELT_DOMAIN>" > .env.production
   npm ci && npm run build      # gera client/dist
   ```

5. **Subir:**
   ```bash
   docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
   ```

6. **Em nuvem com NAT 1:1** (AWS, GCP, Azure), descomente `external-ip=` em `deploy/turnserver.conf` com o IP público.

### Verificação

```bash
# Credenciais ICE (precisa de Origin permitido)
curl -s -H "Origin: https://<VELT_DOMAIN>" https://<VELT_DOMAIN>/ice-servers
# Esperado: {"iceServers":[{"urls":["stun:..."]},{"urls":["turn:..."],"username":"<expiração>:velt-...","credential":"..."}],"ttl":43200}

# Origem estranha deve ser recusada
curl -s -o /dev/null -w "%{http_code}\n" -H "Origin: https://evil.example" https://<VELT_DOMAIN>/ice-servers   # 403

# Saúde (de dentro da VM)
docker compose -f deploy/docker-compose.yml exec velt-server /app/velt-server -health
```

No navegador:
- o console do app mostra `[Velt] ICE: 2 servidor(es) do servidor de sinalização, com TURN`;
- em `chrome://webrtc-internals`, um par de candidatos `relay` comprova que o TURN funciona.

### Plataformas sem UDP (Render, Railway, Fly sem IP dedicado etc.)

O servidor Go e o cliente web funcionam atrás de qualquer proxy com WebSocket e TLS. O coturn precisa de UDP e de uma faixa de portas, então deve rodar numa VM à parte. Nesse caso, aponte `TURN_URLS` para essa VM.

## 5. App desktop (Tauri)

```bash
cd client
echo "VITE_SIGNALING_URL=wss://<VELT_DOMAIN>" > .env.production
npm run tauri:build
```

- O endereço do servidor fica gravado no app. Trocar de servidor exige um novo build.
- A CSP do app (`client/src-tauri/tauri.conf.json`) permite `wss:` (sinalização) e `https:` (`/ice-servers`).
- As origens do Tauri precisam estar em `ALLOWED_ORIGINS` (seção 3).

## 6. Segurança

- **`TRUST_PROXY=true` só** com a porta do servidor fechada para a internet. Com ela aberta, qualquer pessoa forja `X-Forwarded-For` e escapa dos limites por IP.
- **`TURN_SECRET`** fica só em `deploy/.env` e na memória do servidor/coturn. Se vazar, troque nos dois lugares e reinicie. As credenciais já emitidas morrem no fim do `TURN_TTL`.
- **Logs:** não ative o access log do proxy com a query string. A URL do `/ws` contém sala, apelido e a senha da sala (quando houver). O servidor Go nunca registra a senha.
- **Senha da sala:** só com `wss://` (a senha viaja na URL). O servidor guarda apenas o hash PBKDF2 em memória. Cada verificação custa CPU de propósito: PBKDF2 com 600.000 iterações levou ~130 ms num i7-1185G7 (medido com o Node/OpenSSL; a implementação Go ainda não foi medida e deve ser um pouco mais lenta). Isso vale para cada entrada numa sala protegida. O servidor usa no máximo metade dos núcleos para isso e recusa com 1013 se a fila passar de 5 s.
- **Limites:** os padrões (`server/.env.example`) cabem com folga numa malha de 6 pessoas. Recusas aparecem no log do servidor (`rate limit ...`) e, para o cliente, como HTTP 429/503 ou fechamento 1013, que o cliente trata reconectando.
- **Salas sem senha:** quem souber o nome da sala entra. Para salas sensíveis, use senha de sala. As contas usam e-mail e senha (JWT).

## 7. Problemas comuns

| Sintoma | Causa provável |
|---|---|
| Build do cliente falha com "VITE_SIGNALING_URL não definida" | Falta `client/.env.production` ou a variável no CI |
| Servidor não sobe: "invalid configuration" | Valor inválido em `server/.env`; a mensagem diz qual |
| App desktop não conecta (403) | Origem do Tauri ausente em `ALLOWED_ORIGINS` |
| Página https não conecta, console fala de ws:// | Use `wss://` em `VITE_SIGNALING_URL` |
| Funciona na mesma rede, falha entre redes | TURN ausente, porta UDP fechada ou `external-ip` faltando |
| `[Velt] ICE: não foi possível buscar /ice-servers` | Proxy não encaminha `/ice-servers`, ou CORS/origem recusada |

## 8. Produção atual e banco de dados

| Peça | Onde roda |
|---|---|
| Cliente web | Vercel |
| Servidor Go (sinalização `/ws` e API `/api`) | Render, em `wss://velt-imgr.onrender.com` |
| Banco PostgreSQL | Supabase, **plano gratuito**, via `DATABASE_URL` nas variáveis do serviço no Render |

> **Ressalva: confirmar o host do banco.** Este documento não confirma qual endereço do Supabase está na `DATABASE_URL` do Render. Confira no painel do Render (Environment do serviço) e anote aqui só o tipo de host, nunca a URL com a senha:
>
> - conexão direta: `db.<ref>.supabase.co:5432`;
> - pooler em modo sessão: `<região>.pooler.supabase.com:5432`;
> - pooler em modo transação: `<região>.pooler.supabase.com:6543`.
>
> Isso importa para o backup: o `pg_dump` precisa de conexão direta ou de pooler em modo sessão, porque o modo transação (porta 6543) não serve para dump.

Pontos do plano gratuito do Supabase que afetam o Velt (confira os valores atuais no painel, porque mudam):

- limite de tamanho do banco: as mensagens dos canais de texto são o que mais cresce;
- o projeto é pausado depois de um período sem uso, e as contas não entram até alguém reativá-lo no painel;
- não há backup que se possa baixar pelo painel no plano gratuito. Por isso existe o roteiro abaixo.

O servidor aplica `server/db/schema.sql` em todo início (seção 2). Alterações de tabela, como as colunas de aceite dos termos em `users`, entram no primeiro start depois do deploy. **Faça um backup antes de publicar um deploy que mude o `schema.sql`.**

### Backup manual (roteiro, não automatizado)

Nada aqui roda sozinho. Execute numa máquina de confiança e guarde o arquivo fora do repositório.

**Cuidado (LGPD):** o dump contém e-mails, hashes de senha e mensagens. Guarde-o criptografado e com acesso restrito, nunca faça commit dele e apague as cópias antigas.

1. Instale o cliente PostgreSQL com `pg_dump` **da mesma versão major do servidor ou mais nova** (a versão aparece no painel do Supabase, em Database). Um `pg_dump` mais velho que o servidor recusa o dump.
2. Pegue a URL de conexão direta, ou do pooler em modo sessão, no painel do Supabase (Connect). Acrescente `?sslmode=require` se não vier.
3. Coloque a URL numa variável sem deixá-la no histórico do terminal:

   ```powershell
   # PowerShell
   $env:BACKUP_DATABASE_URL = Read-Host "URL do banco"
   ```

   ```bash
   # bash
   read -rs -p "URL do banco: " BACKUP_DATABASE_URL && export BACKUP_DATABASE_URL
   ```

4. Gere o dump do schema `public`, onde estão as tabelas do Velt, em formato custom (comprimido, restaurável por tabela):

   ```bash
   pg_dump "$BACKUP_DATABASE_URL" --schema=public --format=custom --no-owner --no-privileges --file "velt-$(date +%Y-%m-%d).dump"
   ```

   No PowerShell, troque `"$BACKUP_DATABASE_URL"` por `$env:BACKUP_DATABASE_URL` e o nome por `"velt-$(Get-Date -Format yyyy-MM-dd).dump"`.

5. Confira se o arquivo abre e lista as tabelas `users`, `servers`, `server_members`, `channels`, `messages` e `invites`:

   ```bash
   pg_restore --list velt-AAAA-MM-DD.dump | grep "TABLE DATA"
   ```

6. Teste a restauração num Postgres local descartável (o do `docker compose`), nunca no banco de produção:

   ```bash
   docker compose up -d postgres
   pg_restore --no-owner --no-privileges --clean --if-exists \
     -d "postgres://velt:velt_dev_password@localhost:5432/velt" velt-AAAA-MM-DD.dump
   ```

7. Limpe a variável (`unset BACKUP_DATABASE_URL` ou `Remove-Item Env:BACKUP_DATABASE_URL`).

**Alternativa com a CLI do Supabase:** `supabase db dump` gera SQL em texto. Ele roda o `pg_dump` dentro de um contêiner, então precisa do Docker:

```bash
supabase db dump --db-url "$BACKUP_DATABASE_URL" -f velt-schema.sql
supabase db dump --db-url "$BACKUP_DATABASE_URL" --data-only -f velt-dados.sql
```

Frequência sugerida: antes de todo deploy que altere `server/db/schema.sql` e uma vez por semana enquanto o projeto estiver no plano gratuito.
