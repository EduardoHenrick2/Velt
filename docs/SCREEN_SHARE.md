# Compartilhamento de tela

Compartilha a tela inteira, uma janela ou uma aba do navegador (o que o seletor nativo do sistema oferecer), com o áudio da aba ou do sistema quando a plataforma permite. A câmera e o microfone continuam ao mesmo tempo.

## Contrato

`protocol.md`, "Campo `screen`": `offer` e `answer` levam `screen: { streamId }` opcional. O servidor Go **não mudou**: ele repassa o payload sem ler (`TestParseSignalingPayloadUntouched`). Clientes antigos ignoram o campo. Para um cliente antigo, a tela de quem compartilha substitui a câmera dessa pessoa, que é o comportamento antigo com um segundo stream.

Por que no payload e não numa mensagem nova:

- Um `type` novo faria o servidor atual fechar a conexão com 4003.
- O rótulo viaja junto com o SDP que cria ou remove a track. Quem entra depois ou reconecta recebe o estado na primeira offer/answer, sem sincronização à parte.

## Arquitetura

| Camada | Arquivo | Papel |
|---|---|---|
| Captura | `services/screenShare.ts` | Máquina de estados pura (testada no Node): iniciar, trocar fonte, parar, fim pelo sistema, descarte ao sair. Erros do seletor, suporte e áudio por plataforma. |
| Hook | `hooks/useScreenShare.ts` | Liga a máquina ao `getDisplayMedia`. Vive no `RoomView`: desmontar a sala encerra a captura. |
| Transporte | `hooks/useWebRTC.ts` | Dois "slots" de envio por conexão: `main` (câmera/mic) e `screen`. Recebe a tela pelo `screen.streamId`. |
| Contrato | `types/screenInfo.ts`, `types/protocol.ts` | Valida `screen` (string de 1 a 64 caracteres). Valor inválido conta como ausente. |
| Interface | `VideoGrid.tsx`, `ScreenShareTile.tsx`, `VideoTile.tsx`, `ControlsBar.tsx`, `RoomView.tsx` | Palco com a tela em destaque, faixa de participantes, selo de quem compartilha, botões e avisos. |

### Envio (`useWebRTC`)

- **Contêineres de msid estáveis.**
  - O id do stream no receptor é o id do `MediaStream` passado no `addTrack`/`addTransceiver`.
  - A câmera usa um contêiner fixo por sessão de sala, e a tela um contêiner novo por compartilhamento.
  - Por isso, trocar de dispositivo ou de fonte não muda o stream do outro lado, e o áudio da tela fica no mesmo stream do vídeo da tela.
- **Câmera/mic:** `addTrack`, como antes (reaproveita as m-lines da offer remota).
- **Tela:**
  - Entra com `addTransceiver(..., { direction: 'sendonly' })`, que nunca ocupa a m-line de outro participante.
  - Sai com `transceiver.stop()`, que libera a m-line para reuso. Com `removeTrack` cada compartilhamento somaria m-lines, e o SDP acabaria passando do limite de 64 KB do servidor. O E2E confirma 4 m-lines antes e depois de 3 ciclos.
- **Trocar a fonte** usa `replaceTrack`: sem renegociação e o mesmo stream no receptor. O E2E confirma zero offers na troca.
- **Qualidade:** o mesmo teto de 8 Mbps e 60 fps.
  - `contentHint` é `detail` para aba (texto nítido, `maintain-resolution`) e `motion` para janela ou tela inteira (jogo, `maintain-framerate`).

### Recepção

- `screen.streamId` é aplicado **antes** do `setRemoteDescription`, já que o `ontrack` acontece dentro dele.
- Streams com esse id são a tela. Os demais são a câmera.
- Uma offer ignorada por colisão não muda o estado.

### Correção na negociação (vale para tudo, não só para a tela)

- **O defeito:**
  - Uma offer que chegava enquanto a answer à nossa própria offer ainda estava sendo aplicada era tratada como colisão.
  - O lado não educado a ignorava, e o educado ficava preso em `have-local-offer`.
  - O compartilhamento de tela renegocia mais e expôs o defeito. Depois de uma reconexão, a tela não chegava a alguns participantes.
- **A correção:** `settingRemoteAnswer`, equivalente ao `isSettingRemoteAnswerPending` do "perfect negotiation" do MDN.

### Compatibilidade preservada

- **Indicador de voz:** o nível remoto conta só os receivers de áudio do stream da câmera. Um tom contínuo na tela não acende "falando" (E2E).
- **Mute e PTT:** atuam só na track do microfone. O áudio da tela não passa pelo portão do PTT nem pelo mute, como em outros apps de chamada (E2E confirma o mute).
- **Volume individual:** a tela de alguém toca com o volume e o silenciar escolhidos para essa pessoa (mesma preferência por apelido). Isso vale de 0 a 200% (E2E: silenciar e restaurar).
- **Recuperação ICE:** sem mudança de lógica. A offer de restart leva o campo `screen` como qualquer offer.
- **Qualidade da conexão:** o indicador mede só o vídeo da câmera (`trackIdentifier`), sem misturar com a tela.

