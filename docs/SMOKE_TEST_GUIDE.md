# Velt - Guia de Smoke Test (Fase 2.5)

Objetivo: confirmar a cadeia Go Server ↔ WebSocket ↔ negociação P2P ↔ mídia entre duas abas, e achar rápido onde ela quebra.

Tempo estimado: 15 minutos.

## 0. Pré-requisitos

- Go 1.22+, Node 20+, Chrome ou Edge (use o mesmo navegador nas duas janelas no primeiro teste).
- Uma webcam e um microfone.
- **Fones de ouvido.** Duas abas na mesma máquina com alto-falante geram microfonia (eco em loop).
- Abrir sempre por `http://localhost:5173`. `getUserMedia` só funciona em `localhost` ou HTTPS. Um IP de LAN em HTTP falha com "getUserMedia indisponível".

## 1. Subir o ambiente

Terminal 1 (backend):

```powershell
cd server
go run ./cmd/server
# esperado: velt-server <versão> listening on :8080
```

Terminal 2 (frontend):

```powershell
cd client
npm run dev
# esperado: Local: http://localhost:5173/
```

Terminal 3 (verificação do servidor):

```powershell
Invoke-RestMethod http://localhost:8080/health
# esperado: status=ok rooms=0 clients=0
```

Mantenha o Terminal 1 visível durante os testes. Ele imprime `join room=... user=...` e `leave room=... user=... dropped=N`.

## 2. Preparar as janelas

1. Janela A: Chrome normal em `http://localhost:5173`.
2. Janela B: janela anônima do Chrome (ou outro perfil) na mesma URL. Cada uma pede permissão de câmera/mic separadamente.
3. Abra o DevTools (F12) nas duas e, no Console, filtre por `[Velt]`.
4. Opcional: `chrome://webrtc-internals` em uma terceira aba, aberta **antes** de entrar na sala.

## 3. Cenários

Marque cada item. Ao primeiro `FALHOU`, vá para a seção 4.

### Cenário 1: Conexão básica

1. Janela A: Room `sala-teste`, Nickname `A`, clique em "Entrar na Sala", permita câmera/mic.
2. Janela B: Room `sala-teste`, Nickname `B`, entrar.

Esperado na tela:

- [ ] A mostra o próprio vídeo espelhado e, depois de alguns segundos, o vídeo de B. B vê o vídeo de A.
- [ ] Cabeçalho mostra `Signaling: connected` nas duas.
- [ ] Cada tile remoto mostra `connected` e o `QualityIndicator` sai de "Ruim" depois de 2 a 3 s.
- [ ] Linha de stats do tile mostra Mbps > 0 e fps > 0.
- [ ] Áudio: fale em A e ouça em B, depois o inverso.

Sequência esperada nos logs (B entra depois de A):

| Janela | Logs |
|---|---|
| A | `WebSocket open` → `<- user-joined` → `Peer joined: B` → `-> offer to B` → `-> candidate to B` (vários) → `<- answer from B` → `<- candidate from B` → `Peer B state: connecting` → `connected` → `Stream added from B (audio+video)` |
| B | `WebSocket open` → `<- user-joined` → `Peer joined: A` → `<- offer from A` → `-> answer to A` → `-> candidate to A` → `<- candidate from A` → `Peer A state: connected` → `Stream added from A` |

Verificações finas:

- [ ] Exatamente **1 offer e 1 answer por par**. Mais de uma offer indica loop de renegociação.
- [ ] B mostra `Peer joined: A` logo ao entrar (sync inicial do servidor) e o tile de A exibe o nickname `A`, não `peer (xxxxxxxx)`.
- [ ] Console sem `Uncaught` e sem `[Velt] WebRTC: negotiation ... failed`.
- [ ] `Invoke-RestMethod http://localhost:8080/health` mostra `clients=2`.
- [ ] Console mostra `quality enforced for <id>`. Se mostrar `NOT enforced`, é aviso, não bloqueia o teste.

Sobre o `QualityIndicator`: a classificação vem só do bitrate recebido. Uma webcam típica fica entre 1 e 4 Mbps, então "Média" ou "Boa" é normal. "Excelente" (>6 Mbps) exige conteúdo com muito movimento. O teto de 8 Mbps é um limite, não um alvo.

### Cenário 2: Troca de mídia

Em A, com B visível:

