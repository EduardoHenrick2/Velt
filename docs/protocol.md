# Protocolo de Comunicação Velt (Contrato JSON)

## Objetivo

Definir o contrato estrito de mensagens trocadas entre Cliente (React/TS) e Servidor (Go).

Este é o documento central. Nenhum módulo pode desviar dele.

## Estrutura da Mensagem

```json
{
  "type": "string",
  "room": "string",
  "sender": "string",
  "target": "string (opcional)",
  "payload": "object (opcional)"
}
```

## Tipos de Mensagem

### 1. Sinalização WebRTC (Roteamento Direcionado) — **Em processo de depreciação**

> **Depreciação:** A sinalização P2P Mesh via `/ws` (`offer`, `answer`, `candidate`/ICE) está **em processo de depreciação** em favor do **LiveKit SFU** (`POST /api/channels/{id}/livekit-token`). Mantida temporariamente apenas para compatibilidade durante a migração dos clientes.

Usado para negociação P2P. O campo `target` é **obrigatório** nestes tipos.

#### offer

- **Descrição:** Proposta de conexão WebRTC.
- **Payload:** `{ "sdp": "string", "screen": { "streamId": "string" } (opcional) }`
- **Roteamento:** Enviado APENAS para o `target`.

#### answer

- **Descrição:** Resposta à proposta de conexão.
- **Payload:** `{ "sdp": "string", "screen": { "streamId": "string" } (opcional) }`
- **Roteamento:** Enviado APENAS para o `target`.

#### Campo `screen` (compartilhamento de tela)

- Cada `offer`/`answer` descreve as mídias que o **remetente** envia. Com `screen`, o remetente está compartilhando a tela e as tracks dela chegam no stream cujo id (o `msid` do SDP, `RTCTrackEvent.streams[0].id` no receptor) é `screen.streamId`. Sem `screen`, ele não está compartilhando.
- O receptor guarda o último `screen` aceito de cada peer: o de uma `offer` aceita (não ignorada por colisão) ou o de uma `answer` aplicada. Os streams com outro id são a câmera/microfone.
- O stream da tela mantém o mesmo id enquanto o compartilhamento durar, inclusive ao trocar a fonte (`replaceTrack`, sem renegociação). Encerrar remove as tracks da tela e renegocia, e a mensagem seguinte vem sem `screen`.
- Quem entra depois ou reconecta recebe o estado na primeira `offer`/`answer` da conexão nova. Não há mensagem própria nem estado no servidor.
- `streamId`: string não vazia de até 64 caracteres. Valor inválido é tratado como ausente.
- **Servidor:** nada muda. O payload de sinalização é repassado sem ser lido (o limite de tamanho continua valendo). Clientes antigos ignoram o campo.

#### candidate

- **Descrição:** Candidato ICE para travessia de NAT.
- **Payload:** `{ "candidate": "string", "sdpMid": "string", "sdpMLineIndex": number }`
- **Roteamento:** Enviado APENAS para o `target`.

### 2. Eventos de Sala (Broadcast)

Usado para notificar todos os participantes. O campo `target` é **ignorado** (ou vazio).

#### user-joined

- **Descrição:** Novo usuário entrou na sala.
- **Payload:** `{ "userId": "string", "nickname": "string" }`
- **Roteamento:** Broadcast para todos (exceto o `sender`).

#### user-left

- **Descrição:** Usuário saiu da sala.
- **Payload:** `{ "userId": "string" }`
- **Roteamento:** Broadcast para todos (exceto o `sender`).

### 3. Chat (Opcional)

#### chat

- **Descrição:** Mensagem de texto na sala.
- **Payload:** `{ "message": "string", "timestamp": number }`
- **Roteamento:** Broadcast para todos (exceto o `sender`).

### 4. Troca de canal (`channel_switch`)

Mover a MESMA conexão WebSocket de uma sala para outra, sem fechar o socket nem refazer o handshake. A identidade (`userId`, `nickname`) não muda. O mesmo tipo tem três usos, distinguidos por quem envia e pelo destinatário.

#### Pedido (cliente para servidor)

- **Payload:** `{ "to": "string", "password": "string (opcional)" }`
- `to`: id da sala de destino, 1 a 64 caracteres (as mesmas regras do parâmetro `room`). `password`: 0 a 64 bytes, com a mesma semântica de "Senha da sala".
- O servidor valida o destino como valida uma entrada nova (senha, depois `userId` repetido e sala cheia) e só então muda a conexão de sala, de forma atômica: sai da sala atual e entra na nova na mesma seção crítica.
- `to` igual à sala atual não muda nada, mas ainda recebe o aviso de conclusão.
- Pedido com payload inválido (sem `to`, `to` ou `password` grandes demais) fecha a conexão com 4003, como um `chat` inválido.
- Limite: 2 trocas por segundo por conexão, rajada de 4. Acima disso o servidor fecha com 1013 (não fatal).
- Se a troca for recusada, o servidor fecha a conexão com o mesmo código de uma entrada recusada (4001, 4002, 4004, 1013). Não existe mensagem de erro em JSON. A conexão nunca fica "sem sala".
- Com contas, a troca para um canal de voz de um servidor de que a conta não é membro é recusada com 4004 (o mesmo código e `reason` de senha errada, de propósito: a recusa não revela se o canal existe). Falha na consulta de membership: 1013.

#### Aviso de conclusão (servidor para quem trocou)

- **Mensagem:** `type: "channel_switch"`, `room` = sala nova, `sender` = o próprio `userId`, payload `{ "userId": "string", "nickname": "string", "to": "string" }`.
- É a primeira mensagem da sala nova para esse cliente, antes do sync de `user-joined`. Vale também quando a sala nova está vazia, caso em que o sync não traz nada.
- Toda mensagem com `room` diferente da sala atual do cliente é de uma sala antiga (já estava na fila) e DEVE ser descartada. O cliente passa a considerar a sala nova assim que envia o pedido.

#### Aviso aos que ficaram (servidor para a sala antiga)

- **Mensagem:** `type: "channel_switch"`, `room` = sala antiga, `sender` = quem saiu, payload `{ "userId": "string", "nickname": "string" }`. O payload NÃO leva o destino: o id da sala nova só é conhecido por quem trocou.
- Chega imediatamente antes do `user-left` do mesmo usuário (que continua sendo enviado). Serve para a interface distinguir "foi para outro canal" de uma queda, e para encerrar a conexão P2P com ele sem esperar.
- Roteamento: broadcast para todos da sala antiga (exceto o `sender`).

#### Compatibilidade

- Servidor sem suporte a `channel_switch` fecha a conexão com 4003 ao receber o pedido (tipo desconhecido). O cliente trata 4003 logo após um pedido como "sem suporte" e reconecta normalmente na sala nova, sem avisar o usuário.
- Clientes antigos ignoram o tipo `channel_switch` recebido.
- Os clientes não enviam `user-joined`/`user-left`, e o servidor também não aceita `channel_switch` de ninguém como aviso: só o pedido acima é lido.

## Connection Handshake

A conexão é um WebSocket em `/ws`. A identidade do cliente é definida na URL, não em mensagens:

```
ws://HOST:PORT/ws?room=<room>&userId=<userId>&nickname=<nickname>[&password=<password>][&token=<jwt>]
```

