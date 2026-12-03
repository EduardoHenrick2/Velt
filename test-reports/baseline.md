# Velt — Auditoria de baseline (T1)

- Branch: `audit/velt-ux-fixes` (árvore limpa no início da auditoria)
- Método: **auditoria estática** (sem Go/Docker/Postgres nesta máquina, app não foi executado ao vivo). Cada fluxo foi rastreado no código como se o usuário estivesse clicando.
- Verificações automáticas em `client/`: `npm run typecheck` limpo; `npm run test:unit` **318/318 passando**.
- Caminhos relativos à raiz do repo. "Tarefa" = qual T2–T24 resolve.

---

## Tabela resumo

| # | Cenário | Status | Severidade | Tarefas |
|---|---------|--------|-----------|---------|
| 1 | Primeira impressão | ❌ Fail | Alta | T12–T18, T19–T24 |
| 2 | Criar / editar / deletar servidor | ❌ Fail | Alta | T6, T11 |
| 3 | Entrar em chamada (contador, mic/câmera) | ❌ Fail (parcial) | Alta | T3, T10 |
| 4 | Reconexão | ❌ Fail | Crítica | T2, T8, T15 |
| 5 | Persistência do chat | ❌ Fail (chat da chamada) / ✅ canais de texto | Alta | T7, T21 |
| 6 | Upload de avatar | ❌ Fail (recurso não existe) | Alta | T4 (+ backend) |
| 7 | Notificação de chamada | ❌ Fail | Alta | T5, T10 |

**Total Pass: 0/7 — Total Fail: 7/7**

---

## Cenário 1 — Primeira impressão
**Status:** ❌ Fail
**Passos traçados:** login → `/app` → `App` (`client/src/App.tsx:103`, `viewMode='server'`) → sem servidores: estado vazio "Crie seu primeiro servidor" (`App.tsx:524-545`, bom) → com servidor: `ServerHubView`.

**Issues found:**
- O estado vazio "sem servidor" existe e é bom (`App.tsx:529-543`, CTA "Criar servidor" + "Tenho um convite"). O problema começa **depois** de criar o servidor.
- Card de marketing "Chamadas P2P de baixa latência" com métricas **fixas/falsas** ("18–24 ms", "1080p60", "menos de 50 MB de RAM") ocupando 1/3 da tela: `client/src/components/layout/ServerHubView.tsx:663-719`. Repetido no subtítulo do banner (`ServerHubView.tsx:316-318`).
- Seção "Salas de Contexto Dinâmico" quase sempre vazia ("0 ativas" + parágrafo de explicação com jargão "Swarm"): `ServerHubView.tsx:423-609` (texto vazio em `:518-525`). O recurso é **só local** (localStorage `velt.contextRooms.v1`, `client/src/swarm/contextRooms.ts:5`, `:605`): outros membros não veem as salas criadas. "Entrar" numa sala de contexto só entra na 1ª sala de voz (`ServerHubView.tsx:218-224`). Também aparece em `HomeOverview.tsx:730-780`.
- CTA "Entrar" duplicado para a mesma sala: `RoomCard` (`RoomCard.tsx:188`) + botão "Entrar em {sala}" no card de marketing (`ServerHubView.tsx:701-713`) + "Entrar" nas salas de contexto (`ServerHubView.tsx:966-975`) + `HomeOverview.tsx:773`.
- Badge "Verificado" para qualquer servidor do qual você não é dono — não existe conceito de verificação no backend: `ServerHubView.tsx:270-273`.
- Três números de "gente" diferentes na mesma tela (ver Cenário 3): "Online agora: N" (`:293`), "N online" (`:385`), "X / 6" no card (`RoomCard.tsx:110-112`).
- Home (`HomeOverview.tsx`) é sobrecarregada: "Hoje no Velt" (`:637`), "Sua Rede em Tempo Real" com mapa (`:830-858`), "Insights Pessoais" (`:1065`), "Serendipidade e Café Aleatório" (`:1171`), "Agent Innovation Feed" (`:1252`). Nenhum onboarding/tour para o primeiro uso.
- Jargão no tooltip da presença: "Presença online conectada • P2P Ready" (`TopNavBar.tsx:50`).

