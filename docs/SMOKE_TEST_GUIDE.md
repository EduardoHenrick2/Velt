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

1. Janela A: no lobby, permita o microfone, clique no botão da câmera (sob o preview) e permita a câmera. Sala `sala-teste`, Apelido `A`, "Entrar na sala". Na primeira vez a câmera começa desligada; depois o lobby lembra a escolha.
2. Janela B: mesmo procedimento, Apelido `B`.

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
- [ ] B entra de novo na mesma sala, imediatamente, e o vídeo volta nas duas janelas. Cada conexão usa um `userId` novo (`useSignaling`), então reentrar logo em seguida não pode dar `rejected (code 4002)`. Se der, é regressão: anote.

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

### Cenário 6b: Senha da sala

Use uma sala nova (ex.: `sala-senha`), para que a primeira entrada a crie.

1. A entra em `sala-senha` com a senha `teste123`.
2. [ ] B entra com a senha `errada`: volta para a tela de entrada com "Senha incorreta. Se a sala não tem senha, deixe o campo em branco.", sala e apelido preservados, campo de senha vazio, câmera desligada. No log do servidor: `wrong room password room="sala-senha" ...`, **sem** a senha.
3. [ ] B entra sem senha: mesma mensagem.
4. [ ] B entra com `teste123`: entra, vídeo nas duas janelas.
5. [ ] Com A e B na sala, pare e suba o servidor de novo (como no Cenário 5): os dois voltam, e a sala continua exigindo `teste123` (quem volta primeiro recria a sala com a senha que tinha).
6. [ ] A e B saem. C entra em `sala-senha` **sem** senha: entra (a sala sumiu com a senha). D tenta entrar com `teste123`: recusado (4004), porque agora a sala é aberta.
7. [ ] Numa sala aberta, entrar com uma senha qualquer: recusado com a mesma mensagem.
8. [ ] Força bruta: erre a senha 5 vezes seguidas na mesma sala protegida. Na 6ª tentativa (mesmo com a senha certa) a sala fica em `reconnecting`; o servidor fecha com 1013 e registra `password attempts blocked`. Em até ~30 s o cliente reconecta sozinho e entra, se a senha for a certa.
9. [ ] No DevTools (só `npm run dev`), o log `Signaling: connecting ...` mostra `password=***`, nunca a senha.

Pelo terminal (com `ALLOWED_ORIGINS` preenchido, acrescente `-o <origem permitida>`):

```bash
wscat -c "ws://localhost:8080/ws?room=sala-senha&userId=a&nickname=A&password=teste123"   # cria
wscat -c "ws://localhost:8080/ws?room=sala-senha&userId=b&nickname=B&password=errada"     # fecha com 4004
wscat -c "ws://localhost:8080/ws?room=sala-senha&userId=c&nickname=C"                     # fecha com 4004
```

### Cenário 6c: Push-to-Talk (duas pessoas)

O comportamento local já tem teste automático (`client/tests/e2e/ptt.e2e.mjs`). Aqui se confere o que só uma chamada real mostra: o que o outro lado ouve.

1. A e B na mesma sala, falando. A clica em **PTT** na barra.
2. [ ] B deixa de ouvir A. O quadro de A aparece mutado para A mesmo.
3. [ ] A segura **V**: o botão fica ciano com "NO AR" e B ouve A. Ao soltar, B deixa de ouvir na hora (sem "rabo" de áudio perceptível).
4. [ ] A segura o botão **Falar** com o mouse, arrasta para fora e solta lá: B deixa de ouvir.
5. [ ] A segura V e troca de janela (Alt+Tab): B deixa de ouvir, mesmo com V ainda presa.
6. [ ] A muta (M) e segura V: B não ouve; o botão mostra "Mutado". A desmuta sem segurar V: B continua sem ouvir.
7. [ ] A troca de microfone em Dispositivos com o PTT solto: B continua sem ouvir até A segurar V.
8. [ ] Pare e suba o servidor (Cenário 5) com A no modo PTT: depois da reconexão, B só ouve A segurando V.
9. [ ] A recarrega a página: o modo PTT e a tecla continuam.