| Parâmetro  | Obrigatório | Regra                                                   |
| ---------- | ----------- | ------------------------------------------------------- |
| `room`     | sim         | 1 a 64 caracteres, sem espaços nas pontas               |
| `userId`   | sim         | 1 a 64 caracteres, único dentro da sala                 |
| `nickname` | sim         | 1 a 64 caracteres, exibido aos outros no `user-joined`  |
| `password` | não         | 0 a 64 bytes (UTF-8). Vazio ou ausente = sala aberta. Usada como veio, sem remover espaços |

| `token`    | não*        | JWT da conta (ver "Autenticação"). Também aceito no header `Authorization: Bearer <jwt>` |

\* Obrigatório quando o servidor roda com `JWT_SECRET`; sem ele (modo anônimo) o parâmetro é ignorado.

### Autenticação (contas)

Com `DATABASE_URL` e `JWT_SECRET` configurados, o servidor tem contas persistentes e a entrada em `/ws` exige um JWT emitido por `POST /api/auth/register` ou `POST /api/auth/login` (ver "HTTP: API REST").

- O token vai no parâmetro `token` (navegadores não conseguem enviar headers num WebSocket) ou no header `Authorization: Bearer <jwt>` (wscat, clientes nativos). Como a senha da sala, ele viaja na query string: só use `wss://` e não registre a query string nos logs do proxy.
- Com token válido, a identidade vem do token e **substitui** os parâmetros: `userId` = `sub` do token (o id da conta no banco) e `nickname` = claim `username`. Os parâmetros `userId` e `nickname` da URL são ignorados (podem ser omitidos), então ninguém se passa por outra pessoa.
- Token ausente, malformado, de assinatura inválida ou expirado: o servidor faz o upgrade e fecha com 4005.
- A validação do token vem antes de qualquer outra (4005, depois 4003, 4004, 4001).
- Como o `userId` é o id da conta, o mesmo usuário não pode estar duas vezes na mesma sala. Uma nova conexão autenticada com o mesmo `userId` **substitui** a anterior (em vez de 4002): a conexão antiga é fechada com 4006, os demais participantes recebem `user-left` e depois `user-joined` para o mesmo id, e o novo cliente recebe o sync normal. Isso cobre a reconexão logo após uma queda (o servidor leva até 25 s para notar a conexão morta) e uma segunda aba ou dispositivo.
- Sem `JWT_SECRET`, o servidor mantém o comportamento anterior (anônimo, `userId` aleatório por conexão, 4002 em duplicata).
- Membership (com contas): quando a sala é o `id` de um canal de voz, o servidor confere no banco, ANTES do upgrade e antes da senha, se a conta do token é membro do servidor dono do canal. Quem não é membro recebe HTTP 404 (`sala não encontrada`) e não entra, não aparece para a sala nem no `voice_state`. Se a consulta falhar, a entrada é recusada como temporária (HTTP 503 com `Retry-After: 5`); nunca se entra sem a checagem. Salas cujo nome não é um canal de voz (inexistente, canal de texto, nome livre) seguem abertas como antes e não geram `voice_state`. Sem contas (modo anônimo, sem banco) nada muda.

### Senha da sala

- Quem cria a sala (primeira entrada) define a senha. Ausente ou vazia = sala aberta.
- As entradas seguintes precisam informar exatamente a mesma senha. Isso vale nos dois sentidos: senha errada numa sala protegida e senha informada numa sala aberta são recusadas com 4004. Os casos não se distinguem (mesmo código, mesmo `reason`).
- Ordem da validação: parâmetros (4003), senha (4004), depois `userId` repetido (4002) e sala cheia (4001). Sem a senha, ninguém descobre se a sala está cheia nem quem está nela.
- O servidor guarda só um hash da senha: PBKDF2-HMAC-SHA256 com sal aleatório de 16 bytes e 600.000 iterações (recomendação OWASP), comparado em tempo constante. A senha em texto nunca é guardada nem registrada em log. O hash some quando a sala fica vazia; quem entrar depois cria uma sala nova e define outra senha.
- Reconexão: o cliente reconecta com um `userId` novo e a MESMA senha. Se todos caírem ao mesmo tempo (ex.: reinício do servidor), o primeiro a voltar recria a sala com essa senha.
- A senha viaja na query string: só use com `wss://` e não registre a query string nos logs do proxy.

Regras:

- Recusas **definitivas** (token, parâmetros, senha, `userId` repetido, sala cheia) usam o upgrade seguido do fechamento com um código da seção "Error Codes": o cliente consegue ler o código (um HTTP 400 seria opaco no navegador) e não deve reconectar.
- Recusas **temporárias** (limite de salas, limite de senhas erradas por IP, capacidade de hash esgotada, falha interna) são respondidas ANTES do upgrade com HTTP 503 e o header `Retry-After` (segundos). No navegador isso aparece como falha de conexão (`onerror` e `onclose` com 1006, sem `onopen`), então o backoff do cliente continua crescendo em vez de recomeçar. Antes, essas recusas faziam o upgrade e fechavam com 1013/1011; como o `onopen` disparava, o cliente zerava o backoff e reconectava a cada 1 s para sempre.
- Para decidir a entrada antes do upgrade, o servidor confere primeiro `Origin` (403) e se o pedido é mesmo um upgrade WebSocket (400). Só depois disso a conexão entra na sala; se o upgrade ainda assim falhar, ela sai na hora (os demais recebem `user-left`).
- Não há encerramento por inatividade de aplicação: numa chamada estabelecida a sinalização fica em silêncio (a mídia vai P2P), então "5 min sem mensagem" derrubaria chamadas saudáveis. Conexões mortas são detectadas pelo ping/pong abaixo.
- Ao entrar, o servidor envia `user-joined` aos demais participantes e, ao novo usuário, um `user-joined` para cada participante já presente (ver "Connection Handshake & State Sync").
- Ao sair (ou cair), o servidor envia `user-left` aos demais.
- Os campos `room` e `sender` de toda mensagem recebida são SOBRESCRITOS pelo servidor com a identidade da conexão. O cliente ainda deve enviá-los preenchidos (são obrigatórios), mas o valor enviado é ignorado.
- `user-joined` e `user-left` são emitidos APENAS pelo servidor. Se um cliente enviar esses tipos, o servidor descarta a mensagem e mantém a conexão.
- Se o `target` não existe na sala, a mensagem é descartada e a conexão é mantida (sem resposta de erro).
- O servidor envia pings WebSocket a cada 10s e encerra conexões sem nenhum tráfego (pong ou mensagem) em 25s, para liberar rápido o lugar de conexões órfãs (queda de rede sem fechamento). Navegadores respondem aos pings automaticamente, sem JavaScript.
- Tamanho máximo de um frame: 65 KB (payload: 64 KB).

## Connection Handshake & State Sync

Quando um cliente entra, ele precisa conhecer id e nickname de quem já está na sala. O servidor resolve isso com o próprio `user-joined`, sem tipo novo de mensagem.

Sequência após o upgrade WebSocket e a validação (`Join` bem-sucedido no Hub):