**Severity:** Alta
**Screenshot description:** hub do servidor com banner, badge "Verificado", 3 contadores, grade de salas de voz, bloco grande "Salas de Contexto Dinâmico" vazio, card lateral de marketing com botão ciano "Entrar em Sala de voz" competindo com o "Entrar" do card.
**Causa raiz:** telas de wireframe/feature-demo (swarm) promovidas a UI principal sem hierarquia; ausência de onboarding.
**Suggested fix:** remover card de marketing (T12), esconder seções vazias/Salas de Contexto (T13), um único CTA por sala (T14), trocar "Verificado" (T22/T23), copy de empty states e onboarding (T19–T21, T24).

---

## Cenário 2 — Criar / editar / deletar servidor
**Status:** ❌ Fail
**Passos traçados:** "Criar servidor" → `CreateServerDialog` → `App.handleCreateServer` (`App.tsx:254-258`) → `useCreateServer` (`client/src/hooks/useVeltServers.ts:34-44`) → `POST /api/servers` (`server/internal/api/api.go:98`, `server_handlers.go:54`). Servidor é inserido no cache (`useVeltServers.ts:40`) e aparece na lista. Criação OK (cria `#geral` + "Sala de voz", `server_handlers.go` ~`:84-86`).

**Issues found:**
- **Não existe editar nem deletar** em lugar nenhum:
  - Backend: rotas só `GET/POST /api/servers` (`server/internal/api/api.go:97-98`). Sem `PATCH`/`DELETE /api/servers/{id}`. `server_handlers.go` só tem `listServers`, `createServer`, `listChannels`.
  - Client: `request()` aceita só `'GET' | 'POST' | 'DELETE'` (`client/src/services/api.ts:60`) — sem `PATCH`; o objeto `api` (`api.ts:115`) não tem `deleteServer`/`updateServer`; `useVeltServers.ts` não tem mutation de update/delete.
  - UI: o botão de engrenagem do hub abre as **configurações globais do usuário**, não do servidor (`ServerHubView.tsx:344-352` → `App.tsx:587` `setSettingsOpen`). Não há menu de contexto de servidor na `ServerSidebar`.
- Já existe ON DELETE CASCADE em tudo que pendura em `servers` (`server/db/schema.sql:34,46,57,71`): deletar a linha de `servers` limpa membros, canais, mensagens e convites. Há padrão de DELETE pronto para copiar: `DELETE /api/invites/{code}` (`api.go:105`).
- Após deletar, o `App` já redireciona sozinho se o `serverId` da URL sumir da lista (`App.tsx:181-185`). Falta tratar chamada ativa naquele servidor (`session.serverId`).

**Severity:** Alta
**Screenshot description:** servidor aparece na barra lateral; clique direito/engrenagem não oferece "Editar" nem "Excluir".
**Causa raiz:** CRUD nunca implementado (nem rota, nem client, nem UI).
**Suggested fix:** T11 (backend: `PATCH` e `DELETE /api/servers/{id}`, só owner, 403 para os demais, 404 para não-membro; evento de presença ou invalidação) + T6 (UI: menu "Configurações do servidor" com renomear e "Excluir servidor" com confirmação digitando o nome; `api.ts` ganhar `PATCH`).

---

## Cenário 3 — Entrar numa chamada de voz
**Status:** ❌ Fail (chamada em si funciona; contadores não)
**Passos traçados:** "Entrar" no `RoomCard` → `onEnterVoiceDirect` → `App.handleEnterVoiceDirect` (`App.tsx:194-234`): `media.ensureStream()` cria stream vazio, liga mic/câmera conforme preferências (`:223-224`), `setSession` → `callActive` (`:371`) monta `RoomView` (`:598-621`). `RoomView` busca `/ice-servers` (`RoomView.tsx:394-412`), abre sinalização (`:414`), WebRTC mesh (`:508`).

