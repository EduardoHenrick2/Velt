# Velt — Re-teste final (T25)

- Branch: `audit/velt-ux-fixes` (37 commits sobre `main`, 105 arquivos, +9528/-839).
- Método: igual à T1. Fiz **auditoria estática**, porque não há Go, Docker nem Postgres aqui e o app não foi executado. Tracei cada fluxo no código, partindo do clique até o backend.
- Verificações em `client/`, rodadas por mim:
  - `npm run typecheck`: limpo.
  - `npm run lint`: limpo.
  - `npm run test:unit`: **477/477** (a baseline tinha 318/318).
- **O código Go nunca foi compilado.** Revisei todos os arquivos de `server/` alterados (ver "Riscos não verificáveis").
- Os caminhos são relativos à raiz do repo.

## Resumo

| Cenário | Baseline | Final | Status |
|---|---|---|---|
| 1. Primeira impressão | Fail | Pass parcial | Melhorou |
| 2. Criar / editar / deletar servidor | Fail | Pass parcial (editar sem UI) | Melhorou |
| 3. Entrar em chamada + contador | Fail | Pass | Melhorou |
| 4. Reconexão | Fail (Crítica) | Pass | Melhorou |
| 5. Persistência do chat | Fail | Pass (com login) | Melhorou |
| 6. Upload de avatar | Fail (não existia) | Pass | Melhorou |
| 7. Notificação de chamada | Fail | Pass parcial | Melhorou |

**Total: 4 Pass, 3 Pass parcial, 0 Fail.** Nenhum cenário piorou. Há uma regressão pontual (Home, ver Cenário 1). Todos os resultados dependem de o Go compilar. Hoje, só os testes do pacote `avatar` falham ao compilar.

---

## Cenário 1 — Primeira impressão
**Baseline:** Fail. **Final:** Pass parcial.

**O que foi corrigido e está ligado na UI:**
- **Hub mais limpo:**
  - O card de marketing "Chamadas P2P de baixa latência" saiu.
  - A seção de salas temporárias some quando não há nenhuma ativa (`lib/hubSections.ts`, usado em `ServerHubView.tsx`).
  - O "Verificado" virou o papel real da pessoa no servidor (`ServerHubView.tsx:309`).
- **Estados vazios** vêm da copy: `EMPTY_STATES.noVoiceChannels` e `EMPTY_STATES.noTextChannels` (`ServerHubView.tsx:463, 695`) e `EMPTY_STATES.callChatEmpty` (`ChatMessageList.tsx:126`).
- **Um CTA por sala:** "Entrar", ou "Voltar" quando é a sua chamada (`RoomCard.tsx:187-197`).
- **Tooltips** nos botões só com ícone (T16).
- **Jargão removido:** "P2P Ready" saiu do `TopNavBar`, e a Home usa `LABELS.*`.

**O que ainda falha:**
- **O tour de boas-vindas (T22) nunca aparece.** `ONBOARDING_STEPS` existe só em `client/src/copy/onboarding.ts`. Nenhum componente o importa (`grep ONBOARDING_STEPS` em `.tsx` dá 0 resultados). Hoje é copy morta. Responsáveis: ui-cleaner (componente), com a copy do ux-writer.
- **Jargão ainda visível ao usuário:**
  - `SettingsModal.tsx`:
    - aba "Integrações & Swarm" (`:80`)
    - "Adapta pela malha P2P" (`:114`)
    - "Painel contextual Velt Swarm" (`:490`)
    - "Swarm Audit Log" (`:1307`)
    - "Velt Swarm (N Agentes)" (`:1616`)
  - `TextChannelView.tsx`:
    - "TL;DR gerado pelo Swarm" (`:420, :421, :1035, :1041`)
    - "O Swarm precisa de…" (`:1115`)
    - "Criar Sala Efêmera: …" (`:966`)
  - `FriendsView.tsx:1716`: "chamada P2P".
  - `QualityIndicator.tsx:57`: rótulo padrão `'P2P'` no `aria-label` (leitor de tela).
  - `CollabWorkspace.tsx`:
    - `aria-label` "Workspace colaborativo P2P" (`:807`)
    - "DataChannel …" (`:857, 862`)

  (`LegalModal.tsx:55-57` cita WebRTC/sinalização num texto legal, aceitável.) Responsável: ux-writer.
