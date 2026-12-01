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

### 1. Sinalização WebRTC (Roteamento Direcionado)

Usado para negociação P2P. O campo `target` é **obrigatório** nestes tipos.

#### offer

- **Descrição:** Proposta de conexão WebRTC.
- **Payload:** `{ "sdp": "string" }`
- **Roteamento:** Enviado APENAS para o `target`.

#### answer

- **Descrição:** Resposta à proposta de conexão.
- **Payload:** `{ "sdp": "string" }`
- **Roteamento:** Enviado APENAS para o `target`.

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

## Connection Handshake

A conexão é um WebSocket em `/ws`. A identidade do cliente é definida na URL, não em mensagens:

```
ws://HOST:PORT/ws?room=<room>&userId=<userId>&nickname=<nickname>
```

| Parâmetro  | Obrigatório | Regra                                                   |
| ---------- | ----------- | ------------------------------------------------------- |
| `room`     | sim         | 1 a 64 caracteres, sem espaços nas pontas               |
| `userId`   | sim         | 1 a 64 caracteres, único dentro da sala                 |
| `nickname` | sim         | 1 a 64 caracteres, exibido aos outros no `user-joined`  |

Regras:

- O servidor faz o upgrade e SÓ DEPOIS valida. Se a validação falhar, fecha a conexão com um código da seção "Error Codes" (o cliente consegue ler o código; um HTTP 400 seria opaco no navegador).
- Ao entrar, o servidor envia `user-joined` aos demais participantes e, ao novo usuário, um `user-joined` para cada participante já presente (ver "Connection Handshake & State Sync").
- Ao sair (ou cair), o servidor envia `user-left` aos demais.
- Os campos `room` e `sender` de toda mensagem recebida são SOBRESCRITOS pelo servidor com a identidade da conexão. O cliente ainda deve enviá-los preenchidos (são obrigatórios), mas o valor enviado é ignorado.
- `user-joined` e `user-left` são emitidos APENAS pelo servidor. Se um cliente enviar esses tipos, o servidor descarta a mensagem e mantém a conexão.
- Se o `target` não existe na sala, a mensagem é descartada e a conexão é mantida (sem resposta de erro).
- O servidor envia pings WebSocket a cada 54s e encerra conexões que não respondem com pong em 60s. Navegadores respondem automaticamente.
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
- A primeira pessoa da sala não recebe sync. Uma entrada rejeitada (4001, 4002, 4003) não recebe sync nem gera anúncio.

Regras para o cliente:

- Todo `user-joined` informa um participante da sala: registrar o nickname e preparar a conexão P2P com ele.
- Os dois lados de um par recebem `user-joined` um do outro, então os dois podem enviar `offer` ao mesmo tempo (colisão de oferta). O cliente DEVE usar "perfect negotiation" (lado educado desfaz a própria offer; lado não educado ignora a offer recebida) e continuar aplicando os `candidate` do peer, mesmo após ignorar uma `offer`.

## Error Codes

Códigos de fechamento WebSocket (faixa de aplicação 4000-4999). O servidor não envia mensagens JSON de erro.

| Código | Nome             | Quando ocorre                                                                 |
| ------ | ---------------- | ----------------------------------------------------------------------------- |
| 4001   | Room Full        | A sala já tem 6 usuários (limite da topologia mesh).                          |
| 4002   | Duplicate User   | Já existe um `userId` igual na sala.                                          |
| 4003   | Invalid Protocol | Parâmetros de conexão ausentes ou inválidos, JSON inválido, `type` desconhecido, campos obrigatórios ausentes ou grandes demais, `offer`/`answer`/`candidate` sem `target`. |

Os códigos 4001 e 4002 NÃO devem causar reconexão automática com os mesmos parâmetros.

Identidade por conexão (cliente): cada conexão, inclusive cada reconexão automática, usa um `userId` novo, gerado aleatoriamente (UUID). O servidor pode levar até 60 s (pong) para notar que uma conexão caiu; reaproveitar o `userId` nesse intervalo resultaria em 4002. Para os demais participantes, uma reconexão aparece como `user-left` do id antigo e `user-joined` do novo.

## Limites operacionais

Proteção contra abuso, configurável no servidor (`server/.env.example`). Não muda nenhuma mensagem; o cliente não precisa tratá-los de forma especial.

| Situação | Resposta do servidor | Comportamento esperado do cliente |
| --- | --- | --- |
| Muitas tentativas de conexão do mesmo IP | HTTP 429 antes do upgrade | Falha de conexão comum: reconectar com backoff |
| Limite total de conexões ou por IP atingido | HTTP 503 antes do upgrade | Idem |
| Limite de salas simultâneas atingido (só ao criar sala nova) | Upgrade e fechamento com código padrão 1013 (Try Again Later) | Idem (1013 não é fatal) |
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
- Se o endpoint falhar, o cliente usa só STUN público (sem relay).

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
- Ao receber `candidate`, adicionar ao `RTCPeerConnection` correspondente.
- Nunca enviar `offer/answer/candidate` sem `target` definido.

## Validação

Antes de implementar qualquer módulo, verifique se ele segue este contrato.

Se houver dúvida, consulte este arquivo.