1. **Sync inicial (só para o novo cliente):** o servidor envia um `user-joined` para cada participante já presente. Em cada mensagem, `sender` e `payload.userId` são o id do participante existente, e `payload.nickname` é o nickname dele. O novo cliente nunca recebe um `user-joined` sobre si mesmo.
2. **Anúncio (para os demais):** o servidor envia a cada participante já presente um `user-joined` sobre o novo cliente, como antes.

Garantias:

- A ordem entre as mensagens do sync inicial não é definida e não deve ser usada.
- Todas as mensagens do sync inicial são enfileiradas antes de qualquer outra mensagem para esse cliente. Portanto chegam antes de qualquer `offer`, `answer` ou `candidate`.
- O servidor registra o cliente, faz o sync e o anúncio na mesma seção crítica. Para cada par de usuários, um conhece o outro exatamente uma vez: ou pelo sync (quem chegou depois) ou pelo anúncio (quem já estava). Não há duplicata nem omissão em entradas simultâneas.
- A primeira pessoa da sala não recebe sync. Uma entrada rejeitada (4001, 4002, 4003, 4004) não recebe sync nem gera anúncio.

Regras para o cliente:

- Todo `user-joined` informa um participante da sala: registrar o nickname e preparar a conexão P2P com ele.
- Os dois lados de um par recebem `user-joined` um do outro, então os dois podem enviar `offer` ao mesmo tempo (colisão de oferta). O cliente DEVE usar "perfect negotiation" (lado educado desfaz a própria offer; lado não educado ignora a offer recebida) e continuar aplicando os `candidate` do peer, mesmo após ignorar uma `offer`.

## Error Codes

Códigos de fechamento WebSocket (faixa de aplicação 4000-4999). O servidor não envia mensagens JSON de erro.

| Código | Nome             | Quando ocorre                                                                 |
| ------ | ---------------- | ----------------------------------------------------------------------------- |
| 4001   | Room Full        | A sala já tem 6 usuários (limite da topologia mesh).                          |
| 4002   | Duplicate User   | Já existe um `userId` igual na sala.                                          |
| 4003   | Invalid Protocol | Parâmetros de conexão ausentes ou inválidos, JSON inválido, `type` desconhecido, campos obrigatórios ausentes ou grandes demais, `offer`/`answer`/`candidate` sem `target`, payload de `chat` inválido, `password` acima de 64 bytes. |
| 4004   | Wrong Password   | Senha ausente ou diferente da senha da sala, ou senha informada numa sala aberta. |

| 4005   | Unauthorized     | Token ausente, inválido ou expirado (só com `JWT_SECRET` configurado). O cliente deve renovar o login. |
| 4006   | Session Replaced | Outra conexão da mesma conta entrou na mesma sala e substituiu esta (ver "Autenticação"). |
| 4007   | Channel Removed  | O servidor dono da sala de voz foi excluído (`DELETE /api/servers/{id}`). A chamada acabou e a sala não existe mais. |

Os códigos 4001, 4002, 4003, 4004, 4005, 4006 e 4007 NÃO devem causar reconexão automática com os mesmos parâmetros.

Identidade por conexão (cliente): cada conexão, inclusive cada reconexão automática, usa um `userId` novo, gerado aleatoriamente (UUID). O servidor pode levar até 25 s (pong) para notar que uma conexão caiu; reaproveitar o `userId` nesse intervalo resultaria em 4002. Para os demais participantes, uma reconexão aparece como `user-left` do id antigo e `user-joined` do novo.

## Limites operacionais

Proteção contra abuso, configurável no servidor (`server/.env.example`). Não muda nenhuma mensagem; o cliente não precisa tratá-los de forma especial.

| Situação | Resposta do servidor | Comportamento esperado do cliente |
| --- | --- | --- |
| Muitas tentativas de conexão do mesmo IP | HTTP 429 antes do upgrade, com `Retry-After` | Falha de conexão comum: reconectar com backoff |
| Limite total de conexões ou por IP atingido | HTTP 503 antes do upgrade | Idem |
| Limite de salas simultâneas atingido (só ao criar sala nova) | HTTP 503 antes do upgrade, `Retry-After: 5` | Idem (falha de conexão comum: o backoff continua crescendo) |
| Muitas senhas erradas do mesmo IP (5 fichas; cada senha errada gasta uma; volta 1 a cada 30 s) | Entradas COM senha: HTTP 503 antes do upgrade, `Retry-After: 30`, antes de conferir a senha. Cada entrada com senha ocupa uma ficha durante a verificação e a devolve se a senha estiver certa, então mais de 5 entradas simultâneas com senha do mesmo IP também podem receber 503. Entradas sem senha não são afetadas | Idem: reconectar com backoff; entra quando o limite libera |
| Capacidade de cálculo de hash esgotada (espera > 5 s) ou falha interna ao entrar | HTTP 503 antes do upgrade, `Retry-After: 5` | Idem |
| Troca de canal (`channel_switch`) recusada por limite ou capacidade | A conexão já está aberta: fechamento com 1013 | Reconectar com backoff. O cliente deve zerar o backoff só depois de a conexão ficar estável por alguns segundos, não no `onopen` |
| `Origin` fora de `ALLOWED_ORIGINS` | HTTP 403 antes do upgrade | Erro de configuração, não de rede |
| Mensagens acima da taxa por conexão | Mensagem descartada em silêncio, conexão mantida | Nenhum (limites bem acima do uso real) |

`ALLOWED_ORIGINS` deve listar a origem web (ex.: `https://velt.example.com`) e as do Tauri: `http://tauri.localhost` e `https://tauri.localhost` (Windows) e `tauri://localhost` (macOS e Linux).

Validação do `chat` no servidor: o `payload` precisa ter `message` (string) e `timestamp` (number); senão a conexão fecha com 4003. O servidor repassa só esses dois campos (campos extras são removidos).

## HTTP: GET /ice-servers

Entrega os servidores STUN e uma credencial TURN temporária. Nenhuma credencial TURN fica no cliente.

- URL: mesma origem do servidor de sinalização, com `ws`→`http` e `wss`→`https` (ex.: `wss://signal.example.com` → `https://signal.example.com/ice-servers`).
- CORS: liberado para as origens de `ALLOWED_ORIGINS` (lista vazia = qualquer origem, só em desenvolvimento). Origem fora da lista: HTTP 403.
- Limite por IP compartilhado com as tentativas de conexão: HTTP 429.
- `Cache-Control: no-store`.

Resposta 200:

```json
{
  "iceServers": [
    { "urls": ["stun:stun.l.google.com:19302"] },
    { "urls": ["turn:turn.example.com:3478?transport=udp"], "username": "1733043600:velt-1f2e3d4c5b6a7980", "credential": "base64..." }
  ],
  "ttl": 43200
}
```

- `iceServers` segue o formato `RTCIceServer` do navegador e pode ser passado direto para `RTCPeerConnection`.
- A credencial segue o esquema "TURN REST API" do coturn (`use-auth-secret`): `username = "<expiração unix>:<rótulo aleatório>"`, `credential = base64(HMAC-SHA1(TURN_SECRET, username))`.
- `ttl`: validade da credencial em segundos (0 quando não há TURN configurado). O cliente deve buscar de novo antes de expirar.
- Se o endpoint falhar, o cliente tenta 3 vezes (até 10 s cada, espera de ~2 s e ~4 s entre elas; falhas de rede, timeout, 5xx, 408 e 429). Outros 4xx e resposta malformada não são repetidos. Esgotadas as tentativas, segue com o que já valia (STUN público, ou a credencial de uma busca anterior) e busca de novo em ~60 s, em vez de ficar sem TURN pela chamada inteira. O log do cliente registra só a tentativa e a categoria da falha, nunca o corpo (que traz a credencial).