- **2 `TODO(copy)` restantes** em `ServerHubView.tsx:88` (`inVoiceNowLabel`, texto local "N em chamada agora") e `:992` ("Participando"/"Participar" fixos). Responsável: ux-writer.
- **Regressão na Home:** a T14 tirou o "Entrar" das salas temporárias em `HomeOverview.tsx` (`handleJoinContextRoom` removido) e não pôs nada no lugar. No hub, o commit 655e032 restaurou "Participar", mas na Home não há como participar de uma sala temporária. Responsável: ui-cleaner.

**Severidade restante:** Média.

---

## Cenário 2 — Criar / editar / deletar servidor
**Baseline:** Fail. **Final:** Pass parcial.

**Criar:** continua OK.

**Deletar: Pass.**
- **Na UI:** a engrenagem do hub abre `ServerActionsMenu` (`ServerHubView.tsx:393`), e o clique direito na lateral também (`ServerSidebar`).
- **Confirmação:** `DeleteServerDialog` pede que o nome seja digitado (`lib/serverActions.ts` `canConfirmDelete`).
- **Cliente:** `useDeleteServer` → `api.deleteServer`. Se a chamada era nesse servidor, ela é encerrada (`App.tsx:349`); se o servidor sumiu da lista, também (`App.tsx:357`).
- **Backend:** `DELETE /api/servers/{id}` só para o dono, com `owner_id` repetido no `WHERE`. Depois do delete, `CloseScope` + `CloseChannels` + `server_update deleted` (`server/internal/api/server_handlers.go:152-250`).
- **Outros membros:** o `server_update` remove o servidor do cache (`hooks/useVeltMembers.ts:93-96`).

**Editar: Fail na UI.**
- O backend `PATCH /api/servers/{id}`, `api.updateServer` e `useUpdateServer` (`hooks/useVeltServers.ts:77`) existem.
- `useUpdateServer` **não é usado em nenhum componente**.
- `ServerMenuItem` só tem `'invite' | 'delete'` (`lib/serverActions.ts:7`). Não existe "Renomear servidor".
- O evento `server_update updated` está ligado (`renameServerInCache`), mas nada na UI dispara o PATCH.
- Responsável: **bugfixer** (T6).

**Severidade restante:** Média.

---

## Cenário 3 — Entrar em chamada + contador
**Baseline:** Fail. **Final:** Pass.

- **Uma única fonte para os contadores:**
  - A ocupação vem do `voice_state` (`useVoiceStateMap`, `App.tsx:145`) e passa por `occupantsFor`/`toRoomPreviews` no hub (`ServerHubView.tsx:470`) e na Home (`HomeOverview.tsx:701`).
  - O `voiceParticipantCount={session ? 1 : 0}` fixo foi trocado por `liveVoiceCount` (`App.tsx:430, 601`).
  - Uma sala com 3 pessoas agora mostra 3 para quem está fora.
- **Backend:** o hub de sinalização notifica o observer, que chama `presence.SetVoiceRoom`. Ao conectar em `/ws/presence`, chega um snapshot.
- **Mic/câmera:**
  - A barra visível tem Mic, Câmera, Tela, Chat e Sair (`lib/callControls.ts:51`).
  - PTT, trocar fonte, dispositivos e bandeja foram para o menu "⋯".
  - Nenhuma prop de handler foi removida do `ControlsBar` (diff conferido).
  - O badge MUTADO está maior e com contraste (T18).

**Resta (risco, não falha de fluxo):**
- **`/ws` não verifica se quem entra é membro do servidor.** `client.Scope = s.scopeOf(room)` em `server/internal/handler/websocket.go:145` só converte o canal em servidor (`presence/store.go:47-54`, sem filtro por `user_id`).
- Consequência: qualquer conta que saiba o UUID do canal entra na sala e **aparece no `voice_state` dos membros**, inflando o contador e gerando aviso.
- Responsável: backend-fix.

**Severidade restante:** Média (segurança/integridade do contador).

---

## Cenário 4 — Reconexão
**Baseline:** Fail (Crítica). **Final:** Pass.