- [ ] "Mute Mic": o botão vira "Unmute Mic"; B deixa de ouvir A. Log `Mic OFF`. Sem nova offer/answer nos logs (só `track.enabled` muda).
- [ ] "Unmute Mic": B volta a ouvir.
- [ ] "Desligar Câmera": B vê **quadro preto**, não vídeo congelado nem tile removido. O estado da conexão continua `connected`.
- [ ] "Ligar Câmera": a imagem volta em B em menos de 1 s.
- [ ] Repita em B e confira em A.

Observação: com a câmera desligada o bitrate cai a quase zero e o indicador pode mostrar "Ruim". É esperado.

### Cenário 3: Saída graceful (botão Sair)

1. Em B, clique em "Sair".

- [ ] B volta ao formulário. A luz da câmera apaga (as tracks foram paradas).
- [ ] A registra `Peer left: xxxxxxxx` e o tile de B desaparece em menos de 2 s.
- [ ] Terminal 1 mostra `leave room=sala-teste user=<B>`.
- [ ] `/health` mostra `clients=1`.
- [ ] B entra de novo na mesma sala e o vídeo volta nas duas janelas. O `userId` é gerado uma vez por carga de página, então B reentra com o mesmo ID. Espere 2 s antes de reentrar. Se reentrar imediatamente e aparecer `rejected (code 4002)`, é a mesma corrida descrita em "Troubleshooting" (servidor ainda não removeu o registro antigo). Anote o caso.

### Cenário 4: Saída abrupta (fechar a aba)

1. Em B, feche a aba/janela sem clicar em "Sair".

- [ ] A registra `Peer left` em até poucos segundos (o navegador fecha o WebSocket; o servidor emite `user-left`).
- [ ] Terminal 1 mostra `leave` do usuário B.
- [ ] A luz da câmera de B apaga.

Variante opcional, queda de rede sem fechamento limpo (finalize o processo do navegador de B com `taskkill /IM chrome.exe /F`, ciente de que fecha todas as janelas do Chrome):

- [ ] A mostra o estado do peer indo para `disconnected` e depois `failed` (de 5 a 30 s).
- [ ] O servidor só detecta a conexão morta pelo ping/pong em até 60 s (`PongWait`). O `Peer left` pode demorar esse tempo.

### Cenário 5 (opcional): Reconexão do servidor

1. Com A e B conectados, pare o servidor (Ctrl+C no Terminal 1).
2. [ ] Cabeçalho muda para `reconnecting`. A mídia P2P já estabelecida continua fluindo.
3. Suba o servidor de novo.
4. [ ] Os dois voltam a `connected`, os tiles são limpos (`Peer left` em lote) e renegociam. Vídeo volta nas duas janelas.

### Cenário 6 (opcional): Sala cheia

1. Abra 7 abas na mesma sala.
2. [ ] A 7ª mostra `Signaling: rejected (code 4001)` e não tenta reconectar.

### Cenário 7: Erros de câmera

- [ ] Bloqueie a permissão no ícone de cadeado e entre: mensagem "Permissão de câmera/microfone negada...".
- [ ] Abra o app em `http://<IP-da-LAN>:5173`: mensagem "getUserMedia indisponível. Use HTTPS ou localhost.".
- [ ] Com a câmera aberta no app Câmera do Windows, em navegador diferente do que já a usa: mensagem "Câmera/microfone em uso por outro aplicativo.".

## 4. Troubleshooting

### Tela preta no vídeo remoto

1. Os logs mostram `Stream added from ...`? Se não, a negociação não terminou. Vá para "Não chega offer/answer".
2. Se o log aparece e o vídeo é preto, o outro lado desligou a câmera, ou o vídeo foi bloqueado. Procure `video.play() rejected` no console.
3. Em `chrome://webrtc-internals`, na conexão, abra `inbound-rtp (video)` e confira `bytesReceived` e `framesDecoded` crescendo. Se `bytesReceived` cresce e `framesDecoded` não, é problema de codec/decoder.
4. O vídeo local preto: a câmera pode estar em uso por outro app, ou Firefox não permite a mesma câmera em duas abas. Teste com Chrome/Edge.

### Vídeo ok, sem áudio

- Confira que o tile remoto não está mudo: o `<video>` remoto tem `muted={false}`. O local é mudo de propósito.
- Confira o mute do mic no outro lado (`Mic ON`).
- Se o log mostra `play() rejected` com `NotAllowedError`, o navegador bloqueou autoplay com som. Clique na página e recarregue o fluxo.
- Windows: Configurações > Som > Entrada, confira o microfone padrão.