## HTTP: API REST (contas e servidores)

Só existe com `DATABASE_URL` e `JWT_SECRET` configurados; sem eles os caminhos `/api/*` respondem 404 e o servidor segue só como sinalização. Corpo e resposta são JSON (`Content-Type: application/json`). CORS e `Origin` seguem a mesma regra de `/ice-servers` (`ALLOWED_ORIGINS`); requisições sem `Origin` (curl) são aceitas, pois a autorização é o token. Rotas protegidas exigem `Authorization: Bearer <jwt>`.

Erros: `{"error": "mensagem"}` com o status HTTP adequado (400 dados inválidos, 401 sem token ou credenciais erradas, 404 não existe ou sem acesso, 409 já existe, 413 corpo grande, 429 limite de taxa).

Limites de taxa (429):

- **Todo** 429 (API, `/ws`, `/ws/presence`, `/ws/chat`, `/ice-servers`) traz o header `Retry-After` com os segundos inteiros até o limite liberar de novo (arredondado para cima, no mínimo 1). O cliente deve esperar pelo menos isso antes de repetir.
- Cada limite é um balde de fichas (rajada + reposição contínua), configurável por variável de ambiente (`server/.env.example`):

| O que | Chave | Padrão | Variáveis |
| --- | --- | --- | --- |
| `register`, `login`, `google` | IP | rajada 10, 1 a cada 2 s | `AUTH_RATE`, `AUTH_BURST` |
| Senha errada no `login` | e-mail | 5 falhas, 1 a cada 3 min (5 por 15 min) | `LOGIN_EMAIL_RATE`, `LOGIN_EMAIL_BURST` |
| Criar servidor | conta | 10 por hora | `SERVER_CREATE_RATE`, `SERVER_CREATE_BURST` |
| Renomear servidor (`PATCH`) | conta | 30 por hora | `SERVER_EDIT_RATE`, `SERVER_EDIT_BURST` |
| Criar convite | conta | rajada 10, 1 a cada 10 s | `INVITE_RATE`, `INVITE_BURST` |
| Aceitar convite | IP (como o auth) e conta | conta: 20 por hora | `INVITE_ACCEPT_RATE`, `INVITE_ACCEPT_BURST` |
| Enviar ou remover foto de perfil (orçamento único) | conta | 5 por minuto | `AVATAR_RATE`, `AVATAR_BURST` |
| Mensagem em canal | conta | rajada 10, 2 por segundo | `CHANNEL_MESSAGE_RATE`, `CHANNEL_MESSAGE_BURST` |
| Exportar conversa | conta | 5 por hora | `EXPORT_RATE`, `EXPORT_BURST` |

- Orçamento por e-mail no login: cada tentativa gasta uma ficha ANTES de consultar o banco e a ficha volta se a senha estiver certa, então só falhas contam. Vale igual para e-mail cadastrado e inexistente, com a mesma mensagem (`muitas tentativas, aguarde um pouco`) e o mesmo momento da resposta: o 429 não revela se a conta existe. Efeito colateral aceito: quem errar a senha de outra pessoa 5 vezes trava o login dela por alguns minutos (só 429 temporário, nunca bloqueio da conta).
- Os contadores ficam na memória de cada instância do servidor. Com N instâncias atrás de um balanceador, o limite efetivo pode chegar a N vezes o configurado, e reiniciar o processo zera tudo. Para mais de uma instância, o caminho é mover os contadores para Redis (junto com a presença).

| Método e caminho | Auth | Corpo | Resposta |
| --- | --- | --- | --- |
| `GET /api/terms` | não | | 200 `{"version"}`: versão vigente dos termos de uso e da política de privacidade |
| `POST /api/auth/register` | não | `{"username","email","password","termsVersion"?}` | 201 `AuthResponse` |
| `POST /api/auth/login` | não | `{"email","password"}` | 200 `AuthResponse` |
| `POST /api/auth/refresh` | não (o refresh token é a credencial) | `{"refreshToken"}` | 200 `AuthResponse` com um par NOVO (ver "Sessão e renovação") |
| `POST /api/auth/logout` | não | `{"refreshToken"}` | 204 sempre (revoga a sessão se o token for conhecido) |
| `POST /api/auth/google` | não | `{"idToken","termsVersion"?}` | 200 `AuthResponse` (conta existente) ou 201 (conta nova). Só existe com `GOOGLE_CLIENT_ID` configurado; sem ele, 404 |
| `GET /api/me` | sim | | 200 `{"user"}` |
| `PUT /api/me/avatar` | sim | `multipart/form-data`, campo `avatar` (arquivo) | 200 `{"user"}` com o `avatarUrl` novo |
| `DELETE /api/me/avatar` | sim | | 200 `{"user"}` (volta para a foto do Google, ou `avatarUrl: null`) |
| `GET /api/users/{id}/avatar` | não | | 200 imagem JPEG 256×256 (ver "Avatar") |
| `GET /api/servers` | sim | | 200 `{"servers":[Server]}` (só os de que a conta é membro) |
| `POST /api/servers` | sim | `{"name"}` | 201 `{"server":Server}` com os canais padrão `geral` (texto) e `Sala de voz` (voz); quem cria vira `owner` |
| `PATCH /api/servers/{id}` | sim (só o dono) | `{"name"}` | 200 `{"server":Server}` (com `role: owner`) |
| `DELETE /api/servers/{id}` | sim (só o dono) | | 204 |
| `GET /api/servers/{id}/channels` | sim | | 200 `{"channels":[Channel]}`. Conta que não é membro recebe 404 |
| `GET /api/servers/{id}/members` | sim | | 200 `{"members":[Member]}`: só quem está online agora. Não membro recebe 404 |
| `POST /api/servers/{id}/invite` | sim (dono/admin) | `{"expiresInHours"?,"maxUses"?}` | 201 `{"invite":Invite}` |
| `GET /api/servers/{id}/invites` | sim (dono/admin) | | 200 `{"invites":[Invite]}`: só os ativos |
| `GET /api/invites/{code}` | não | | 200 `{"server":InvitePreview}`. Não altera nada |
| `POST /api/invites/{code}/accept` | sim | | 200 `{"server":Server,"alreadyMember":bool}`: a conta vira membro |
| `DELETE /api/invites/{code}` | sim (dono/admin) | | 204 |

Avatar (foto de perfil):