- **Backoff:** `services/reconnectPolicy.ts` (`ReconnectTracker`) aplica jitter de ±20%, teto de 30 s e limite de 5 tentativas (`CALL_MAX_ATTEMPTS`).
- **Reset do contador:** só acontece após 10 s de conexão estável (`markOpen`, `reconnectPolicy.ts:112`).
- **Onde está ligado:** em `useSignaling.ts:287/383` e `useVeltMembers.ts:78/116`. O `chatSocket.ts:141-148` usa a mesma regra de estabilidade, reimplementada.
- **Evento `online`** ligado em `useSignaling.ts:417`.
- **Recusa temporária de entrada:** agora responde HTTP 503 com `Retry-After` **antes** do upgrade (T8, `handler/websocket.go`). Isso elimina o loop de 1 s causado por 1011/1013 depois do `open`.
- **Fim do spam no chat:**
  - `ChatSession.handleOpen` não publica mais "Conexão restabelecida" (`services/chat.ts:319-332`).
  - `handleConnectionLost` não publica nada (`:338-345`).
  - O status vai para o indicador `CallConnectionStatus` no cabeçalho (`RoomView.tsx:823`).
  - Quando desiste, aparece o botão "Reconectar" (`ConnectionStatus.tsx:88-99`), ligado via `requestReconnect` → `reconnectNonce` → `retryNowRef` (`useSignaling.ts:451`).
- **ICE:** a primeira busca faz 1 tentativa. Se falhar, uma nova busca é agendada (`RoomView.tsx:413-419`, `webrtcConfig.ts:255-262`).

**Nota menor:** o JSDoc de `loadIceServers` ficou acima de `iceLoadOptions` (`webrtcConfig.ts:236-252`). É cosmético.

---

## Cenário 5 — Persistência do chat
**Baseline:** Fail. **Final:** Pass (com login).

- **Painel da chamada:** usa `useCallChat` (`RoomView.tsx:434`). Com token, envia e lê o **canal de voz** pelo `/ws/chat` e por `GET/POST /api/channels/{id}/messages` (`hooks/useCallChat.ts:39-41`).
- **Backend:** passou a aceitar chat em canal de voz (`server/internal/chat/store.go`, `chatAllowed`).
- **Depois do refresh**, ao entrar de novo na sala, o histórico é carregado do Postgres.
- **Token:** chega ao `RoomView` (`App.tsx:651`).

**Resta:**
- **No modo salvo, erros de carregar ou enviar só vão para o console.** `notify = console.warn` em `hooks/useCallChat.ts:40`. O usuário não vê "não foi possível carregar o histórico". Responsável: bugfixer.
- **Sem login** (modo convidado), o chat continua efêmero por design, e o aviso é `EMPTY_STATES.callChatEmpty`.
- **Recarregar a página durante a chamada ainda encerra a chamada**, porque `session` é estado React. Isso não foi escopo, mas é o primeiro atrito ao testar o refresh.

**Severidade restante:** Baixa.

---

## Cenário 6 — Upload de avatar
**Baseline:** Fail (não existia). **Final:** Pass.

- **UI:** `AvatarUploader` na aba Identidade (`SettingsModal.tsx:548`).
  - Valida PNG/JPEG/GIF de até 5 MB (`lib/avatar.ts:61`).
  - Chama `api.uploadAvatar` → `PUT /api/me/avatar` → `updateUser`, que grava na sessão (`hooks/useAuth.tsx:100-107`). Com isso, a foto sobrevive ao refresh e aparece nas outras abas.
- **Exibição:**
  - `Avatar` aceita caminho do servidor via `resolveAvatarSrc` (`components/ui/Avatar.tsx:41`).
  - Na chamada, as fotos vêm de `memberAvatars` (`App.tsx:668`).
- **Backend:**
  - Valida pelos magic bytes, limita a 4096 px, re-encoda para JPEG 256x256 sem EXIF e aplica rate limit por conta.
  - A leitura pública `GET /api/users/{id}/avatar` sai com `nosniff` e com CSP.
  - A foto do Google agora é salva (`google_handlers.go`).
