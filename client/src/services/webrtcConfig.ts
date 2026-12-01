// client/src/services/webrtcConfig.ts
//
// Configuração WebRTC do Velt: ICE servers, qualidade forçada (1080p60, 8 Mbps)
// e fábrica de RTCPeerConnection.

/** Base do servidor de sinalização (sem o caminho /ws). */
export const SIGNALING_BASE_URL: string =
  import.meta.env.VITE_SIGNALING_URL ?? 'ws://localhost:8080';

/** Limites de qualidade exigidos pela arquitetura (architecture.md, regra 5). */
export const QUALITY = {
  maxBitrate: 8_000_000,
  maxFramerate: 60,
  scaleResolutionDownBy: 1.0,
  degradationPreference: 'maintain-framerate',
} as const;

function buildIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

  // TURN é necessário atrás de NAT simétrico. Habilita quando as 3 variáveis existem.
  const url = import.meta.env.VITE_TURN_URL;
  const username = import.meta.env.VITE_TURN_USERNAME;
  const credential = import.meta.env.VITE_TURN_CREDENTIAL;
  if (url && username && credential) {
    servers.push({ urls: url, username, credential });
  }
  return servers;
}

export const RTC_CONFIG: RTCConfiguration = {
  iceServers: buildIceServers(),
  // Uma única transport por peer: menos handshakes e menos portas.
  bundlePolicy: 'max-bundle',
  iceCandidatePoolSize: 2,
};

/**
 * Força 1080p60 a 8 Mbps priorizando fluidez em um sender de vídeo.
 *
 * Deve ser chamada depois de `setLocalDescription`: antes disso o navegador
 * ainda não preencheu `encodings`.
 *
 * `degradationPreference` nem sempre é lido de `setParameters` (Chrome o deriva
 * de `track.contentHint`), então também marcamos a track como 'motion', o que
 * faz o Chrome/WebView2 reduzir resolução antes de reduzir framerate.
 *
 * @returns true se os parâmetros foram aplicados.
 */
export async function enforceHighQualityStream(sender: RTCRtpSender): Promise<boolean> {
  const track = sender.track;
  if (track && track.kind !== 'video') return false;

  if (track && track.contentHint === '') {
    track.contentHint = 'motion';
  }

  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    for (const encoding of params.encodings) {
      encoding.maxBitrate = QUALITY.maxBitrate;
      encoding.maxFramerate = QUALITY.maxFramerate;
      encoding.scaleResolutionDownBy = QUALITY.scaleResolutionDownBy;
    }
    params.degradationPreference = QUALITY.degradationPreference;
    await sender.setParameters(params);
    return true;
  } catch (error) {
    console.warn('[Velt] enforceHighQualityStream failed:', error);
    return false;
  }
}

/**
 * Cria um RTCPeerConnection com a configuração do Velt.
 * `onTrack` é ligado a `ontrack`; o chamador é dono do ciclo de vida (close()).
 */
export function createPeerConnection(
  onTrack: (event: RTCTrackEvent) => void,
): RTCPeerConnection {
  const pc = new RTCPeerConnection(RTC_CONFIG);
  pc.ontrack = onTrack;
  return pc;
}