- `avatarUrl` pode ser uma URL `https://` (foto do Google) ou um caminho do próprio servidor, `/api/users/{id}/avatar?v=<versão>`, que o cliente resolve contra a origem HTTP da API (a mesma de `/ice-servers`).
- **Login com Google:** a foto (`picture`) é guardada só se for `https://` num host `googleusercontent.com` (ou subdomínio), até 2048 caracteres; senão é ignorada. Conta nova já nasce com ela. Em cada login a foto do Google é atualizada, mas só vira o `avatarUrl` se a pessoa não enviou uma foto própria.
- **Envio (`PUT /api/me/avatar`):**
  - Corpo `multipart/form-data` com o arquivo no campo `avatar`. Outro formato de corpo ou campo ausente: 400 `envie a imagem no campo avatar`.
  - Até 5 MB (5.242.880 bytes) de arquivo. Acima: 413 `imagem maior que 5 MB`.
  - O tipo é decidido pelos primeiros bytes do arquivo (assinatura), nunca pelo nome nem pelo `Content-Type` enviado: PNG (`89 50 4E 47 0D 0A 1A 0A`), JPEG (`FF D8 FF`) ou GIF (`GIF87a`/`GIF89a`). Qualquer outro (WebP, SVG, HEIC...): 415 `formato não suportado, use PNG, JPG ou GIF`.
  - Dimensões lidas do cabeçalho antes de decodificar: até 2048×2048 (2048 passa, 2049 não). Acima, ou arquivo corrompido: 400 `imagem inválida ou grande demais (máximo 2048×2048)`. A imagem decodificada também é conferida (um quadro de GIF maior que a tela declarada, ou dados que não batem com o cabeçalho, são recusados com o mesmo 400). O app reduz a foto para no máximo 2048 px no lado maior antes de enviar, então fotos de celular passam; outros clientes precisam fazer o mesmo.
  - Arquivos "poliglotas" (uma imagem válida com HTML, ZIP ou script anexado depois do fim da imagem) são aceitos só como imagem: o que vem depois é descartado na regravação e nunca é servido.
  - GIF animado: só o primeiro quadro é decodificado; os demais não são lidos.
  - A imagem é recortada no centro para ficar quadrada, reduzida para 256×256 e regravada como JPEG. Só o resultado é guardado (o original não). A regravação descarta metadados como EXIF e localização GPS. GIF animado vira a primeira imagem; transparência vira fundo branco.
  - Limite: 5 por minuto por conta, somando envios e remoções (429 `muitas trocas de foto, aguarde um pouco` + `Retry-After`).
  - A resposta traz o `user` com `avatarUrl = /api/users/{id}/avatar?v=<16 primeiros hex do SHA-256 da imagem>`. A versão muda a cada foto nova, então a URL pode ficar em cache para sempre.
- **Remoção (`DELETE /api/me/avatar`):** apaga a foto enviada; `avatarUrl` volta a ser a foto do Google, se houver, ou `null`. Sem foto enviada também responde 200.
- **Leitura (`GET /api/users/{id}/avatar`):** pública (um `<img>` não envia token). Id malformado ou sem foto enviada: 404. Resposta `Content-Type: image/jpeg`, `Cache-Control: public, max-age=31536000, immutable`, `ETag` (a versão), `X-Content-Type-Options: nosniff` e `Content-Security-Policy: default-src 'none'`. `If-None-Match` igual ao `ETag`: 304 sem corpo. O parâmetro `v` não é conferido; serve só para trocar a URL.
- Depois de enviar ou remover, e quando um login com Google troca o `avatarUrl` (foto do Google nova e nenhuma foto enviada), os membros online dos servidores da conta recebem `member_update` (`status: online`) com o `avatarUrl` novo. Login sem mudança de foto não gera evento.
- Armazenamento: tabela `user_avatars` no PostgreSQL (`bytea`, ~20 a 40 KB por foto), apagada junto com a conta.

Editar e excluir servidor:

- Só o dono (`role: owner`). Membro ou admin: 403 `só o dono pode alterar o servidor` (PATCH) ou `só o dono pode excluir o servidor` (DELETE). Quem não é membro, id malformado ou inexistente: 404 `servidor não encontrado`, como nas outras rotas.
- `PATCH`: `name` com as mesmas regras da criação (1 a 64 caracteres depois de remover espaços nas pontas; 400 `nome do servidor: 1 a 64 caracteres`). Campos desconhecidos são ignorados. Os membros online recebem `server_update` com `action: "updated"` (ver presença).
- `DELETE`: apaga o servidor e, em cascata, membros, canais, mensagens e convites. Não há como desfazer. Em seguida:
  1. quem está numa sala de voz do servidor é desconectado do `/ws` com 4007 (os membros recebem `voice_state` com a sala vazia);
  2. quem assinou um canal do servidor no `/ws/chat` recebe `error` com `code: "not_found"` e perde a assinatura;
  3. os membros online recebem `server_update` com `action: "deleted"` e deixam de receber eventos desse servidor.
- Um segundo `DELETE` responde 404.
- CORS: o preflight libera `GET, POST, PUT, PATCH, DELETE, OPTIONS` (PUT: avatar).

Convites:

- `code`: 6 caracteres de `A-Z` e `2-9` sem os parecidos (sem `0 O 1 I L`), gerados com `crypto/rand`. A busca ignora maiúsculas.
- `expiresInHours`: 1 a 720, padrão 24. `maxUses`: 1 a 1000; ausente = uso ilimitado.
- Convite inexistente, vencido ou esgotado respondem igual: 404 `convite inválido ou expirado`.
- Aceitar é um POST (e não o GET) porque entrar num servidor muda estado, e um GET pode ser repetido por prefetch e preview de links. O cliente chama o GET para mostrar o convite e o POST ao confirmar (a página `/invite/{code}` confirma sozinha com login).
- Quem já é membro recebe 200 com `alreadyMember: true`, sem gastar um uso. O limite de usos vale mesmo com aceites simultâneos.
- Criar convite: 403 para membro comum, 404 para quem não é membro, 429 acima do limite por conta (`INVITE_RATE`) e 409 com 50 convites ativos no servidor.
- `url` = `APP_URL` + `/invite/` + `code`. `APP_URL` é o endereço web do app (servidor), para o link funcionar também de quem usa o app desktop.

```json
Invite        { "code": "string", "url": "string", "serverId": "uuid", "expiresAt": "RFC3339", "maxUses": number|null, "usesCount": number, "createdAt": "RFC3339" }
InvitePreview { "id": "uuid", "name": "string", "iconUrl": "string|null" }
Member        { "userId": "uuid", "username": "string", "avatarUrl": "string|null", "role": "owner|admin|member", "status": "online" }
```


Regras dos campos:

- `username`: 3 a 32 caracteres entre letras, números, `_`, `.` e `-`; único sem distinguir maiúsculas.
- `email`: endereço válido, até 254 caracteres; guardado em minúsculas e único.
- `password`: 8 a 72 bytes (limite do bcrypt). Guardada só como hash bcrypt.
- `name` do servidor: 1 a 64 caracteres.
- `token`: JWT HS256 com `sub` = id da conta (UUID), `username`, `iss` = `velt`, `sid` = id da sessão, `iat` e `exp` (`JWT_TTL`, padrão 15 min).

```json
AuthResponse { "token": "jwt", "refreshToken": "string opaca", "expiresAt": "RFC3339 (validade do token)", "user": User }
```

Sessão e renovação (refresh token rotativo):

