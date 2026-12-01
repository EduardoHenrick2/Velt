# Indicador de voz (quem está falando)

Implementação 100% no cliente. Não altera o protocolo, o servidor, a entrada em salas nem a reconexão.

## Como funciona

| Participante | Fonte do nível | Custo |
|---|---|---|
| Local | `AnalyserNode` sobre a track do microfone (RMS de ~43 ms) | 1 `AudioContext` compartilhado, criado no primeiro tick e fechado quando o último analisador sai |
| Remoto | `audioLevel` do RTP (extensão `ssrc-audio-level`, RFC 6464) via `RTCRtpReceiver.getSynchronizationSources()` | Nenhum processamento de áudio: o navegador já calcula o nível |
| Remoto (fallback) | `AnalyserNode` sobre a track remota, se o navegador não expõe `getSynchronizationSources` ou não entrega `audioLevel` em ~1 s | Igual ao local |

- Um único timer de 100 ms para todos os participantes (`services/voiceActivity.ts`). Ele para quando não há tiles, e os ticks são ignorados com a aba ou janela oculta.
- Detector com histerese (`services/voiceActivityDetector.ts`):
  - liga com 2 ticks seguidos ≥ -40 dBFS (~200 ms);
  - desliga com 6 ticks seguidos < -48 dBFS (~600 ms);
  - entre os dois limiares, mantém o estado atual.
- O tile só re-renderiza quando o estado muda. Não há re-render a cada medição.
- Microfone local desligado (`track.enabled = false`) desliga o indicador no tick seguinte, sem esperar o release.
- Visual: borda ciano com anel de 1 px e brilho (sem mudar o layout e sem animação infinita). Câmera desligada: o anel vai para o avatar. Há ainda o ícone `AudioLines` ao lado do nome, uma pista que não depende só de cor.

## Arquivos

- `client/src/services/voiceActivityDetector.ts`: lógica pura (testada).
- `client/src/services/voiceActivity.ts`: monitor e fontes de nível.
- `client/src/services/sharedAudioContext.ts`: AudioContext único do app (também usado pelo volume por participante).
- `client/src/hooks/useVoiceActivity.ts`: hook React.
- `client/src/components/VideoTile.tsx`: usa o hook quando a prop `isSpeaking` não é passada.
- `client/src/styles/globals.css`: regra `.velt-video-tile.speaking`.
- `client/tests/voiceActivityDetector.test.ts`: `npm run test:unit`.

## Limitações conhecidas

1. **Mute remoto não é distinguível de silêncio.** O mute usa `track.enabled = false`, e o WebRTC continua enviando quadros de silêncio. O protocolo atual não tem mensagem de estado de mídia, então o cliente não sabe que o peer mutou. Efeito prático:
   - o indicador nunca acende para um peer mutado;
   - ele apaga em ~600 ms (release), não instantaneamente;
   - não há badge "MUTED" no tile remoto.
2. **Aba ou janela oculta:** a detecção pausa. Ao voltar, o estado se corrige em até ~600 ms.
3. **Sons curtos:** sons de 60 a 90 ms (tosse, sílaba isolada) podem acender o indicador às vezes. Cliques de teclado (≤ 45 ms) não acendem.
4. **Navegadores:** a verificação real foi feita em Chromium, o mesmo motor do WebView2 usado pelo app Tauri no Windows. Firefox e Safari/WebKit usam o mesmo código e têm fallback para `AnalyserNode`, mas não foram testados.

## Proposta separada (não implementada): estado de mídia remoto

Exige alterar `.kiro/specs/protocol.md` antes de qualquer código (regra do AGENTS.md). Por isso fica fora desta tarefa.

- Nova mensagem broadcast `media-state` com payload `{ "audio": boolean, "video": boolean }`. O cliente envia ao mutar/desmutar e ao entrar na sala.
- O servidor apenas repassa a mensagem (roteamento broadcast já existente). Ele valida o tamanho e o tipo, como faz com as outras mensagens.
- O cliente guarda o estado por peer e passa `isMuted` e `isCameraOff` ao `VideoTile` remoto. O tile já esconde o indicador quando `isMuted` é true.
- Alternativa sem protocolo: um RTCDataChannel por peer. Mas isso também muda a negociação P2P, então tem o mesmo nível de impacto.
