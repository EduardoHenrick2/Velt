# Velt — Arquitetura Híbrida (Supabase + Go Enxuto + LiveKit SFU) e Plano de Migração

Este documento define a arquitetura alvo da Fase 3/4 do Velt, o plano de substituição do evento `voice_state` pelo **Supabase Realtime**, e a lista exata de arquivos da antiga malha **P2P Mesh** a serem depreciados após o cutover para o **LiveKit SFU**.

---

## 1. Arquitetura Híbrida

A separação de responsabilidades divide o sistema em três camadas bem definidas:

| Camada | Tecnologia | Responsabilidades |
|---|---|---|
| **Dados, Auth, Storage & Realtime** | **Supabase** (Postgres + RLS + GoTrue + Storage + Realtime) | - Autenticação (email/senha e Google OAuth via `auth.users`).<br>- Persistência relacional (`users`, `servers`, `server_members`, `channels`, `rooms`, `messages`, `invites`, `user_avatars`, `user_sessions`) protegida por RLS em 100% das tabelas.<br>- Armazenamento de avatares no bucket `avatars` (`storage.objects`).<br>- Presença online, ocupação de salas de voz (`voice_state`) e chat em tempo real via Supabase Realtime (`Presence` + `Broadcast`). |
| **Control Plane / Regras de Negócio** | **Backend Go Enxuto** | - Geração de **LiveKit Access Tokens** (JWT assinado com `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET`) somente após validar JWT do Supabase + membership no servidor + senha/limite da sala (`rooms`).<br>- Regras de negócio que exigem atomicidade ou segredo server-side (ex.: resgate atômico de convites `invites`, moderação/kick via LiveKit Server SDK, webhooks do LiveKit para encerrar salas). |
| **Media Plane (SFU)** | **LiveKit SFU** | - Roteamento seletivo de áudio, vídeo e screen share (simulcast, SVC, adaptive stream) substituindo a topologia P2P Mesh.<br>- Elimina a necessidade de cada cliente manter $N-1$ `RTCPeerConnection` e remove o servidor TURN customizado do fluxo principal. |

### Fluxo de Entrada em Sala de Voz (Cutover)

1. O cliente autenticado no Supabase solicita ao backend Go enxuto um token LiveKit (`POST /api/livekit/token` com `channelId` e `password?` opcional, enviando o access token do Supabase).
2. O backend Go valida o JWT do usuário, verifica membership via Postgres/RLS ou query server-side, checa `rooms.is_locked` / `rooms.password_hash` / `rooms.max_participants` e emite um LiveKit JWT com `room = rooms.livekit_room_name` e `identity = auth.uid()`.
3. O cliente conecta ao **LiveKit SFU** usando o token recebido.
4. Ao entrar/sair da sala no LiveKit (ou via webhook `participant_joined` / `participant_left` + Presence do cliente), o estado de ocupação da sala é publicado no canal Realtime `server:{serverId}`.

### CORS e Origens Tauri

Para o app desktop Tauri (v2) acessar Supabase Auth, REST, Storage (`avatars`) e Realtime sem bloqueio de CORS:

- `tauri://localhost` (macOS / Linux WebView)
- `https://tauri.localhost` (Windows WebView2 no Tauri v2)
- `http://localhost:*` (Vite dev server local, ex.: `http://localhost:5173`)

---

## 2. Plano de Substituição do `voice_state` pelo Supabase Realtime

Atualmente (`docs/protocol.md`), o `voice_state` é mantido em memória no processo Go (`server/internal/presence/hub.go`) e alimentado pelo `Hub` de sinalização (`server/internal/hub/hub.go` via `VoiceStateObserver` em `server/internal/handler/voice.go`), sendo consumido no cliente por `client/src/services/presence.ts`, `client/src/lib/voiceOccupancy.ts`, `client/src/hooks/useVeltMembers.ts` e `client/src/hooks/useVoiceStateNotices.ts`.

### Canal Realtime por Servidor: `server:{id}`

Cada servidor possui um tópico Realtime dedicado: `server:{serverId}` (autorizado via Supabase Realtime Authorization / RLS em `server_members`, garantindo que apenas membros ativos assinem o tópico).

1. **Presence (`channel.track(...)` / `presence` sync, join, leave)**
   - Cada cliente conectado ao app (ou ativo em uma sala de voz) faz `track` no canal `server:{serverId}` com payload mínimo:
     ```json
     {
       "userId": "uuid",
       "username": "string",
       "status": "online",
       "voiceChannelId": "uuid | null",
       "muted": false,
       "deafened": false
     }
     ```
   - **Substitui o snapshot inicial:** O evento `sync` do Supabase Realtime Presence entrega o mapa completo de participantes online e a ocupação atual de cada canal de voz (`voiceChannelId !== null`), eliminando a necessidade de `sendVoiceSnapshotLocked` e de mensagens `voice_state` com `"snapshot": true`.
   - **Substitui `member_update` e desconexões abruptas:** Se o cliente fechar o app/aba sem desconectar graciosamente, o heartbeat do Supabase Realtime remove a entrada de Presence automaticamente (`leave`), disparando a atualização da UI para todos os membros.

