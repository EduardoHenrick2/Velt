# Política e Arquitetura de Segurança — Velt v1.0

Este documento descreve as medidas de segurança implementadas no Velt v1.0 e o processo para relatar vulnerabilidades.

---

## 1. Autenticação e Gestão de Sessão

- **Tokens JWT (`server/internal/auth/token.go`):**
  - Assinatura exclusivamente via `HS256` (`jwt.WithValidMethods([]string{"HS256"})`), prevenindo ataques de confusão de algoritmo (`alg: none` e troca RSA/HMAC).
  - Validação obrigatória do emissor (`iss: "velt"`) e da expiração (`exp`, TTL padrão de 7 dias configurável via `JWT_TTL`).
  - O servidor recusa iniciar caso `JWT_SECRET` tenha menos de **32 caracteres**.
  - Erros de token retornam sempre a mesma resposta genérica (`invalid token`), sem expor se o problema foi expiração, assinatura ou formato.
  - Em todas as conexões autenticadas (REST `/api/*`, WebSockets `/ws`, `/ws/chat`, `/ws/presence`), a identidade (`userId` e `username`) é extraída exclusivamente do JWT verificado — parâmetros enviados pelo cliente na URL ou no payload nunca podem falsificar identidade.
- **Senhas de Conta (`server/internal/auth/password.go`):**
  - Hash com `bcrypt` usando fator de custo **12** (~250 ms por verificação).
  - Comprimento validado entre **8 e 72 bytes** (respeitando o limite real do `bcrypt` sem truncamento silencioso).
  - Equalização de tempo no login (`BurnPasswordCheck`): quando o e-mail não existe, o servidor executa uma verificação `bcrypt` equivalente para impedir enumeração de contas por tempo de resposta.
- **Senhas de Sala (`server/internal/roompass`):**
  - Senhas de salas protegidas nunca são registradas em logs (mascaradas no cliente e omitidas no servidor) e possuem proteção dedicada contra força bruta por IP.

---

## 2. Rate Limiting e Proteção contra Abuso / DoS

O backend Go aplica limitadores *token bucket* em múltiplas camadas (`server/internal/limit`, `server/internal/config/config.go`):

| Escopo / Rota | Variáveis de Config | Padrão | Objetivo |
|---|---|---|---|
| Autenticação (`/api/auth/*`) | `AUTH_RATE` / `AUTH_BURST` | `0.5/s`, burst `10` (por IP) | Protege contra força bruta e exaustão de CPU do `bcrypt` |
| Novas conexões WS e `/ice-servers` | `JOIN_RATE` / `JOIN_BURST` | `2/s`, burst `30` (por IP) | Previne floods de handshake |
| Conexões simultâneas | `MAX_CONNECTIONS`, `MAX_CONNECTIONS_PER_IP`, `MAX_ROOMS` | `1000` total, `20`/IP, `500` salas | Limita memória e descritores abertos |
| Tentativas de senha de sala | `PasswordFailures` (por IP) | Reserva token antes do hash; reembolsa se acertar | Bloqueia força bruta em salas com senha (fecha com `1013`) |
| Criação de convites | `INVITE_RATE` / `INVITE_BURST` | `0.1/s`, burst `10` (por conta) | Limita spam de links; máximo de 50 convites ativos por servidor |
| Envio de mensagens em canais de texto | `CHANNEL_MESSAGE_RATE` / `CHANNEL_MESSAGE_BURST` | `2/s`, burst `10` (por conta) | Previne spam no histórico persistente (HTTP `429`) |
| Mensagens no WebSocket de sinalização | `MESSAGE_RATE` / `MESSAGE_BURST`, `CHAT_RATE` / `CHAT_BURST` | `50/s` (burst `200`), chat `2/s` (burst `10`) | Protege o hub contra flood de sinalização |
| Troca de canal de voz (`channel_switch`) | `SwitchRate` / `SwitchBurst` | `0.5/s`, burst `4` (por conexão) | Fecha conexão abusiva com WebSocket `1013` |

- **Proxy reverso (`TRUST_PROXY`):** O cabeçalho `X-Forwarded-For` só é considerado quando `TRUST_PROXY=true` (deploy atrás de proxy confiável como Render/Caddy), evitando spoofing de IP.
- **Limites de payload:** Todas as requisições REST usam `http.MaxBytesReader` (ex.: 32 KiB para mensagens de chat) e frames WebSocket respeitam `MaxMessageSize`.

---

## 3. Sanitização de Markdown e Prevenção a XSS

- **Chat Persistente (`client/src/components/chat/ChatMarkdown.tsx`):**
  - Renderizado com `react-markdown` **sem plugins de HTML cru**: qualquer tag `<script>`, `<img onerror=...>` ou markup HTML injetado é renderizado estritamente como texto literal.
  - Lista estrita de elementos permitidos (`allowedElements`): `p`, `strong`, `em`, `code`, `pre`, `a`, `ul`, `ol`, `li`, `blockquote`, `br`, com `unwrapDisallowed` ativo (imagens, títulos e tabelas arbitrárias são neutralizados).
  - Esquemas de URL perigosos (como `javascript:` ou `data:`) são filtrados automaticamente.
  - Links externos abrem com `target="_blank"` e `rel="noopener noreferrer nofollow"`.
- **Content Security Policy (Tauri Desktop — `client/src-tauri/tauri.conf.json`):**
  - `default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `base-uri 'self'`, restringindo a execução apenas ao bundle empacotado.

---

## 4. Controle de Acesso, Privacidade e Origens

- **Validação estrita de Origem (`ALLOWED_ORIGINS`):** Em produção (`VELT_ENV=production`), o servidor recusa iniciar sem `ALLOWED_ORIGINS` e `APP_URL` definidos. Requisições CORS e handshakes WebSocket fora da lista recebem HTTP `403`.
- **Autorização por papel e ocultação de existência:**
  - Endpoints de canais, mensagens e membros retornam `404` tanto para IDs inexistentes quanto para não-membros, evitando vazamento de IDs de servidores/canais.
  - Apenas `owner` e `admin` podem criar, listar ou revogar convites (`403` para membros comuns).
  - Aceitação de convites usa transação com lock pessimista (`SELECT ... FOR UPDATE`), impedindo que duas requisições simultâneas ultrapassem `max_uses`.
  - Códigos de convite são gerados com `crypto/rand` em um alfabeto de 31 caracteres (`31^6` combinações).
- **Privacidade de mídia (WebRTC P2P):** Áudio, vídeo e compartilhamento de tela trafegam criptografados (DTLS-SRTP) diretamente entre os participantes; o servidor Go nunca recebe nem grava mídia.
- **Cache PWA (`client/vite.config.ts`):** O Service Worker marca `/ws`, `/api/*`, `/ice-servers` e `/health` como `NetworkOnly`, garantindo que tokens, credenciais TURN temporárias e dados autenticados nunca sejam armazenados no cache offline.
- **Higiene de logs:** URLs de banco (`DATABASE_URL`), tokens JWT e senhas de sala não são exibidos em logs ou mensagens de erro.

---

## 5. Reporte de Vulnerabilidades

Se você encontrar uma falha de segurança no Velt:

1. **Não** abra uma Issue pública expondo detalhes exploráveis.
2. Envie um relato privado aos mantenedores (ou via *Security Advisories* do repositório no GitHub) contendo:
   - Descrição do problema e impacto potencial;
   - Passos claros para reprodução ou prova de conceito;
   - Versão afetada e ambiente (Web/PWA, Desktop Windows ou Servidor Go).
3. Responderemos com avaliação inicial e plano de correção coordenada antes da divulgação pública.