- Login, cadastro e login com Google abrem uma **sessão** e devolvem um par: `token` (access token, JWT de 15 min) e `refreshToken` (32 bytes aleatórios em base64url, sem significado; não é JWT). O id da sessão vai no JWT como `sid`.
- O servidor guarda só o SHA-256 do refresh token (tabela `refresh_tokens`), nunca o valor.
- `POST /api/auth/refresh` troca um refresh token válido por um par novo e marca o antigo como usado (**rotação**). Cada refresh token vale **uma vez**.
- Validade: 7 dias sem uso (cada renovação empurra para mais 7 dias) e no máximo 30 dias desde o login. Depois disso, novo login.
- **Detecção de reuso:** apresentar um refresh token já usado revoga a sessão inteira (todos os tokens da família, inclusive o mais novo, que pode estar com um atacante ou com a vítima) e responde 401. Não há janela de tolerância: duas abas que renovam ao mesmo tempo com o mesmo token derrubam a sessão, então o cliente precisa serializar a renovação entre abas (o app usa Web Locks, `navigator.locks.request('velt-refresh')`, e relê o armazenamento depois de pegar a trava).
- Recusas (token desconhecido, vencido, revogado, reusado, conta apagada) respondem igual: 401 `sessão expirada, entre de novo`. Corpo inválido: 400. Limite por IP igual ao de login: 429 com `Retry-After`.
- `POST /api/auth/logout` revoga a sessão do refresh token informado e responde 204 mesmo se ele não existir (não serve de oráculo).
- **Revogação derruba conexões abertas:** ao revogar uma sessão (logout ou reuso), as conexões `/ws`, `/ws/presence` e `/ws/chat` abertas com um JWT daquela sessão (`sid`) são fechadas com 4005 na hora.
- **Conexões abertas não caem quando o JWT vence:** o token só é conferido no handshake. Uma chamada aberta continua; só a próxima reconexão precisa de um token válido (o cliente usa o mais recente).
- O cliente renova sozinho antes de vencer (por volta de 80% da validade, com variação aleatória), ao voltar de segundo plano e, uma única vez, ao receber 401 de uma chamada autenticada ou 4005 num WebSocket; se a renovação falhar, volta para o login.
- **Compatibilidade:** tokens emitidos antes desta versão (7 dias, sem `sid`) continuam aceitos até vencerem, mas não são revogáveis (logout e reuso não alcançam as conexões abertas com eles). Esses logins antigos não têm refresh token: quando o token vence, a pessoa entra de novo uma vez e passa a ter sessão renovável.
- Login com e-mail inexistente e com senha errada respondem igual (401 `credenciais inválidas`).

Aceite dos termos (LGPD):

- `termsVersion` no cadastro registra que a pessoa aceitou os termos de uso e a política de privacidade daquela versão. O cliente pega a versão vigente em `GET /api/terms` e a envia só quando a pessoa marcou o aceite.
- Versão diferente da vigente: 400 `termos desatualizados, recarregue a página e aceite a versão atual`. Versão vazia conta como ausente.
- O servidor guarda `terms_version` e `terms_accepted_at`; a data e hora são do relógio do servidor, nunca do cliente.
- Transição: enquanto a tela de aceite não existe, `termsVersion` é opcional e o cadastro sem ele grava os dois campos como `null`. Quando a tela existir, o campo passa a ser obrigatório (400 sem ele); essa mudança será registrada aqui antes.
- Contas criadas antes do aceite têm `termsVersion: null`. Como pedir o aceite a elas ainda não está definido.
- A versão vigente atual (`2026-12-rascunho`) é provisória: o texto dos termos é RASCUNHO, requer revisão jurídica.

Login com Google (`POST /api/auth/google`):

- `idToken` é o ID token devolvido pelo Google Sign-In no cliente. O servidor confere assinatura, emissor, audiência (`GOOGLE_CLIENT_ID`), validade e e-mail verificado. Token inválido: 401 `token do Google inválido`.
- Conta já vinculada ao `sub` do Google: entra (200).
- E-mail de uma conta com senha, sem vínculo: 409 `este e-mail já tem conta com senha. Entre com a senha`. O servidor NÃO vincula automaticamente.
- Conta nova: precisa de `termsVersion` vigente (400 sem ele, mesmas regras do cadastro). Nome de usuário derivado do nome ou do e-mail, com sufixo se já existir. Cria com 201.
- Contas do Google não têm senha utilizável.

Formatos:

```json
User    { "id": "uuid", "username": "string", "email": "string", "avatarUrl": "string|null", "createdAt": "RFC3339", "termsVersion": "string|null", "termsAcceptedAt": "RFC3339|null" }
Server  { "id": "uuid", "name": "string", "ownerId": "uuid", "iconUrl": "string|null", "role": "owner|admin|member", "createdAt": "RFC3339", "channels": [Channel] (opcional) }
Channel { "id": "uuid", "serverId": "uuid", "name": "string", "type": "text|voice", "position": number }
```

O nome da sala de um canal de voz no `/ws` é o `id` do canal.

## HTTP: POST /api/channels/{id}/livekit-token (LiveKit SFU)

Emite um AccessToken JWT (HS256) do LiveKit para o usuário autenticado entrar na sala SFU correspondente ao canal de voz `{id}`.

- **Autenticação e limites:** exige `Authorization: Bearer <jwt>` (`auth.Middleware`) e aplica CORS + `rateLimitByIPAndUA` (429 com `Retry-After` se exceder).
- **Validação obrigatória de acesso:** o servidor verifica no banco (`channels` + `server_members`) que `{id}` é um UUID válido de um canal existente **e** que `claims.UserID` é membro ativo do servidor dono do canal **e** que o canal é do tipo `voice`. Nunca emite token apenas pelo nome da sala.
- **Respostas:**
  - `200 OK`: `{ "token": "jwt", "url": "string", "room": "uuid" }` — `url` é o `LIVEKIT_URL` configurado; `room` é o UUID normalizado do canal; `token` é um JWT HS256 assinado com `LIVEKIT_API_SECRET` contendo `iss` (`LIVEKIT_API_KEY`), `sub` (`userId`), `name` (`username`), `nbf`, `exp` e `video: { "roomJoin": true, "room": "<channelId>", "canPublish": true, "canSubscribe": true }`.
  - `401 Unauthorized`: token de conta ausente ou inválido.
  - `403 Forbidden`: canal existe e o usuário é membro do servidor, mas o canal não é de voz (ex.: canal `text`).
  - `404 Not Found`: `{id}` malformado, canal inexistente ou usuário não é membro do servidor.
  - `503 Service Unavailable`: `LIVEKIT_URL`, `LIVEKIT_API_KEY` ou `LIVEKIT_API_SECRET` não configurados no servidor.

## WebSocket: GET /ws/presence (presença)

Presença por servidor, separada da sinalização: `/ws` só existe dentro de uma chamada, e quem está online precisa aparecer também fora dela. O app abre uma conexão `/ws/presence?token=<jwt>` ao entrar e a mantém aberta. Só existe com contas ligadas.

- Autenticação, `Origin`, limites por IP, ping de 10 s e pong de 25 s: iguais ao `/ws`. Token ausente ou inválido: fechamento 4005.
- Falha ao carregar o perfil ou os servidores da conta no banco: HTTP 503 com `Retry-After: 5` ANTES do upgrade (antes era upgrade e fechamento com 1011, o que fazia o cliente reconectar a cada 1 s enquanto o banco estivesse fora).
- O cliente não envia nada. O servidor envia JSON de texto:

```json
{ "type": "member_update", "serverId": "uuid", "userId": "uuid", "username": "string", "avatarUrl": "string|null", "role": "owner|admin|member", "status": "online|offline" }
```

- `member_update` vai para todas as conexões de membros do servidor quando a conta passa a ter alguma conexão (`online`) ou perde a última (`offline`). Várias abas da mesma conta contam como uma presença. Quando alguém entra pelo convite, os membros online recebem o `online` dele com `role: member`.
- O estado fica em memória do processo (uma instância). Ao conectar não há snapshot de `member_update`: o cliente busca `GET /api/servers/{id}/members` e refaz a busca a cada reconexão. (Para as salas de voz há snapshot: ver `voice_state` abaixo.)
- Os eventos só chegam para servidores de que a conta era membro ao conectar, mais os que ela entrar depois pelo convite.

### `voice_state` (ocupação das salas de voz)

Quem está em qual sala de voz do servidor, para quem está fora da chamada (contador do card da sala, aviso de "fulano entrou na chamada"). A fonte é o hub de sinalização (`/ws`): o evento sai no mesmo instante em que a sala muda, na mesma seção crítica que gera `user-joined`/`user-left`/`channel_switch`.

```json
{ "type": "voice_state", "serverId": "uuid", "channelId": "uuid", "participants": [ { "userId": "uuid", "username": "string" } ], "snapshot": true }
```

- `participants` é a lista COMPLETA da sala depois da mudança (não é um delta). Lista vazia = sala vazia. A ordem é por `userId` e não tem significado. O cliente substitui o que tinha para esse `channelId`; para notificar entradas e saídas, compara com a lista anterior.
- Enviado a todas as conexões de presença do servidor dono do canal sempre que alguém entra na sala, sai (inclusive por queda, detectada em até 25 s), troca de sala (`channel_switch` gera um evento para cada uma das duas salas) ou é substituído por outra conexão da mesma conta (a lista não muda, mas o evento pode se repetir).
- **Snapshot:** ao conectar em `/ws/presence`, logo depois de se inscrever em cada servidor, a conexão recebe um `voice_state` com `"snapshot": true` para cada sala de voz ocupada desse servidor. Salas vazias não aparecem no snapshot. O mesmo vale para um servidor em que a conta entra pelo convite com a conexão aberta. Eventos ao vivo não têm o campo `snapshot` (ou vêm com `false`): o cliente não deve tocar som nem mostrar aviso para um snapshot.
- Garantia de ordem: para uma mesma conexão de presença, os eventos de uma sala chegam na ordem em que as mudanças aconteceram, e o snapshot chega antes de qualquer evento ao vivo desse servidor. Ao reconectar, o cliente descarta o que tinha e espera o snapshot novo.
- `username` é o nome da conta (o mesmo do `user-joined` com token). Uma conta com duas abas em salas diferentes aparece nas duas.
- Só salas de voz de servidores (a sala do `/ws` cujo nome é o `id` de um canal de voz) geram `voice_state`. O servidor descobre o servidor dono do canal no banco ao entrar na sala, na mesma consulta que confere a membership (ver "Autenticação"): só membros entram, então só membros aparecem na ocupação. Se a consulta falhar, a entrada é recusada (503 ou 1013), nunca liberada sem checagem. Sem contas (modo anônimo) não há `voice_state`.
- Salas com senha também aparecem para os membros (a senha protege a chamada, não a lista de quem está nela).
- Clientes antigos ignoram `type` desconhecido.

### `server_update` (servidor editado ou excluído)

```json
{ "type": "server_update", "serverId": "uuid", "action": "updated", "name": "string" }
{ "type": "server_update", "serverId": "uuid", "action": "deleted" }
```

- Vai para todas as conexões de presença dos membros do servidor (inclusive o dono que fez a mudança).
- `updated`: o cliente troca o nome do servidor na lista. `name` só vem em `updated`.
- `deleted`: o cliente tira o servidor da lista e descarta canais e membros em cache; se estiver numa chamada dele, ela já foi encerrada com 4007. Depois desse evento a conexão não recebe mais nada desse servidor.
- Sem snapshot: ao (re)conectar, o cliente já busca `GET /api/servers`.

## HTTP: mensagens dos canais de texto

Mesmas regras da "API REST" (token, CORS, formato de erro). Só membros do servidor dono do canal leem e escrevem. Canal inexistente, id mal formado e conta que não é membro respondem igual (404), então o endpoint não revela quais ids existem.

Chat da chamada: um canal de **voz** também tem chat persistido, com as mesmas rotas, regras e eventos de um canal de texto, usando o `id` do canal de voz (que é o nome da sala no `/ws`). É assim que o painel de chat da chamada guarda o histórico: quem entra depois, ou recarrega a página, vê as mensagens anteriores. Qualquer membro do servidor pode ler e escrever, mesmo fora da chamada. Antes, canal de voz respondia 400 `canal de voz não tem chat`; um tipo de canal sem chat (não existe hoje) continuaria respondendo 400 `este canal não tem chat`. Sem contas (modo anônimo) não há API: o chat da chamada segue efêmero pela mensagem `chat` da sinalização.

| Método e caminho | Auth | Corpo | Resposta |
| --- | --- | --- | --- |
| `POST /api/channels/{id}/messages` | sim | `{"content"}` | 201 `{"message":Message}` |
| `GET /api/channels/{id}/messages?before={cursor}&limit=50` | sim | | 200 `{"messages":[Message],"nextCursor":"string\|null"}` |
| `GET /api/channels/{id}/messages/export?format=json` | sim | | 200 arquivo JSON (download, ver "Exportar a conversa") |

- `content`: 1 a 2000 caracteres depois de remover espaços e quebras de linha nas pontas. Não pode conter o caractere NUL. O texto é Markdown e o servidor o guarda como veio; quem exibe é responsável por não interpretar HTML. Mais de 10 mensagens em rajada ou 2 por segundo por conta: 429.
- `GET` devolve as mensagens mais recentes primeiro na paginação, mas cada página vem em ordem cronológica (a mais antiga primeiro). Sem `before`, devolve a página mais recente. `before` é o `nextCursor` da página anterior: devolve só mensagens mais antigas que ele. `nextCursor` é `null` quando não há mais nada para carregar. O cursor é opaco; o cliente só o repassa. Cursor inválido: 400.
- `limit`: 1 a 100, padrão 50. Acima de 100 vale 100. Não numérico ou menor que 1: 400.
- Ordem total: `(createdAt, id)`. `createdAt` sempre tem 6 casas decimais e fuso UTC (`2025-01-31T14:03:09.123456Z`), então comparar as strings dá a mesma ordem do servidor.
- Uma mensagem enviada aparece na resposta do `POST` e também no evento `new_message` (inclusive para quem enviou). O cliente deduplica por `id`.

Exportar a conversa (`GET /api/channels/{id}/messages/export?format=json`):