- **CSP do Tauri:** `img-src` ganhou `https:` (`client/src-tauri/tauri.conf.json:38`).

**Resta (baixo):**
- **Tauri em dev:** a API em `http://localhost` continua bloqueada para `<img>`, porque `img-src` não inclui `http://localhost:*`, ao contrário do `connect-src`.
- **Login Google de conta existente:** troca `avatar_url` sem chamar `presence.UpdateProfile` (`google_handlers.go:59`), então os outros só veem a foto nova no próximo `member_update`.
- Responsável: backend-fix.

---

## Cenário 7 — Notificação de chamada
**Baseline:** Fail. **Final:** Pass parcial.

- **Dentro da chamada:**
  - `useRoomChat` empurra entrada/saída para `useVeltCallStore.pushCallNotice` (`hooks/useRoomChat.ts:40`).
  - O `CallToast` é montado no `App` (`App.tsx:707`), então aparece mesmo com a chamada minimizada.
  - Toca um som curto, que pode ser desligado (`CallToast.tsx:89-92`).
- **Fora da chamada:** `useVoiceStateNotices` mostra "Fulano começou uma chamada" com o botão "Entrar" (`App.tsx:154`).

**Resta:**
- **O aviso de chamada começando só vale para o servidor aberto na tela.** `useVoiceStateNotices` recebe `serverId: selectedServer?.id` (`App.tsx:155`), e `channelNames` só tem as salas do servidor selecionado (`App.tsx:709`). Uma chamada em outro servidor seu não gera aviso. Responsável: bugfixer.
- **Sem `Notification` do navegador** quando a aba está oculta (era opcional na T5).

**Severidade restante:** Média.

---

## Falhas por agente

**bugfixer**
- **Cenário 2 ainda falha em "editar":** `useUpdateServer` (`client/src/hooks/useVeltServers.ts:77`) e `api.updateServer` existem, mas nenhum componente os usa. Adicione `'rename'` ao `ServerMenuItem` (`client/src/lib/serverActions.ts:7`, só para o dono) e um diálogo "Renomear servidor" no `ServerActionsMenu`, que chame `useUpdateServer`.
- **Cenário 7 está parcial:** `useVoiceStateNotices` só recebe o servidor aberto (`client/src/App.tsx:154-157`), e o `CallToast` só conhece os nomes das salas desse servidor (`App.tsx:709`). Avise chamadas que começam em qualquer servidor seu: use `voice_state` de todos os servidores e, ao clicar em "Entrar", navegue para o servidor certo.
- **Cenário 5:** no modo salvo, os erros do chat da chamada vão só para `console.warn` (`client/src/hooks/useCallChat.ts:40`). Mostre-os no painel, como o `TextChannelView` faz.

**backend-fix**
- **Cenário 3, segurança:** o `/ws` não verifica se quem entra é membro do servidor (`server/internal/handler/websocket.go:145` e o switch em `:445`; `presence/store.go:47-54` não filtra por usuário). Qualquer conta com o UUID do canal entra na sala e vaza ocupação no `voice_state` de outros membros. Faça uma checagem de membership com `claims.UserID` antes do `admit` e recuse com 4003 ou 404.
- **Build Go:** `server/internal/avatar/avatar_test.go:141, 142, 154` chama `image.NewGray(w, h)`, mas a stdlib é `NewGray(r image.Rectangle)`. Isso não compila, e `go test ./internal/avatar` e `go vet ./...` falham. Troque por `image.NewGray(image.Rect(0, 0, w, h))`.
- **Cenário 6, baixo:** `refreshGoogleAvatar` (`server/internal/api/google_handlers.go:59`) não chama `presence.UpdateProfile`.

**ui-cleaner**
- **Cenário 1 ainda falha no onboarding:** `ONBOARDING_STEPS` (`client/src/copy/onboarding.ts`) não é renderizado em lugar nenhum. Crie o tour de 3 passos (dispensável e salvo em localStorage) ancorado em "Criar servidor", no "Entrar" do primeiro `RoomCard` e na barra da chamada.
- **Regressão:** a Home (`client/src/components/layout/HomeOverview.tsx`, seção de salas temporárias) perdeu o único botão de participar (`handleJoinContextRoom` removido). Faça como no hub (commit 655e032): "Participar" sem segundo "Entrar".
- **Tauri dev:** `img-src` (`client/src-tauri/tauri.conf.json:38`) não permite `http://localhost:*` nem `http://127.0.0.1:*`, então os avatares da API local não carregam no app desktop em desenvolvimento.