**Issues found:**
- A chamada inicia e o contador **dentro da chamada** é correto: `participants.length` = você + peers vindos de `user-joined`/`user-left` da sinalização (`RoomView.tsx:725-748`, cabeçalho `:806-811`, aba `:1096`).
- **Fontes de número inconsistentes** (o "0/6 + 3 online + 2/6" do relato):
  1. `RoomCard` "X / 6" no hub: recebe só **você** quando `isLive`, e `[]` para as outras salas (`ServerHubView.tsx:396-401`; `RoomCard.tsx:44`). Uma sala com 3 pessoas aparece **0/6** para quem está fora. Mesma lógica em `HomeOverview.tsx:701-704`.
  2. "N online" / "Online agora: N": membros do **servidor** conectados ao app via `/ws/presence` (`ServerHubView.tsx:293`, `:385`; `ServerSidebar.tsx:322`, `:885`; `TextChannelView.tsx:560`). Não tem relação com a sala de voz, mas fica no cabeçalho "Salas de Voz" (`ServerHubView.tsx:383-386`), sugerindo que tem.
  3. "N / 6" no cabeçalho da chamada: sinalização (correto).
  4. `TextChannelView` recebe `voiceParticipantCount={session ? 1 : 0}` **fixo** (`App.tsx:557`).
- Causa raiz: **o servidor não expõe ocupação das salas de voz**. Presença (`server/internal/presence/hub.go:27-35`) só tem `status online|offline` por servidor; o hub de sinalização sabe quem está em cada sala (`server/internal/hub/hub.go`) mas só há `/health` com totais (`cmd/server/main.go:154`).
- Mic/câmera: `toggleMic`/`toggleCam` (`App.tsx:168`, `RoomView` → `ControlsBar.tsx:283-349`), atalhos M/C (`App.tsx:342-358`), tooltips presentes. Por leitura, funcionam. Os toggles de mic/câmera do `RoomCard` mudam só a **preferência de entrada** (`App.tsx:582-583`), não o estado ao vivo — tooltip explica ("Entrar com microfone ligado", `RoomCard.tsx:149`), ok.
- Recarregar a página durante a chamada encerra a chamada: `session` é estado React (`App.tsx:141`), não está na URL.

**Severity:** Alta
**Screenshot description:** cabeçalho da chamada "2 / 6"; ao voltar para o hub, o card da mesma sala mostra "1 / 6" (só você) e o card de outra sala ocupada mostra "0 / 6", enquanto o título da seção diz "3 online".
**Suggested fix:** T10 (backend: ocupação por sala de voz no evento de presença, ex. `voice_state {serverId, channelId, userIds}`), T3 (client: uma única fonte por número; renomear "online" para "no servidor"; remover `session ? 1 : 0`).

---

## Cenário 4 — Reconexão
**Status:** ❌ Fail
**Passos traçados:** queda de rede → `socket.onclose` (`client/src/hooks/useSignaling.ts:305-331`) → status `reconnecting` → `useRoomChat` chama `session.handleConnectionLost()` (`client/src/hooks/useRoomChat.ts:67-70`) → linha no chat "Conexão perdida. Tentando reconectar…" (`client/src/services/chat.ts:326`). Reabre → `subscribeOpen` → `handleOpen()` → "Conexão restabelecida." (`chat.ts:302-304`).

**Issues found:**
- **Backoff exponencial já existe** (1s→30s, `useSignaling.ts:24-25, 98-101`), igual em presença (`useVeltMembers.ts:81-83`) e chat de texto (`services/chatSocket.ts:155-163`). Sem jitter em nenhum dos três.
- **Spam:** cada queda gera **2 linhas de sistema** no chat, sem debounce/período de carência nem agregação (`chat.ts:302-304`, `:321-329`). Quedas repetidas = parede de logs.
- **Loop de 1 s (causa raiz provável):** `attempt = 0` é zerado no `onopen` (`useSignaling.ts:237`). Quando o servidor **aceita o upgrade e fecha em seguida** com código não fatal, o cliente reconecta a cada ~1 s para sempre, e cada ciclo publica "restabelecida" + "perdida". Isso acontece em:
  - `1013 server busy` / `1011 internal error` na entrada da sala (`server/internal/handler/websocket.go` `entryCloseCode`, ~`:196-210`; chamado após `upgrade` ~`:134-139`). Não são fatais em `isFatalCloseCode` (`client/src/types/protocol.ts:133-142`).
  - troca de sala sem confirmação: `reconnectNow` fecha com 4000 (`useSignaling.ts:335-340`) → também gera as duas linhas.
