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

## Regras de Implementação

### Backend (Go)

- Se `target != ""`, entregar APENAS ao target.
- Se `target == ""`, broadcast para todos na sala (exceto `sender`).
- Usar canal bufferizado `chan []byte`, buffer >= 256) por cliente.
- Descartar mensagem se canal estiver cheio (usar `select` com `default`).

### Frontend (TypeScript)

- Ao receber `user-joined`, criar `RTCPeerConnection` e enviar `offer` com `target` definido.
- Ao receber `offer`, processar e enviar `answer` com `target` definido.
- Ao receber `candidate`, adicionar ao `RTCPeerConnection` correspondente.
- Nunca enviar `offer/answer/candidate` sem `target` definido.

## Validação

Antes de implementar qualquer módulo, verifique se ele segue este contrato.

Se houver dúvida, consulte este arquivo.