### `Signaling: rejected (code 4002)` logo ao entrar (só em `npm run dev`)

Causa provável: `StrictMode` monta o `Room` duas vezes em desenvolvimento. O primeiro WebSocket é fechado e o segundo abre com o mesmo `userId`. Se o servidor registra o segundo antes de remover o primeiro, responde 4002 (usuário duplicado), que o cliente trata como fatal e não retenta.

- Confirme rodando `npm run build; npm run preview` (porta 4173), que não duplica efeitos. Se funcionar ali, é este problema.
- Anote o resultado: a correção é tarefa da próxima etapa (ver `docs/PHASE3_PLAN.md`, seção "Bloqueadores").

### `Signaling: rejected (code 4001)`

Sala com 6 usuários. Use outro Room ID ou espere alguém sair.

### `Signaling: rejected (code 4003)`

Parâmetros inválidos (Room, ID ou Nickname vazios ou com mais de 64 caracteres) ou mensagem fora do contrato. Veja o log do Terminal 1 (`protocol error ...`).

### `Signaling: reconnecting` em loop

O servidor não está de pé ou a URL está errada. Teste `Invoke-RestMethod http://localhost:8080/health`. Se o servidor roda em outra porta, defina `VITE_SIGNALING_URL=ws://localhost:<porta>` em `client/.env.local` e reinicie o `npm run dev`.

### Peer preso em `connecting`, depois `failed` (erro de ICE)

1. Nos logs, apareceram `-> candidate` e `<- candidate` nos dois lados? Se só um lado envia, o outro está com a mensagem sendo descartada. Verifique `user=` e `target` no Terminal 1.
2. Na mesma máquina ou LAN, `connecting` eterno costuma ser VPN, firewall ou antivírus bloqueando UDP. Desligue a VPN e teste de novo.
3. Em `chrome://webrtc-internals`, veja `candidate-pair`: sem par com `state: succeeded`, nenhum caminho funcionou.
4. Entre redes diferentes ou NAT simétrico, STUN não basta. Configure TURN em `client/.env.local`:
   `VITE_TURN_URL`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL` (as três são obrigatórias).
5. O hook tenta um `restartIce()` automático ao ver `failed`. O log mostra `restarting ICE`.

### Não chega offer/answer

- No log do Terminal 1, confira os dois `join`. Se só um aparece, o outro nem conectou.
- Se o cliente que entrou primeiro não registra `<- user-joined`, ele não está na mesma sala (diferença de maiúsculas, espaço no fim: o app aplica `trim`, mas "Sala-Teste" ≠ "sala-teste").
- Console com `refusing to send offer without target`: bug no hook, reporte.

### Câmera ocupada (`NotReadableError`)

Feche Teams, Zoom, OBS ou o app Câmera. Duas janelas do **mesmo** Chrome compartilham a câmera sem problema; outro navegador ou aplicativo, não.

### Eco ou microfonia

Use fones, ou mute o microfone em uma das janelas.

### Vídeo local fica preto depois de editar o código (dev)

O hot reload do Vite re-executa o cleanup do `App`, que para as tracks locais. Saia e entre de novo na sala ou recarregue a página. Não acontece no build de produção.

### Nada acontece ao clicar em "Entrar na Sala"

Veja se aparece o prompt de permissão escondido na barra de endereço. Se o navegador nunca pede, confira Windows > Privacidade > Câmera/Microfone.

## 5. Registro do resultado

| Cenário | OK/FALHOU | Observação |
|---|---|---|
| 1 Conexão básica | | |
| 2 Troca de mídia | | |
| 3 Saída graceful | | |
| 4 Saída abrupta | | |
| 5 Reconexão (opcional) | | |
| 6 Sala cheia (opcional) | | |
| 7 Erros de câmera | | |

Ao reportar uma falha, inclua: o cenário, os logs da área "Logs" das duas janelas, o trecho do Terminal 1, e se foi em `npm run dev` ou `npm run preview`.

## 6. Colisão de offer (esperada com o sync inicial)

A partir do sync inicial, os dois lados de um par recebem user-joined um do outro e podem enviar offer ao mesmo tempo. Nos logs do console, procure offer collision with ... ignoring (impolite) em um dos lados: é o comportamento previsto (perfect negotiation). O que não pode acontecer: o par ficar em connecting/ailed depois da colisão. Se acontecer, anexe os logs das duas janelas.