2. **Broadcast (`event: 'voice_state_delta'` / `'call_started'`)**
   - Para notificações imediatas de início de chamada (`CallToast` via `client/src/services/callNotices.ts` e `useVoiceStateNotices.ts`), o cliente (ou o backend Go ao receber webhook do LiveKit) pode emitir um evento `broadcast` no canal `server:{serverId}` ou derivar a transição `0 -> 1` participante diretamente do diff `presence` `join` (ignorando o `sync` inicial, exatamente como hoje o cliente ignora `snapshot: true`).
   - O adaptador em `client/src/services/presence.ts` será mantido compatível com `VoiceOccupancyMap` (`Map<channelId, VoiceParticipant[]>`) durante a transição, alternando a fonte entre WebSocket legado (`/ws/presence`) e Supabase Realtime (`server:{id}`) por feature flag (`isSupabaseEnabled()`).

### Fases do Cutover do `voice_state`

1. **Fase A (Dual-read / Shadow):** Cliente assina `server:{id}` quando `isSupabaseEnabled()` está ativo, mantendo fallback para `/ws/presence` quando desligado.
2. **Fase B (LiveKit Webhook + Realtime Authoritative):** Backend Go recebe `participant_joined` / `participant_left` do LiveKit e sincroniza/valida estado, enquanto Presence `server:{id}` dirige `HomeOverview`, `ServerHubView`, `RoomCard` e `TextChannelView`.
3. **Fase C (Desligamento do `/ws/presence`):** Remoção do `presence.Hub` em memória do Go.

---

## 3. Arquivos da Malha P2P Mesh a Depreciar Após o Cutover para LiveKit

Os arquivos abaixo pertencem à arquitetura legada de sinalização WebSocket + P2P Mesh + TURN próprio e devem ser **depreciados e removidos** somente após a validação completa do cutover para o LiveKit SFU (não remover antes da conclusão dos testes E2E do LiveKit):

### Client (`client/`)

- `client/src/services/peerMesh.ts` — gerenciamento da malha $N \times N$ de `RTCPeerConnection` e polite peer.
- `client/src/services/signalingUrl.ts` — construção/redação da URL do `/ws` legado de sinalização.
- `client/src/services/sdpBitrate.ts` — munging manual de SDP para bitrate P2P.
- `client/src/services/bandwidthBudget.ts` — divisão manual de banda por número de peers na malha.
- `client/src/services/webrtcConfig.ts` — configuração ICE/STUN/TURN e URL de sinalização legada (substituída por configuração LiveKit).
- `client/src/services/reconnectPolicy.ts` — política de reconexão do WebSocket `/ws` de sinalização.
- `client/src/services/roomSwitch.ts` — troca de sala sobre o WebSocket `/ws` legado.
- `client/src/hooks/useSignaling.ts` — hook de conexão e handshake ao `/ws` de sinalização.
- `client/src/hooks/useWebRTC.ts` — hook orquestrador de ofertas/respostas/ICE da malha P2P.
- `client/src/hooks/useWebRTCStats.ts` — coleta de stats por `RTCPeerConnection` P2P (substituída por stats de Room/Track do LiveKit SDK).
- `client/src/types/protocol.ts` — tipos de mensagens `offer` / `answer` / `ice-candidate` / `user-joined` do `/ws` legado (após migrar `RoomChat` para Realtime/LiveKit DataChannel).

### Server (`server/`)

- `server/internal/hub/` (todos os arquivos: `hub.go`, `hub_test.go`, `observer_test.go`, `password_test.go`, `replace_test.go`, `scope_test.go`, `session_test.go`, `switch_test.go`) — hub em memória de salas de sinalização P2P.
- `server/internal/turn/` (`turn.go`, `turn_test.go`) — emissão de credenciais TURN temporárias para P2P.
- `server/internal/handler/websocket.go` e `server/internal/handler/websocket_test.go` — endpoint `/ws` de sinalização WebRTC.
- `server/internal/handler/ice.go` — endpoint de ICE servers para P2P.
- `server/internal/handler/voice.go` e `server/internal/handler/voice_test.go` — ponte `VoiceStateObserver` entre `hub` de sinalização e `presence`.
- `server/internal/handler/entry_test.go`, `limits_test.go`, `password_test.go`, `rate_test.go`, `session_test.go`, `switch_test.go` — suítes acopladas ao `/ws` do `hub` legado.
- `server/internal/presence/` (`hub.go`, `store.go` e `*_test.go`) e `server/internal/handler/presence.go`, `presence_test.go` — substituídos pelo Supabase Realtime (`server:{id}`) após a Fase C.
- `server/internal/roompass/` (`roompass.go`, `roompass_test.go`) e `server/internal/limit/` (`limit.go`, `limit_test.go`, `retry_test.go`) — avaliados para remoção ou simplificação quando senhas/limites de sala forem validados exclusivamente no endpoint de emissão de token LiveKit contra a tabela `public.rooms`.
