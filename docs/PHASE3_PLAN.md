# Velt - Plano de Transição para a Fase 3 (Component Library)

Pré-condição: `docs/SMOKE_TEST_GUIDE.md` com os cenários 1 a 4 aprovados.

## 1. O que sai do `App.tsx`

| Hoje em `App.tsx` | Vira | Dono (AGENTS.md) |
|---|---|---|
| `StreamVideo` | `components/VideoTile.tsx` (elemento de vídeo + moldura) | UI/UX |
| `RemoteTile` + bloco do tile local | `VideoTile` com props: `stream`, `nickname`, `isLocal`, `muted`, `mirrored`, `connectionState`, `stats?`, `speaking?` | UI/UX |
| Mapeamento `remoteStreams` + flex-wrap | `components/VideoGrid.tsx` (layout para 1 a 6 participantes) | UI/UX |
| Botões Mute/Câmera/Sair | `components/ControlsBar.tsx` (props: `micOn`, `camOn`, `onToggleMic`, `onToggleCam`, `onLeave`) | UI/UX |
| Cabeçalho (sala, status do signaling) | `components/RoomHeader.tsx` | UI/UX |
| Formulário de entrada + erro | `components/JoinForm.tsx` | UI/UX |
| Área de logs | `components/EventLog.tsx`, só em `import.meta.env.DEV` | UI/UX |
| Estados `remoteStreams`, `peerNames`, `peerStates`, `micOn`, `camOn`, `logs` | `store/useVeltStore.ts` (Zustand) | UI/UX |
| `describeMediaError`, `MEDIA_CONSTRAINTS`, `getUserMedia` | `services/mediaDevices.ts` (função `acquireLocalMedia`) | WebRTC |
| Orquestração dos hooks | `components/RoomLayout.tsx` (único lugar que chama `useSignaling`/`useWebRTC` e grava no store) | UI/UX |

`App.tsx` fica só com: escolher entre `JoinForm` e `RoomLayout`, e guardar a identidade.

Modelo de dados do store:

```ts
interface Participant {
  id: string;
  nickname: string | null;
  stream: MediaStream | null;
  connectionState: RTCPeerConnectionState | 'new';
  isLocal: boolean;
}
```

Regras:

- `MediaStream` e `RTCPeerConnection` ficam fora do estado serializável. Streams podem ficar no store, `RTCPeerConnection` não (use `getPeerConnection` no tile).
- Cada tile remoto chama `useWebRTCStats` sozinho. Não suba stats para o store (1 atualização por segundo por peer re-renderizaria a grade inteira).
- Componentes visuais não importam `useSignaling` nem `useWebRTC`. Recebem tudo por props ou seletores do store.

## 2. Bloqueadores (resolver antes de começar a UI)

1. ~~**Nicknames de quem já estava na sala.**~~ RESOLVIDO: o servidor envia sync inicial de `user-joined` ao novo cliente (`protocol.md`, "Connection Handshake & State Sync"). Falta validar no navegador. Texto original do problema: O novo usuário nunca recebe `user-joined` dos antigos (`protocol.md`, Connection Handshake), e `useWebRTC` só chama `onPeerJoin` em `user-joined`. O tile do peer antigo ficaria sem nome. Decidir e registrar em `protocol.md` **antes** de codar (regra "nunca modificar o contrato sem atualizar o protocol.md"). Opções:
   - a. o servidor envia ao entrante um `user-joined` por usuário já presente (mudança de servidor e contrato);
   - b. o `payload` da `offer` carrega `nickname` (mudança de contrato e do hook);
   - c. mensagem nova `room-state` com a lista de participantes.
   A opção (a) é a menor para os clientes. A decisão é sua.
2. **Corrida 4002 sob `StrictMode`.** Em dev, o `Room` monta duas vezes e o mesmo `userId` abre dois WebSockets em sequência. Se o servidor registrar o segundo antes de remover o primeiro, o cliente trata 4002 como fatal. Confirmado ou não pelo Cenário 3 e pelo Troubleshooting do guia. Correções possíveis (escolher uma): adiar o `connect()` com `setTimeout(0)` no efeito do `useSignaling` e cancelá-lo no cleanup; ou tentar de novo 1 a 2 vezes quando o código for 4002. Alterar o hook é responsabilidade do Agente 2.
3. **Resultado do smoke test.** Sem os cenários 1 a 4 aprovados, não refatore: qualquer bug de mídia ficaria misturado com mudanças de UI.

## 3. Pré-requisitos (checklist)

- [ ] Cenários 1 a 4 do smoke test aprovados e registrados.
- [ ] Decisão sobre nicknames (bloqueador 1) aplicada em `protocol.md`, servidor e hook, com testes.
- [ ] Corrida 4002 resolvida ou descartada com evidência.
- [ ] `git tag smoke-ok` (ou commit) do `App.tsx` atual, para voltar se a refatoração quebrar a mídia.
- [ ] Callbacks do `useWebRTC` aceitos como contrato estável: `onRemoteStream`, `onPeerJoin`, `onPeerLeave`, `onPeerConnectionStateChange`. Qualquer mudança neles quebra o store.
- [ ] Tokens do Tailwind `velt-*` conferidos contra `design-system.md` (o `QualityIndicator` já os usa: `velt-success`, `velt-accent`, `velt-warning`, `velt-error`, `velt-bg-secondary`).
- [ ] `useWebRTCStats` com `peerConnection` possivelmente nulo é aceito como entrada (já é). Decidir se o tile local mostra stats (hoje não mostra).
- [ ] Decisão sobre o comportamento sem câmera: hoje o app exige câmera e mic. O `useWebRTC` aceita `localStream: null`. Se quiser entrar só com áudio ou só como ouvinte, é requisito novo, não parte da Fase 3.
- [ ] Decidir nomes: a regra de arquitetura pede hooks com prefixo `useVelt...`. Os hooks atuais (`useSignaling`, `useWebRTC`, `useWebRTCStats`) não seguem. Renomear só se for desejado, em commit separado.

## 4. Ordem sugerida de implementação

1. `store/useVeltStore.ts` + `services/mediaDevices.ts`, ligando o `App.tsx` atual ao store sem mudar a tela. Rodar o smoke test de novo.
2. `VideoTile` e `VideoGrid`, substituindo o markup antigo.
3. `ControlsBar`, `RoomHeader`, `JoinForm`.
4. `EventLog` atrás de flag de dev.
5. Estilo Cyber Ciano, estados "Falando", "Mutado", "Conectando", "Desconectado" (`design-system.md`), `prefers-reduced-motion`.
6. Repetir os cenários 1 a 4 do smoke test ao fim de cada etapa.

Cada etapa é um commit separado. Se o smoke test quebrar, a última etapa é a causa.