- `useSignaling` **não** escuta o evento `online` do navegador (o chat de texto escuta: `useVeltChatSocket.ts:42-43`), então após a rede voltar pode esperar até 30 s.
- O chat de texto faz certo: banner "Reconectando..." em vez de log (`components/chat/ChatWindow.tsx:367-375`; `TextChannelView` idem). O chat da chamada não tem banner, só o ponto pulsante no cabeçalho (`RoomView.tsx:795-801`) e o status no `ControlsBar` (`RoomView.tsx:1177`).
- **Heartbeat já existe no servidor** para as três conexões: ping a cada 10 s, `PongWait` 25 s (`server/internal/models/types.go:32-34`; `handler/websocket.go:266-268, 405`; `handler/presence.go:140-172`; `chat/ws.go:141-158, 268`). O navegador responde pong sozinho. Não há heartbeat de aplicação no client (detecção de "socket zumbi" do lado do cliente depende do TCP).
- ICE: reinício de ICE já existe (`services/mediaRecovery.ts:9, 157`; `services/peerMesh.ts:802-837`). Se `/ice-servers` falhar, segue só com STUN e **não tenta de novo** (`services/webrtcConfig.ts:116-120` retorna ttl 0 → `RoomView.tsx:402` não agenda renovação).

**Severity:** Crítica
**Screenshot description:** painel de chat da chamada com dezenas de pílulas amarelas/cinzas alternando "Conexão perdida. Tentando reconectar…" e "Conexão restabelecida." com o mesmo horário.
**Suggested fix:** T2 (só zerar `attempt` após conexão estável por N s; jitter; tratar 1013 com backoff maior; ouvir `online`; não publicar no chat quedas < ~3–5 s; no máx. 1 aviso por queda), T15 (mover status de conexão do chat para indicador/banner), T8 (heartbeat de aplicação opcional no client — o do servidor já existe).

---

## Cenário 5 — Persistência do chat
**Status:** ❌ Fail no chat **da chamada**; ✅ Pass nos **canais de texto**
**Passos traçados:**
- Chat da chamada (painel lateral do `RoomView`, `RoomView.tsx:1110-1125`) → `useRoomChat` → `ChatSession` em memória → mensagem tipo `chat` pela sinalização. **O servidor não guarda nada**: comentário explícito em `client/src/services/chat.ts:9-10` e `:242-243`. Refresh desmonta tudo → histórico perdido. Quem entra depois não vê mensagens anteriores.
- Canal de texto (`TextChannelView`) → `useVeltChannelMessages` → `api.listMessages` (`client/src/hooks/useVeltChannelMessages.ts:103, 179`) → `GET/POST /api/channels/{id}/messages` (`server/internal/api/api.go:106-107`) → Postgres (`server/internal/chat/store.go:153-157` INSERT, `:181` List). **Persiste** após refresh.

**Qual chat o usuário usou?** O chat **da chamada**. Evidência: as linhas "Conexão perdida/restabelecida" do problema 1 só existem no `ChatSession` (`chat.ts:303, 326`), usado apenas pelo painel da chamada; o canal de texto mostra um banner, não linhas no chat. O aviso "As mensagens ficam só enquanto você estiver na sala." (`components/chat/ChatMessageList.tsx:125`) **quase nunca é visto**: em 1,5 s a sessão já empurra "Você entrou na sala…" (`chat.ts:27, 305-314`), e a lista deixa de estar vazia.

**Issues found:**
- Chat da chamada efêmero por design, sem indicação persistente disso.
- Dois chats diferentes sem explicação para o usuário (painel da chamada vs. canal `#geral`).