**ux-writer**
- **Cenário 1:** ainda há jargão em texto de usuário:
  - `SettingsModal.tsx:80, 114, 490, 1307, 1616` ("Swarm", "malha P2P")
  - `TextChannelView.tsx:420, 421, 966, 1035, 1041, 1115` ("TL;DR gerado pelo Swarm", "Sala Efêmera")
  - `FriendsView.tsx:1716` ("chamada P2P")
  - `QualityIndicator.tsx:57` (`aria-label` "P2P")
  - `CollabWorkspace.tsx:807, 857, 862`
- Resolva os 2 `TODO(copy)` em `ServerHubView.tsx:88` (`inVoiceNowLabel`) e `:992` ("Participando"/"Participar"), movendo-os para `copy/labels.ts`.

---

## Riscos não verificáveis (Go)

Nada disso foi compilado. A revisão foi feita lendo os arquivos inteiros e cruzando assinaturas entre pacotes.

**1. Erro de compilação confirmado por leitura:** `server/internal/avatar/avatar_test.go:141, 142, 154`, com `image.NewGray` recebendo dois `int`. Afeta só o binário de teste do pacote `avatar`. O código de produção desse pacote não é afetado.

**2. Pontos conferidos sem problema encontrado:**
- Imports (nenhum faltando ou sobrando).
- `:=` sem variável nova.
- Interfaces:
  - `*hub.Hub` implementa `api.VoiceRooms.CloseScope`.
  - `presence.GormStore` implementa `handler.VoiceChannels`.
  - `gormAvatarStore` implementa `avatarStore`.
  - Os fakes de teste batem com as interfaces.
- Duplicatas entre `_test.go` e pacote.
- Ciclos de import (não há).
- `go.mod`: nenhuma dependência nova; `r.PathValue` e `http.MaxBytesError` existem desde o Go 1.22.
- Colunas de `schema.sql` (`user_avatars`, `users.google_avatar_url`) contra o GORM e o SQL cru.

**3. Fora do alcance de uma análise estática:**
- **Testes com Postgres** (`server_crud_test.go`, `chat/integration_test.go`): pulam sem `VELT_TEST_DATABASE_URL`, então nunca rodaram.
- **Migração:** `schema.sql` ganhou tabela e coluna. Bancos existentes precisam de migração, e não vi script de migração incremental. Confirmar como o deploy aplica o schema.
- **Locks:**
  - O hub de sinalização chama o observer, que pega o lock do `presence`, enquanto segura o próprio lock. A ordem é fixa, porque `presence` nunca chama o `hub`.
  - Sem deadlock aparente, mas não foi exercitado com `-race`.
- **Mapa possivelmente nil:** `presence/hub.go` decrementa `h.online[serverID][userID]` no `Unregister`. Hoje é seguro porque `RemoveServer` limpa os assinantes antes, mas é frágil.
- **`scopeOf`:** faz 1 consulta ao banco por conexão e por `channel_switch` no `/ws`, com timeout de 2 s. Isso é limitado por rate limit, mas não foi medido.
- **Rodar no CI:** `go build ./... && go vet ./... && go test ./...` antes do merge.

---

## Top 3 prioridades restantes

1. **Fazer o Go compilar e passar no CI:** corrigir `avatar_test.go:141/142/154` e rodar `go vet` e `go test` (com Postgres) antes do merge. Nada do backend foi executado até agora. Responsável: backend-fix.
2. **Checar membership no `/ws`:** `handler/websocket.go:145`. É o único ponto de segurança aberto, e ele corrompe exatamente o contador que a branch corrigiu. Responsável: backend-fix.
3. **Fechar as metades que faltam na UI:**
   - "Renomear servidor" (bugfixer).
   - O tour de onboarding que nunca é exibido (ui-cleaner).
   - O jargão "Swarm"/"P2P" restante em Configurações e no canal de texto (ux-writer).