- Baixa o histórico INTEIRO de um canal com chat (texto ou voz, ver "Chat da chamada") como um arquivo JSON. Mesmas regras de acesso das outras rotas de mensagens: token obrigatório; quem não é membro, id malformado ou inexistente recebem 404 `canal não encontrado`.
- `format`: só `json` (padrão quando ausente). `pdf` e qualquer outro valor: 400 `formato não suportado`. (TODO: PDF ainda não existe; quando existir, entra aqui como `format=pdf`.)
- Limite: 5 exportações por hora por conta (`EXPORT_RATE`, `EXPORT_BURST`); acima, 429 com `Retry-After`.
- Resposta 200, `Content-Type: application/json; charset=utf-8`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` e `Content-Disposition: attachment` com nome seguro:
  - `filename="velt-<canal>-<AAAA-MM-DD>.json"`: o nome do canal reduzido a letras ASCII, dígitos, `-`, `_` e `.` (o resto vira `-`, sem pontos nas pontas, no máximo 60 caracteres; vazio vira `canal`). Aspas, barras, `..`, quebras de linha e caracteres de controle nunca chegam ao header.
  - `filename*=UTF-8''<mesmo nome, percent-encoded>` (RFC 6266/5987).
- Corpo, gerado aos poucos (streaming, lotes de 500 mensagens pela mesma ordem `(createdAt, id)`), sem carregar o canal inteiro na memória:

```json
{ "channel": { "id": "uuid", "serverId": "uuid", "name": "string", "type": "text|voice" }, "exportedAt": "RFC3339 UTC", "messages": [Message] }
```

- `messages` vai da mais antiga para a mais recente, no formato `Message` acima. O conteúdo é o Markdown guardado, sem interpretação: quem abrir o arquivo não deve renderizar HTML.
- Se o banco falhar no meio da exportação, a conexão é abortada (o download fica incompleto e o cliente vê erro), em vez de entregar um JSON que parece completo.

```json
Message { "id": "uuid", "channelId": "uuid", "userId": "uuid", "content": "string", "createdAt": "RFC3339 UTC, 6 casas", "author": { "id": "uuid", "username": "string", "avatarUrl": "string|null" } }
```

## WebSocket: /ws/chat (eventos dos canais de texto)

Conexão separada de `/ws` (a de `/ws` é uma sala de chamada, com limite de 6 pessoas e mensagens de sinalização). Uma conexão por aba, que pode assinar vários canais. Só existe com contas ligadas (`DATABASE_URL` e `JWT_SECRET`).

- URL: `/ws/chat?token=<jwt>` (ou `Authorization: Bearer`). Token ausente, inválido ou expirado: upgrade e fechamento com 4005. `Origin` fora de `ALLOWED_ORIGINS`: HTTP 403.
- Todas as mensagens são JSON de texto com o campo `type`. Frame binário, JSON inválido ou `type` desconhecido: fechamento com 4003.
- A conexão pode assinar no máximo 20 canais. Os eventos de um canal só chegam a quem assinou, e assinar exige ser membro (conferido no banco no momento da assinatura).
- Mensagens do cliente acima de 20 por segundo (rajada de 40) são descartadas em silêncio.
- Se o cliente não consome e o buffer de saída enche, o servidor fecha a conexão com 1013. O cliente reconecta, assina de novo e busca a página mais recente por `GET`, para cobrir o que perdeu. O cliente deve fazer essa busca em toda (re)assinatura.

Cliente para servidor:

| `type` | Campos | Efeito |
| --- | --- | --- |
| `subscribe` | `channelId` | Assina o canal. Responde `subscribed` ou `error`. Assinar de novo um canal já assinado é inofensivo. |
| `unsubscribe` | `channelId` | Cancela a assinatura. Sem resposta. |
| `typing` | `channelId` | Avisa os outros assinantes que a conta está digitando. Só vale para canal assinado; senão é ignorado. |

Servidor para cliente:

| `type` | Campos | Quando |
| --- | --- | --- |
| `subscribed` | `channelId` | Depois de `subscribe` aceito. |
| `new_message` | `channelId`, `message` (Message) | Uma mensagem foi criada no canal. Vai para todos os assinantes, inclusive a conexão de quem enviou. |
| `typing` | `channelId`, `userId`, `username` | Outra conta está digitando. Nunca volta para a conexão de origem. |
| `error` | `channelId`, `code`, `message` | `subscribe` recusado, ou canal assinado que deixou de existir (servidor excluído: `code: "not_found"`, a assinatura é cancelada). `code`: `invalid` (id mal formado ou canal sem chat; canais de texto e de voz têm chat), `not_found` (inexistente ou sem acesso), `limit` (mais de 20 canais), `unavailable` (falha interna, tente de novo). A conexão continua aberta. |

Reservado para a fase 2 (ainda não enviado): `message_edited` e `message_deleted`. O cliente deve ignorar `type` desconhecido vindo do servidor.

## Regras de Implementação

### Backend (Go)

- Se `target != ""`, entregar APENAS ao target.
- Se `target == ""`, broadcast para todos na sala (exceto `sender`).
- Usar canal bufferizado `chan []byte`, buffer >= 256) por cliente.
- Descartar mensagem se canal estiver cheio (usar `select` com `default`).
- Health check: `GET /health` responde HTTP 200 com `{"status":"ok","rooms":N,"clients":M}`.
- Porta configurada pela variável de ambiente `PORT` (padrão `8080`).

### Frontend (TypeScript)

- Ao receber `user-joined` (anúncio ou sync inicial), criar `RTCPeerConnection` e enviar `offer` com `target` definido. Colisões de offer são resolvidas por perfect negotiation.
- Ao receber `offer`, processar e enviar `answer` com `target` definido.
- Em toda `offer`/`answer` enviada, incluir `screen` se e só se houver tracks de tela sendo enviadas nessa conexão (ver "Campo `screen`").
- Ao receber `candidate`, adicionar ao `RTCPeerConnection` correspondente.
- Nunca enviar `offer/answer/candidate` sem `target` definido.

## Validação

Antes de implementar qualquer módulo, verifique se ele segue este contrato.

Se houver dúvida, consulte este arquivo.

## Modo de sala com SFU (proposta, ainda não implementada)

**Status:** proposta pendente de aprovação final. Nenhum código implementa esta seção. Até a implementação, o limite continua em 6 (`MaxRoomUsers`) e o comportamento acima não muda.

Regras propostas:

- Salas de até 6 pessoas continuam em malha P2P. As mensagens `offer`, `answer` e `candidate` com `target` seguem exatamente como descritas acima.
- Salas acima de 6 pessoas usam um SFU (Cloudflare Realtime). Cada cliente mantém uma conexão com o SFU, em vez de N-1 conexões P2P.
- O servidor Velt coordena a sala: cria a sessão no SFU, devolve as credenciais e mapeia os participantes. O servidor não processa nem grava mídia.
- O modo (`mesh` ou `sfu`) é decidido pelo servidor na criação da sala e não muda depois.
- Clientes antigos não entram em sala no modo `sfu`. A forma exata da recusa (código de fechamento) será definida na implementação.

Pontos em aberto antes da implementação:

- Formato das mensagens de sinalização do SFU.
- Tamanho máximo final da sala (10 ou 12 pessoas).
- Como a sala passa de mesh para SFU quando o sexto participante entra, sem derrubar quem já está na chamada.