**Severity:** Alta
**Screenshot description:** antes do refresh, painel com mensagens; depois do refresh, a chamada caiu (Cenário 3) e ao reentrar o painel mostra só "Você entrou na sala…".
**Suggested fix:** T7. Opção recomendada: o chat da chamada passar a usar o canal de texto do servidor (ou um canal de texto vinculado à sala de voz) via `/ws/chat` + Postgres, que já existe e já tem testes. Alternativa mínima: copy clara e fixa no topo do painel (T21).
**Sobre "localStorage para mensagens":** **não faz sentido como solução principal.** Já há persistência em Postgres, com paginação, autorização por membro e entrega em tempo real (`server/internal/chat/*`). localStorage seria por navegador (outro dispositivo/participante não vê), não sincroniza, cresce sem limite, e guarda conversa de outras pessoas em texto puro no disco. No máximo serve como cache de rascunho/fila offline. Reaproveitar o backend existente é menos código e resolve o problema de verdade.

---

## Cenário 6 — Upload de avatar
**Status:** ❌ Fail — **o recurso não existe**
**Passos traçados:** Configurações → aba Identidade (`client/src/components/SettingsModal.tsx:533-569`): mostra `<Avatar src={user.avatarUrl}>` e "Sair da conta". **Não há input de arquivo** (nenhum `type="file"`/`FileReader` em `client/src`).

**Issues found:**
- Backend sem rota de upload/atualização de perfil (`server/internal/api/api.go:90-107`: só `GET /api/me`). Nada escreve `users.avatar_url`.
- Login Google lê `picture` (`server/internal/auth/google.go:103, 143`) mas **descarta**: `models.User{...}` em `server/internal/api/google_handlers.go:105-112` não preenche `AvatarURL`. Resultado: `avatar_url` é sempre NULL → todo mundo vê iniciais.
- `Avatar` só aceita `http(s)` (`client/src/components/ui/Avatar.tsx:37`): uma futura implementação com `data:`/`blob:` cairia nas iniciais silenciosamente.
- App desktop (Tauri): CSP `img-src 'self' data: blob:` (`client/src-tauri/tauri.conf.json:38`) **bloqueia** qualquer foto remota https (ex. Google). Web (Vercel): `vercel.json` não define CSP, não bloqueia.
- Dentro da chamada o avatar nunca recebe `src` (`RoomView.tsx:1138`; peers só têm `nickname` na sinalização).
- `referrerPolicy="no-referrer"` no `<img>` (`Avatar.tsx:57`) é ok para Google.

**Severity:** Alta
**Screenshot description:** aba Identidade com círculo de iniciais "ED", sem botão "Trocar foto"; nada a enviar.
**Suggested fix:** T4 + backend: `PUT /api/me/avatar` (multipart, limite de tamanho, validar tipo por magic bytes, re-encode/resize, servir de `/media/...` ou storage externo, devolver URL https) e propagar `avatarUrl` por presença; salvar `picture` no login Google; UI de upload com prévia; ajustar CSP do Tauri (`img-src` incluir a origem das imagens).

---

## Cenário 7 — Notificação de chamada
**Status:** ❌ Fail
**Passos traçados:** B entra na sala → servidor manda `user-joined` → `useRoomChat` → `session.handleUserJoined` (`chat.ts:360-370`) → linha de sistema "B entrou na sala." Mais nada.

**Issues found:**
- O aviso existe **só como linha no painel de chat**, que fica recolhido por padrão abaixo de 1024 px (`RoomView.tsx:419-421`).
- `handleUserJoined` **não incrementa `unread`** (`chat.ts:360-370`; só `handleChat` incrementa, `:395`): o badge do botão de chat (`ControlsBar`, `RoomView.tsx:1188`) não acende quando alguém entra.
- Sem som, sem toast, sem `Notification` do navegador (busca por `new Notification|requestPermission|new Audio(` em `client/src` não encontrou nada).
- Com a chamada minimizada (usuário navegando no hub), o `RoomView` fica `hidden` (`App.tsx:599`): nada visível. `CallStatusBar` não mostra entradas.
- Quem **não** está na chamada nunca sabe que uma chamada começou: presença não carrega estado de voz (`server/internal/presence/hub.go:27-35`) — mesma causa raiz do contador (Cenário 3).