Limitação: no app desktop o atalho só funciona com a janela do Velt em foco. Com um jogo em primeiro plano, o PTT por tecla não funciona (ainda não há atalho global).

### Cenário 6e: Chat (duas máquinas, servidor Go real)

O chat já tem teste automático (`client/tests/e2e/chat.e2e.mjs`: 3 usuários no Chrome headless, com um servidor de TESTE que copia as regras do Go). Aqui se confere com o servidor Go e duas máquinas de verdade, de preferência uma delas um celular.

1. A (computador) e B (celular, navegador) na mesma sala. Os dois abrem **Chat** no cabeçalho.
   - [ ] A vê "Você entrou na sala…" e, quando B entra, "B entrou na sala.". B vê "Também aqui: A.".
2. A envia "oi 👋 ação <b>x</b>".
   - [ ] B recebe na hora, com o apelido de A e o horário, e o `<b>x</b>` aparece como texto. Em A, a mensagem aparece como "Você" com ✓.
3. B fecha o chat. A envia duas mensagens.
   - [ ] O botão Chat de B mostra **2**. Ao abrir, o contador some.
4. B rola para o início da conversa e A envia mais uma.
   - [ ] A posição de B não muda e aparece "1 nova mensagem". Tocar no aviso desce até o fim.
5. B digita no celular.
   - [ ] O teclado não cobre o campo e Enter (ou "enviar" no teclado) envia.
6. A cola um texto com mais de 500 caracteres.
   - [ ] O contador fica vermelho, o envio fica bloqueado e nada chega em B.
7. A aperta Enter várias vezes rápido (mais de 5 mensagens em 1 s).
   - [ ] A partir da 6ª aparece "Você está enviando rápido demais"; B recebe só as que A viu como enviadas (✓).
8. Desligue o Wi-Fi de A por ~5 s, envie uma mensagem e religue.
   - [ ] Em A, a mensagem fica em "Enviando…" com "Conexão perdida…" e chega em B depois de "Conexão restabelecida.". B vê "A saiu da sala." e "A entrou na sala.".
9. Desligue o Wi-Fi de A por mais de 35 s e envie uma mensagem.
   - [ ] Ela vira "Não enviada". Religue, clique em **Tentar de novo** e confira que chega em B uma vez só.
10. Uma terceira pessoa C entra depois disso.
   - [ ] C não vê as mensagens anteriores (o servidor não guarda histórico: comportamento esperado).
11. [ ] No console do navegador e no log do servidor, nenhuma linha com o texto das mensagens.

### Cenário 6f: Teste de áudio antes de entrar (hardware real)

O fluxo no navegador já é testado automaticamente (`client/tests/e2e/audioTest.e2e.mjs`, com os dispositivos falsos do Chrome). Aqui se confere com microfones e fones de verdade, que o teste automático não alcança.

1. No lobby, clique em **Testar microfone e som**.
   - [ ] O navegador pede o microfone (só o microfone, não a câmera) e o medidor começa a se mexer.
2. Fale em voz normal.
   - [ ] "Captando voz" acende enquanto você fala e apaga logo depois. O diagnóstico vira "Microfone funcionando".
3. Fale bem baixo e longe do microfone por ~6 s.
   - [ ] Aparece "Volume de entrada baixo" com a orientação.
4. Grite ou bata perto do microfone (ou aumente o ganho de entrada no Windows ao máximo).
   - [ ] Aparece "Possível saturação".
5. Ative o mudo físico do fone/microfone (ou o mudo de entrada do Windows) e fique quieto por ~4 s.
   - [ ] Aparece "Nenhum sinal de áudio".
6. Com dois microfones, troque na lista.
   - [ ] O medidor volta a responder ao microfone novo. A luz de "em uso" do anterior apaga.
7. Desconecte o microfone USB com o teste aberto.
   - [ ] Aparece "Microfone desconectado". Reconecte, escolha na lista ou clique em **Tentar de novo**: volta a medir.
8. Escolha um fone em **Tocar em** e clique em **Tocar som de teste**.
   - [ ] O som curto toca no fone escolhido, não no alto-falante. Aparece "Você ouviu?". "Não ouvi" mostra a orientação.
9. Clique em **Concluir**.
   - [ ] O indicador de microfone em uso do Windows/navegador some em até 1 s.
