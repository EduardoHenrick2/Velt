# Volume por participante

O volume vale só para quem ajusta, só no cliente. Não altera o protocolo, o servidor, a senha, a reconexão nem o microfone local.

## Como funciona

| Volume escolhido | Caminho do áudio | Processamento |
|---|---|---|
| 0% ou silenciado | `<video>` com `muted = true` | nenhum |
| 1–100% | `<video>.volume` | nenhum: mesma saída de antes, qualidade original |
| 101–200% | `<video>` mudo + `MediaStreamAudioSourceNode → GainNode → destination` | ganho no AudioContext compartilhado |

- **Sem processamento até 100%.** O `HTMLMediaElement.volume` só vai até 1.0. Por isso o Web Audio é usado apenas acima de 100%, e só para aquele participante.
- **Track intocada.** O `MediaStreamAudioSourceNode` só lê o stream; nenhuma track é clonada, desabilitada ou alterada. O `<video>` continua com o stream (mudo), o que mantém a track consumida no Chromium.
- **Um único AudioContext no app** (`services/sharedAudioContext.ts`), compartilhado com o detector de voz:
  - usa contagem de referências e fecha quando o último usuário sai;
  - a saída segue o dispositivo escolhido, via `AudioContext.setSinkId` (Chromium 110+, WebView2).
- **Slider sem recriar nada.** Mover o slider só altera o ganho, com rampa de 15 ms (sem estalos). O grafo só é criado ao passar de 100% e destruído ao voltar, silenciar, sair da sala ou o participante sair.
- **Microfone local.** O tile local não tem controle e o seu `<video>` continua sempre mudo. Nada aqui toca em tracks locais.

## Política de preferências

- **Chave:** apelido normalizado (NFC, sem espaços nas pontas, minúsculas; acentos contam). O `userId` muda a cada (re)conexão, então não serve como identidade.
- **Reconexão ICE (mesmo peer, mesmo stream):** nada é recriado; o volume continua.
- **Reconexão de sinalização (novo `userId`, mesmo apelido):** o volume é reaplicado.
- **Saiu e voltou:** o volume é reaplicado (mesma regra).
- **Persistência:** `localStorage`, chave `velt:peer-volume`, versão 1.
  - Só guarda quem difere do padrão; restaurar 100% remove a entrada.
  - Dados corrompidos são descartados na leitura (`sanitizePrefs`).
  - Sem `localStorage` (modo privado, armazenamento bloqueado), funciona só durante a sessão.
- **Alcance:** a preferência vale em qualquer sala. O tile não recebe o nome da sala hoje, e passar esse dado exigiria mexer no `RoomView`, que está com outra sessão. Dois participantes com o mesmo apelido compartilham o mesmo volume.

## Interface

- **Botão na barra de identificação do tile remoto:**
  - ícone de volume;
  - mostra a porcentagem quando ela difere de 100%;
  - fica vermelho com `VolumeX` quando silenciado.
- **Popover** com slider de 0 a 200% (passo 5%), "Silenciar" (`aria-pressed`) e "Restaurar 100%".
- **Teclado:** setas, PageUp, PageDown, Home e End no slider; Esc fecha e devolve o foco ao botão.
- **Celular:** botão de 32 px e popover de 240 px com ajuste automático às bordas.

## Arquivos

- `client/src/services/peerVolume.ts`: regras puras (testadas).
- `client/src/services/audioBoost.ts`: ganho acima de 100%.
- `client/src/services/sharedAudioContext.ts`: AudioContext único (o detector de voz passou a usá-lo).
- `client/src/store/useVolumeStore.ts`: Zustand + persist.
- `client/src/components/ParticipantVolume.tsx`: controle.
- `client/src/components/VideoTile.tsx`: aplica o volume no `<video>` e liga o ganho.
- `client/tests/peerVolume.test.ts`: `npm run test:unit`.

## Limitações conhecidas

1. **Eco acima de 100%:** não foi verificado se o cancelamento de eco do navegador inclui o áudio que sai pelo Web Audio. Até 100% o caminho é o mesmo de antes. Se alguém relatar eco com volume acima de 100%, comparar com o mesmo cenário em 100%.
2. **Saída de áudio:** sem `AudioContext.setSinkId` (navegadores antigos), o áudio acima de 100% sai no dispositivo padrão do sistema, não no escolhido.
3. **Indicador de voz:** ele mostra quem está falando mesmo que você tenha silenciado essa pessoa, porque mede o RTP e não o que você ouve.