**Severity:** Alta
**Screenshot description:** A está no hub com a chamada minimizada; B entra; a tela de A não muda.
**Suggested fix:** T5 (client: toast + som curto de entrada/saída, respeitando "reduzir movimento"/mute; contar `user-joined` como não lido ou badge próprio; `Notification` opcional quando a aba está oculta), T10 (backend: evento de voz na presença para avisar membros do servidor que "B iniciou uma chamada em Sala de voz").

---

## Outros achados de UI (problema 7 do relato)

| Item | Onde | Tarefa |
|------|------|--------|
| Card de marketing "Chamadas P2P de baixa latência" (métricas fixas) | `ServerHubView.tsx:663-719`, subtítulo `:316-318` | T12 |
| Seção vazia "Salas de Contexto Dinâmico" (local-only) | `ServerHubView.tsx:423-609`; `HomeOverview.tsx:730-780` | T13, T19 |
| "Entrar" duplicado | `RoomCard.tsx:188`; `ServerHubView.tsx:701-713, 966-975`; `HomeOverview.tsx:773` | T14 |
| Logs de sistema no chat | `chat.ts:303, 309-310, 326, 368, 376` | T15 |
| Ícones sem tooltip (candidatos: `aria-label` sem `title`/`Tooltip`) | `TopNavBar.tsx:109,124,153`; `ServerSidebar.tsx:695,792`; `TextChannelView.tsx:372,459,921,969,1005,1059,1131,1355`; `RoomView.tsx:944,957,1099`; ícone `MicOff` em `RoomView.tsx:1158`. O dock (`ControlsBar`) **já tem tooltip em todos os botões**. | T16 |
| Barra inferior com botões demais (até 9: mic, PTT, câmera, tela, trocar fonte, chat, dispositivos, bandeja, sair) | `ControlsBar.tsx:274-488` | T17 |
| Badge "MUTADO" pouco visível: `text-[9px]`, fundo `#ef4444/15` | `ControlsBar.tsx:227, 260-271` | T18 |
| Badge "Verificado" sem significado real | `ServerHubView.tsx:270-273` | T22/T23 |
| Jargão "P2P Ready", "Swarm", "Nova Sala Efêmera" | `TopNavBar.tsx:50`; `ServerHubView.tsx:455, 521-523` | T19–T24 |

---

## Final Report
- **Total Pass: 0/7**
- **Total Fail: 7/7** (Cenário 5 passa para canais de texto; o 3 passa no "a chamada inicia")
- **Top 3 prioridades**
  1. **Reconexão (T2/T15):** corrigir o reset de `attempt` no `onopen` (loop de 1 s com 1011/1013) e tirar os avisos de conexão do chat. É o que mais degrada a experiência e polui tudo.
  2. **Ocupação de voz no servidor (T10 → T3/T5):** um único dado de backend (quem está em qual sala de voz) resolve o contador inconsistente **e** a notificação de chamada.
  3. **Chat da chamada persistente (T7)** reaproveitando `/ws/chat` + Postgres que já existem, e **CRUD de servidor (T11 → T6)**, que é barato porque o schema já tem CASCADE.

---

## Notas para os agentes

### bugfixer (T2–T6)
- **T2 reconexão/backoff — JÁ EXISTE backoff exponencial** em `client/src/hooks/useSignaling.ts:24-25, 98-101`, `client/src/hooks/useVeltMembers.ts:81-83` e `client/src/services/chatSocket.ts:155-163`. Não reimplementar. O que falta:
  - `useSignaling.ts:237` zera `attempt` no `onopen`: com fechamento logo após abrir (1011/1013, `server/internal/handler/websocket.go` `entryCloseCode`) vira loop de 1 s. Zerar só após conexão estável (ex. 5–10 s) ou após a primeira mensagem do servidor.
  - Sem jitter (3 lugares).
  - `useSignaling` não ouve `window` `online` (modelo pronto em `useVeltChatSocket.ts:42-43`).
  - O spam vem de `services/chat.ts:302-304` e `:321-329`, disparado por `hooks/useRoomChat.ts:67-70`. Testes que fixam esses textos: `client/tests/chat.test.ts:306, 315, 474` — atualizar junto.