10. Entre na sala.
    - [ ] Os outros ouvem você pelo microfone escolhido no teste, e você ouve a chamada pela saída escolhida. *(O microfone depende da correção P11-1 da auditoria.)*
11. Num navegador com o microfone bloqueado (cadeado > Microfone > Bloquear), abra o teste.
    - [ ] Aparece "Acesso ao microfone negado" com a orientação. Ao liberar e clicar em **Tentar de novo**, funciona.
12. No Safari (macOS/iOS):
    - [ ] Não há seletor de saída e aparece o aviso de que o som toca no dispositivo padrão.

### Cenário 6g: Lobby e entrada sem webcam (duas máquinas, servidor Go real)

Pré-requisito: A e B em máquinas diferentes. Se possível, B **sem webcam** (ou com a câmera desativada no Gerenciador de Dispositivos).

1. [ ] A abre o app pela primeira vez: o lobby pede só o microfone. Nenhum prompt de câmera e a luz da câmera apagada. Preview "Câmera desligada", badge do microfone "Ligado".
2. [ ] A liga a câmera no lobby: preview espelhado. Desliga: a luz da câmera apaga (o dispositivo é liberado de verdade).
3. [ ] A troca de câmera e de microfone nos seletores do lobby: o preview troca na hora. Com fone, escolha a saída e use "Testar microfone e som".
4. [ ] A entra só com áudio (câmera desligada). B entra sem webcam e com o microfone desligado no lobby.
5. [ ] B vê o avatar de A com "Câmera desligada", não um quadro preto. A vê B como avatar e **não** fica em "Conectando...".
6. [ ] A liga a câmera na sala (botão ou tecla C): B passa a ver o vídeo de A em ~1 s **e continua ouvindo A** (o áudio não cai).
7. [ ] B liga o microfone na sala (botão ou M): só agora o navegador de B pede o microfone. A passa a ouvir B.
8. [ ] B, sem webcam, clica em "Ligar câmera": aviso no topo "Nenhuma câmera encontrada..." e a chamada segue normal.
9. [ ] A desconecta o cabo da webcam USB durante a chamada: aviso "Câmera desconectada", o botão volta a "Ligar câmera". Reconecte e clique: o vídeo volta para B.
10. [ ] Sala com senha (Cenário 6b): com a senha errada, volta ao lobby com "Senha incorreta", a sala preenchida, a senha limpa e a câmera/microfone como estavam.
11. [ ] Modo PTT em B com o microfone desligado no lobby: segurar V não transmite. Clique no microfone: a track nasce fechada; segurar V transmite.
12. [ ] Clique em "Sair": a luz da câmera apaga e o indicador de microfone do navegador some (o lobby não religa nada sozinho). Ligar de novo usa os mesmos dispositivos escolhidos.
13. [ ] Recarregue a página: o lobby volta com o mesmo apelido, sala, microfone/câmera ligados ou não e os mesmos dispositivos. A senha **não** volta.
14. [ ] Celular (Chrome Android, pelo HTTPS do Caddy): o lobby cabe na tela sem rolagem lateral, o preview vem primeiro e os botões são fáceis de tocar.

### Cenário 7: Erros de câmera

Os erros aparecem no lobby, por dispositivo (badge ao lado do seletor e aviso com "Tentar de novo"), e na sala como aviso flutuante no topo. Em nenhum caso a entrada é bloqueada: dá para entrar sem o dispositivo.

- [ ] Bloqueie a câmera no ícone de cadeado e ligue a câmera no lobby: badge "Sem permissão" e "Permissão de câmera negada. Libere o acesso...". O microfone continua funcionando.
- [ ] Abra o app em `http://<IP-da-LAN>:5173`: "Dispositivos indisponíveis neste contexto. Abra o Velt via HTTPS ou localhost.".
- [ ] Com a câmera aberta no app Câmera do Windows, em navegador diferente do que já a usa: badge "Em uso" e "Não foi possível abrir a câmera: pode estar em uso por outro aplicativo.".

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

Não deveria mais acontecer: desde a branch `feat/session-hosting-security`, cada conexão (inclusive a segunda montagem do `StrictMode` e cada reconexão) usa um `userId` novo, então o servidor não vê duplicata.

