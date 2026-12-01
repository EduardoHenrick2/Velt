// client/src/hooks/useVoiceActivity.ts
import { useEffect, useState } from 'react';

import { analyserSource, receiverSource, watchVoiceActivity, type LevelSource } from '../services/voiceActivity';

export interface UseVoiceActivityProps {
  /** Stream do participante (local: microfone; remoto: stream recebido). */
  stream: MediaStream | null;
  isLocal: boolean;
  /** Conexão do peer remoto: o nível vem do RTP dela. Ignorado no local. */
  peerConnection?: RTCPeerConnection | null;
  /** false desliga a detecção e libera os recursos (ex.: peer desconectado). */
  enabled?: boolean;
}

/** Relida a cada tick: a track de áudio pode chegar depois ou ser trocada. */
function audioTrackOf(stream: MediaStream) {
  return () => stream.getAudioTracks()[0];
}

/**
 * Indica se o participante está falando agora.
 *
 * O componente só re-renderiza quando o estado muda (liga/desliga), não a
 * cada medição. Recursos (analisador, AudioContext, timer) são liberados ao
 * desmontar ou quando `enabled` vira false.
 *
 * @example
 * const speaking = useVoiceActivity({ stream, isLocal: false, peerConnection: pc });
 */
export function useVoiceActivity({
  stream,
  isLocal,
  peerConnection = null,
  enabled = true,
}: UseVoiceActivityProps): boolean {
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    if (!enabled) return;

    let source: LevelSource | null = null;
    if (!isLocal && peerConnection) {
      source = receiverSource(peerConnection, () => stream);
    } else if (stream) {
      source = analyserSource(audioTrackOf(stream));
    }
    if (!source) return;

    const stop = watchVoiceActivity(source, setSpeaking);
    return () => {
      stop();
      setSpeaking(false);
    };
  }, [enabled, isLocal, stream, peerConnection]);

  return enabled && speaking;
}