## Áudio

O áudio é pedido só onde existe e nunca é prometido em outros lugares. O que vale é a track que a captura devolve: o tile local mostra "com áudio" ou "sem áudio".

| Plataforma | Áudio |
|---|---|
| Chrome/Edge no Windows e ChromeOS; app desktop (WebView2) | Aba (marcar no seletor) e sistema ao compartilhar a tela inteira |
| Chrome/Edge no macOS e Linux | Só aba |
| Firefox, Safari | Nenhum (só vídeo). Ao começar, aviso "Seu navegador não compartilha o som do computador, só a imagem." |
| Celular (Android, iOS) | Compartilhamento indisponível: o botão não aparece. Assistir funciona |

Matriz completa (T37). Nenhuma linha foi verificada em todos os navegadores nesta máquina: a detecção é por `userAgent` (`audioCapability`, testada no Node) e o que vale no fim é a track devolvida pela captura.

| Navegador / SO | Tela inteira | Janela | Aba | Áudio pedido (`audio: true`) | Aviso depois de começar |
|---|---|---|---|---|---|
| Chrome/Edge, Windows; WebView2 (Tauri) | sim, com áudio do sistema | sim, sem áudio | sim, com áudio da aba | sim | sem áudio na track → como ligar o áudio |
| Chrome/Edge, ChromeOS | sim, com áudio do sistema | sim, sem áudio | sim, com áudio | sim | idem |
| Chrome/Edge, macOS e Linux | sim, sem áudio | sim, sem áudio | sim, com áudio | sim | sem áudio na track → "só ao compartilhar uma aba" |
| Firefox (todos) | sim | sim | não (Firefox não oferece aba) | não | "só a imagem" |
| Safari (macOS) | sim | sim | não | não | "só a imagem" |
| Celular | não (botão escondido) | — | — | — | — |

**Eco:** o áudio do sistema inclui o próprio Velt (a voz dos outros). O pedido inclui `restrictOwnAudio` (Chromium recente), e no Chrome a opção de áudio do sistema começa desmarcada. Nas versões que ignoram essa dica, quem compartilha a tela inteira com áudio do sistema deve usar fone. O app desktop (WebView2) não foi testado.

## Comportamentos

| Situação | Resultado |
|---|---|
| Cancelar o seletor | Nada é compartilhado e aparece por 6 s "Nada foi compartilhado. Escolha uma tela, janela ou aba quando quiser." Durante uma troca, a fonte atual continua no ar. |
| Começou sem áudio onde o áudio é possível (não marcou a opção, ou escolheu uma janela) | Aviso por 6 s explicando como enviar o áudio. O compartilhamento continua. |
| Você está compartilhando | Faixa no cabeçalho da sala "Você está compartilhando a tela" com o botão "Parar". |
| Outra pessoa compartilhando | Faixa no cabeçalho "Fulano está compartilhando a tela" (uma por pessoa). |
| Bloqueio do sistema (ex.: permissão de gravação de tela no macOS) | Aviso explicando onde liberar. |
| "Parar compartilhamento" do navegador, janela/aba fechada, permissão revogada | A track termina, o compartilhamento para para todos e aparece um aviso por 6 s. |
| Sair da sala, senha recusada ou sala recusada | A captura é encerrada. Com o seletor ainda aberto, a captura que chegar depois é encerrada na hora. |
| Reconexão da sinalização | A tela volta para todos nas novas conexões. |
| Mais de uma pessoa compartilhando | Uma tela fica em destaque (a primeira remota). As outras viram miniaturas clicáveis ("Destacar"). |
| Celular (quem assiste) | Tela em destaque no topo e faixa de participantes abaixo, com rolagem horizontal. |

## Testes

- `npm run test:unit`: `tests/screenShare.test.ts` (24 testes; inclui `shareNoticeAfterStart` e `shareBanner`, T37). Máquina de estados com seletor controlável, erros, plataforma, opções e o campo `screen`.
- `tests/e2e/screenShare.e2e.mjs` (Chrome headless, WebRTC real, captura de aba real com vídeo e áudio): 44 verificações. Instruções de execução no cabeçalho do arquivo.
  - **Simulado:** o cancelamento do seletor (a mesma rejeição `NotAllowedError` do Chrome) e a demora do seletor no teste de sair com ele aberto.
  - **Fonte sintética (canvas e oscilador)** na troca de fonte e na segunda pessoa a compartilhar. O seletor automático do headless é instável ao recapturar a mesma aba.
- Entre máquinas reais: Cenário 6e do `SMOKE_TEST_GUIDE.md` (pendente).