- Se aparecer, é regressão. Confira no log do servidor (`join room=... user=...`) se dois `join` chegaram com o mesmo `user`.

### `Signaling: rejected (code 4001)`

Sala com 6 usuários. Use outro Room ID ou espere alguém sair.

### `Signaling: rejected (code 4003)`

Parâmetros inválidos (Room, ID ou Nickname vazios ou com mais de 64 caracteres, senha com mais de 64 bytes) ou mensagem fora do contrato. Veja o log do Terminal 1 (`protocol error ...`).

### Volta para a tela de entrada com "Senha incorreta" (código 4004)

A senha não confere com a da sala, faltou a senha numa sala protegida, ou foi informada senha numa sala aberta. O servidor não diz qual dos três, de propósito. A senha é comparada exatamente (maiúsculas e espaços contam). Se ninguém mais estiver na sala, a senha antiga já não vale: a sala é recriada por quem entrar primeiro.

### Sala protegida fica em `reconnecting` depois de várias senhas erradas

Limite contra força bruta: 5 senhas erradas por IP, depois 1 a cada 30 s. Entradas com senha recebem 1013 até liberar, e o cliente tenta de novo sozinho. Entradas sem senha não são afetadas.

### `Signaling: reconnecting` em loop

O servidor não está de pé ou a URL está errada. Teste `Invoke-RestMethod http://localhost:8080/health`. Se o servidor roda em outra porta, defina `VITE_SIGNALING_URL=ws://localhost:<porta>` em `client/.env.local` e reinicie o `npm run dev`.

### Peer preso em `connecting`, depois `failed` (erro de ICE)

1. Nos logs, apareceram `-> candidate` e `<- candidate` nos dois lados? Se só um lado envia, o outro está com a mensagem sendo descartada. Verifique `user=` e `target` no Terminal 1.
2. Na mesma máquina ou LAN, `connecting` eterno costuma ser VPN, firewall ou antivírus bloqueando UDP. Desligue a VPN e teste de novo.
3. Em `chrome://webrtc-internals`, veja `candidate-pair`: sem par com `state: succeeded`, nenhum caminho funcionou.
4. Entre redes diferentes ou NAT simétrico, STUN não basta. O TURN é configurado **no servidor** (`TURN_URLS` e `TURN_SECRET` em `server/.env.example`); o cliente busca uma credencial temporária em `GET /ice-servers`. Confira no console `[Velt] ICE: ... com TURN`. Detalhes em `docs/DEPLOY.md`.
5. A recuperação é automática (`services/mediaRecovery.ts`): `disconnected` por mais de 3 s ou `failed` reinicia o ICE até 5 vezes, com espera crescente (0, 2, 4, 8 e 15 s; 10 s por tentativa). O log mostra `media with <id> is recovering (attempt n/5)` e `restarting ICE`. Esgotadas as tentativas, o quadro mostra "Falha na conexão de mídia" com **Tentar de novo**.

### Cenário 6d: Queda de rede durante a chamada (duas máquinas)

O comportamento com WebRTC real já é testado automaticamente (`client/tests/e2e/mediaRecovery.e2e.mjs`, entre duas abas do mesmo computador, com a rede cortada por um proxy UDP). Aqui se confere entre máquinas e redes de verdade.

1. A e B em chamada, em computadores diferentes. Desligue o Wi-Fi de B por ~2 s e religue.
   - [ ] A mídia volta sozinha; no máximo aparece "Conexão instável" por um instante.
2. Desligue o Wi-Fi de B por ~15 s e religue.
   - [ ] Em A, o quadro de B mostra "Conexão instável" e depois "Reconectando mídia... tentativa n de 5". Ao religar, volta em segundos **sem sair da sala** (o contador de participantes não muda; o log não mostra `user-left`).
   - [ ] Volume escolhido para B, PTT e mute continuam como estavam.
3. Desligue o Wi-Fi de B por ~2 min.
   - [ ] Os dois lados chegam a "Falha na conexão de mídia" em até ~2 min e param de tentar. Religue e clique em **Tentar de novo**: volta.