- **T3 contador:** fontes em `ServerHubView.tsx:293, 385, 396-401`; `RoomCard.tsx:44, 110-112`; `HomeOverview.tsx:701-704`; `App.tsx:557` (`session ? 1 : 0` fixo); `RoomView.tsx:806-811, 1096` (este é o único correto). Depende de T10 para mostrar ocupação de salas onde você não está.
- **T4 avatar:** não existe upload (nem UI, nem rota). `Avatar.tsx:37` só aceita http(s). `google_handlers.go:105-112` descarta `ident.Picture`. CSP do Tauri `client/src-tauri/tauri.conf.json:38` bloqueia imagens remotas. `RoomView.tsx:1138` e `VideoTile` não passam `src`. `vercel.json` não tem CSP (não é a causa na web).
- **T5 notificação:** `chat.ts:360-370` (`handleUserJoined` sem `unread`); nenhum som/toast/Notification API no projeto; `RoomView` fica `hidden` quando minimizado (`App.tsx:599`) — o aviso precisa morar no `App`/`CallStatusBar` (`components/layout/CallStatusBar.tsx`). Para quem está fora da chamada depende de T10.
- **T6 deletar servidor (UI):** não há método em `client/src/services/api.ts` (e `request()` em `:60` não aceita `PATCH`), nem mutation em `hooks/useVeltServers.ts`. A engrenagem do hub abre configurações do **usuário** (`ServerHubView.tsx:344-352`). Redirecionamento pós-exclusão já existe (`App.tsx:181-185`); falta encerrar a chamada se `session.serverId` for o excluído (`App.tsx:315-322` `handleLeave`).

### backend-fix (T7–T11)
- **T7 persistência:** **já existe** persistência em Postgres para canais de texto: `server/internal/chat/store.go:153` (Create), `:181` (List), rotas `api.go:106-107`, WS `/ws/chat` (`cmd/server/main.go:127`). O chat **da chamada** é efêmero por design (`client/src/services/chat.ts:9-10, 242-243`). Recomendação: ligar o painel da chamada a um canal de texto (o `#geral` do servidor ou um canal vinculado à sala de voz) em vez de criar outro armazenamento. **localStorage não é recomendado** como solução (ver Cenário 5).
- **T8 heartbeat — JÁ EXISTE no servidor**: `server/internal/models/types.go:32-34` (WriteWait 10 s, PongWait 25 s, PingPeriod 10 s), aplicado em `handler/websocket.go:266-268, 405`, `handler/presence.go:140-172`, `chat/ws.go:141-158, 268`. Não duplicar. Se fizer algo, é no client (detecção de socket zumbi) ou revisar os códigos de fechamento 1011/1013 da entrada da sala (`handler/websocket.go` `entryCloseCode`), que hoje causam loop no client.
- **T9 ICE fallback:** reinício de ICE **já existe** (`client/src/services/mediaRecovery.ts`, `services/peerMesh.ts:802-837`). Lacuna: `services/webrtcConfig.ts:116-120` — se `/ice-servers` falha, retorna ttl 0 e `RoomView.tsx:395-412` nunca tenta de novo (fica sem TURN pela chamada toda). Servidor: `server/internal/turn/turn.go`, `handler/ice.go`.
- **T10 presence join/leave:** o hub de sinalização já envia `user-joined`/`user-left` **dentro da sala** (consumido em `useRoomChat.ts:54-58`, `useWebRTC`). O que falta é a **ocupação das salas de voz** para o resto do servidor: `presence.Event` (`server/internal/presence/hub.go:27-35`) só tem `status online|offline`. Proposta: novo evento (ex. `voice_state`) emitido pelo `hub` de sinalização (`server/internal/hub/hub.go` commitJoin/Leave/commitSwitch) via presença + snapshot inicial. Atualizar `docs/protocol.md` antes (regra do `AGENTS.md`). Destrava T3 e T5.
- **T11 CRUD servidor:** só existem `GET/POST /api/servers` (`server/internal/api/api.go:97-98`; `server_handlers.go:35, 54`). Faltam `PATCH /api/servers/{id}` e `DELETE /api/servers/{id}` (só owner). **CASCADE já está no schema** (`server/db/schema.sql:34, 46, 57, 71`), então o DELETE é uma linha. Padrão de DELETE para copiar: `DELETE /api/invites/{code}` (`api.go:105`, `invite_handlers.go`). Considerar avisar membros online (presença) e derrubar salas de voz ativas daquele servidor.