4. Troque B de rede (Wi-Fi para 4G) no meio da chamada.
   - [ ] Reconecta com ICE restart (mesmo comportamento do passo 2). Entre redes diferentes isso depende do TURN.
5. Pare o servidor de sinalização por ~5 s com a chamada ativa (Cenário 5).
   - [ ] A mídia continua enquanto o WebSocket está fora; quando ele volta, a malha é refeita (sessão nova, limitação N2) e a mídia volta.

### Cenário 6e: Compartilhamento de tela (três máquinas, ou duas e um celular)

Coberto automaticamente entre abas de um mesmo Chrome (`client/tests/e2e/screenShare.e2e.mjs`). Aqui se confere entre máquinas reais, no app desktop e com áudio do sistema. Detalhes em `docs/SCREEN_SHARE.md`.

1. A, B e C na sala. A clica no botão de tela (monitor com seta) e escolhe **uma aba** com vídeo/música, marcando o áudio da aba.
   - [ ] B e C veem a aba em destaque, com o selo "AO VIVO · Tela de A" e o áudio. As câmeras dos três continuam na faixa ao lado.
   - [ ] O quadro da câmera de A mostra o ícone de compartilhamento ao lado do nome.
   - [ ] Com A mutado (M), B e C ainda ouvem o áudio da aba, e o quadro de A não acende "falando".
2. A clica em **Trocar fonte** (setas) e escolhe uma **janela** (ex.: um jogo).
   - [ ] B e C passam a ver a janela sem piscar o layout. Não há reconexão no log (`replaceTrack`).
3. A clica em Trocar fonte e **cancela** o seletor.
   - [ ] A janela continua sendo compartilhada, sem mensagem de erro.
4. A compartilha a **tela inteira** com o áudio do sistema (Windows).
   - [ ] B ouve o áudio do sistema de A. Se B ouvir a própria voz de volta (eco), registre o navegador/versão e use fone em A.
5. A clica em "Parar compartilhamento" **na barra do navegador** (não no Velt).
   - [ ] O compartilhamento para para todos; A vê o aviso "encerrado pelo navegador ou pelo sistema".
6. B também compartilha enquanto A compartilha.
   - [ ] C vê uma tela em destaque e a outra em miniatura; "Destacar" troca qual fica grande.
7. Abra a sala em um **celular** (assistindo).
   - [ ] A tela fica no topo e as câmeras numa faixa abaixo, com rolagem lateral. O botão de compartilhar não aparece.
8. A sai da sala compartilhando.
   - [ ] A tela de A some para todos e o indicador de captura do sistema/navegador em A apaga.
9. **App desktop (Tauri/WebView2):** repita os passos 1, 4 e 5.
   - [ ] O seletor do WebView2 abre e a tela chega aos outros. **Ainda não testado em nenhum ambiente.**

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

### O botão fica em "Entrando..." e não entra

O lobby espera o dispositivo que está abrindo (prompt de permissão aberto). Veja se o prompt está escondido na barra de endereço. Respondido o prompt (aceito ou negado), a entrada continua sozinha. Se o navegador nunca pede, confira Windows > Privacidade > Câmera/Microfone.

## 5. Registro do resultado

| Cenário | OK/FALHOU | Observação |
|---|---|---|
| 1 Conexão básica | | |
| 2 Troca de mídia | | |
| 3 Saída graceful | | |
| 4 Saída abrupta | | |
| 5 Reconexão (opcional) | | |
| 6 Sala cheia (opcional) | | |
| 6g Lobby e entrada sem webcam | | |
| 7 Erros de câmera | | |

Ao reportar uma falha, inclua: o cenário, os logs da área "Logs" das duas janelas, o trecho do Terminal 1, e se foi em `npm run dev` ou `npm run preview`.

## 6. Colisão de offer (esperada com o sync inicial)

A partir do sync inicial, os dois lados de um par recebem user-joined um do outro e podem enviar offer ao mesmo tempo. Nos logs do console, procure offer collision with ... ignoring (impolite) em um dos lados: é o comportamento previsto (perfect negotiation). O que não pode acontecer: o par ficar em connecting/ailed depois da colisão. Se acontecer, anexe os logs das duas janelas.