### ui-cleaner (T12–T18)
- **T12** card de marketing: `client/src/components/layout/ServerHubView.tsx:663-719` (+ cabeçalho do arquivo `:5-7`, subtítulo `:316-318`). Ao remover, o grid `lg:grid-cols-3` (`:373`) precisa virar uma coluna.
- **T13** Salas de Contexto: `ServerHubView.tsx:423-609` e `HomeOverview.tsx:730-780`. Recurso local-only (`client/src/swarm/contextRooms.ts`), "Entrar" só leva à 1ª sala de voz. Esconder quando vazio (ou atrás de flag).
- **T14** CTA duplicado: `RoomCard.tsx:188` (manter este), `ServerHubView.tsx:701-713` (some com T12), `:966-975`, `HomeOverview.tsx:773`.
- **T15** logs no chat: textos em `client/src/services/chat.ts:303, 309-310, 326, 368, 376`; render em `components/chat/ChatMessageList.tsx:130-145`. Status de conexão já é exposto em `RoomView.tsx:795-801` (ponto) e `ControlsBar` (`connectionStatus`, `RoomView.tsx:1177`). Modelo de banner pronto: `components/chat/ChatWindow.tsx:367-375`. Coordenar com bugfixer (T2) — mesmos arquivos.
- **T16** tooltips: o `ControlsBar` **já tem tooltip em todos os botões** (`ControlsBar.tsx:124, 274, 307, 329` e `:391-484`). Candidatos sem tooltip: `TopNavBar.tsx:109, 124, 153`; `ServerSidebar.tsx:695, 792`; `TextChannelView.tsx:372, 459, 921, 969, 1005, 1059, 1131, 1355`; `RoomView.tsx:944, 957, 1099`, ícone `MicOff` `:1158`. Componente pronto: `components/ui/Tooltip.tsx`.
- **T17** barra inferior: `ControlsBar.tsx:274-488` (até 9 botões). Candidatos a menu "Mais": PTT, trocar fonte, dispositivos, bandeja.
- **T18** badge MUTADO: `ControlsBar.tsx:227, 260-271` (`text-[9px]`, `bg-[#ef4444]/15`). Contraste: helper em `client/src/lib/contrast.ts`.

### ux-writer (T19–T24)
- "Salas de Contexto Dinâmico", "Nova Sala Efêmera", texto com "Swarm": `ServerHubView.tsx:429, 455, 473, 521-523`; `HomeOverview.tsx:736`.
- "Verificado": `ServerHubView.tsx:272` (não existe verificação; sugerir "Membro"/papel real: `server.role`).
- "Online agora" vs "online" vs "X / 6": `ServerHubView.tsx:293, 385`; `RoomCard.tsx:110-112` — nomear o que cada número conta ("no servidor" vs "na sala").
- Aviso de chat efêmero escondido: `ChatMessageList.tsx:125` (quase nunca visível, ver Cenário 5) — precisa de copy fixa no topo do painel enquanto T7 não sai.
- Mensagens de conexão: `chat.ts:303, 326`; banner de texto `ChatWindow.tsx:375`.
- Jargão no tooltip de presença: `TopNavBar.tsx:50` ("P2P Ready").
- Estado vazio "sem servidor" **já existe e é bom**: `App.tsx:529-543` — reaproveitar o tom. Sem onboarding de primeira sessão em lugar nenhum.
- Recusas de entrada: `rejectionMessage` usado em `RoomView.tsx:930`.

### Para todos
- Baseline: `tsc` limpo, 318/318 testes unitários. `client/tests/chat.test.ts` fixa os textos de sistema do chat (linhas 306, 315, 396-406, 474) — mudanças em `services/chat.ts` precisam atualizar esses testes.
- Regra do repo (`AGENTS.md`): mudar contrato só depois de atualizar `docs/protocol.md`.
