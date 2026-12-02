// client/src/services/webrtcConfig.ts
//
// Configuração WebRTC do Velt: endereço do servidor, ICE servers (buscados no
// servidor), qualidade forçada (1080p60, 8 Mbps) e fábrica de RTCPeerConnection.

import { debugLog } from '@/lib/debugLog';
import { MAX_VIDEO_BITRATE, videoBitrateForPeers } from '@/services/bandwidthBudget';

/** Só para `npm run dev`. Builds de produção sem VITE_SIGNALING_URL falham no vite.config.ts. */
const DEV_SIGNALING_URL = 'ws://localhost:8080';

function resolveSignalingBaseUrl(): string {
  const configured = import.meta.env.VITE_SIGNALING_URL?.trim();
  if (configured) {
    if (
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      configured.startsWith('ws://')
    ) {
      // O navegador bloqueia ws:// em página https (conteúdo misto).
      console.error(`[Velt] VITE_SIGNALING_URL usa ws:// numa página https: use wss:// (${configured}).`);
    }
    return configured;
  }
  console.warn(
    `[Velt] VITE_SIGNALING_URL não definida: usando ${DEV_SIGNALING_URL} (só desenvolvimento; veja client/.env.example).`,
  );
  return DEV_SIGNALING_URL;
}

/** Base do servidor de sinalização (ws:// ou wss://, sem o caminho /ws). */
export const SIGNALING_BASE_URL: string = resolveSignalingBaseUrl();

/** URL HTTP(S) de um caminho do servidor de sinalização: ws→http, wss→https. */
export function signalingHttpUrl(path: string, base: string = SIGNALING_BASE_URL): string {
  const url = new URL(path, base);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  return url.toString();
}

/** Limites de qualidade exigidos pela arquitetura (architecture.md, regra 5). */
export const QUALITY = {
  maxBitrate: MAX_VIDEO_BITRATE,
  maxFramerate: 60,
  scaleResolutionDownBy: 1.0,
  degradationPreference: 'maintain-framerate',
} as const;

// ---------------------------------------------------------------------------
// ICE servers
//
// Nenhuma credencial TURN fica no app. O servidor de sinalização entrega STUN e
// uma credencial TURN temporária em GET /ice-servers (protocol.md). Se o
// endpoint falhar, o Velt segue só com STUN público: conecta na maioria das
// redes, mas não atrás de NAT simétrico/CGNAT.
// ---------------------------------------------------------------------------

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
const ICE_FETCH_TIMEOUT_MS = 5_000;

let currentIceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string');
}

/** Valida um RTCIceServer vindo da rede e copia só os campos conhecidos. */
function toIceServer(value: unknown): RTCIceServer | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const urls = record['urls'];
  const username = record['username'];
  const credential = record['credential'];
  if (typeof urls !== 'string' && !isStringList(urls)) return null;
  if (username !== undefined && typeof username !== 'string') return null;
  if (credential !== undefined && typeof credential !== 'string') return null;
  const server: RTCIceServer = { urls };
  if (typeof username === 'string') server.username = username;
  if (typeof credential === 'string') server.credential = credential;
  return server;
}

/**
 * Busca os ICE servers no servidor e passa a usá-los nas próximas conexões.
 *
 * @returns validade da credencial TURN em segundos (0 = sem TURN ou falha),
 *          para o chamador agendar a renovação.
 */
export async function loadIceServers(outer?: AbortSignal): Promise<number> {
  if (outer?.aborted) return 0;
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  outer?.addEventListener('abort', abort);
  const timer = setTimeout(abort, ICE_FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(signalingHttpUrl('/ice-servers'), {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body: unknown = await response.json();
    if (typeof body !== 'object' || body === null) throw new Error('resposta inválida');
    const record = body as Record<string, unknown>;
    const list = record['iceServers'];
    const ttl = record['ttl'];
    if (!Array.isArray(list)) throw new Error('resposta sem iceServers');

    const servers = list.map(toIceServer).filter((s): s is RTCIceServer => s !== null);
    if (servers.length === 0) throw new Error('nenhum ICE server válido');

    currentIceServers = servers;
    const hasTurn = servers.some((s) => s.credential !== undefined);
    debugLog(`[Velt] ICE: ${servers.length} servidor(es) do servidor de sinalização${hasTurn ? ', com TURN' : ', sem TURN'}`);
    return typeof ttl === 'number' && Number.isFinite(ttl) && ttl > 0 ? ttl : 0;
  } catch (error: unknown) {
    if (outer?.aborted) return 0;
    // Mantém o que já estava valendo (STUN padrão ou uma busca anterior).
    console.warn('[Velt] ICE: não foi possível buscar /ice-servers; seguindo sem TURN novo', error);
    return 0;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', abort);
  }
}

function rtcConfig(): RTCConfiguration {
  return {
    iceServers: currentIceServers,
    // Uma única transport por peer: menos handshakes e menos portas.
    bundlePolicy: 'max-bundle',
    iceCandidatePoolSize: 2,
  };
}

/**
 * Aplica os parâmetros de envio de qualidade a um sender.
 *
 * Vídeo: 1080p60 com teto de bitrate dinâmico (videoBitrateForPeers).
 * `remotePeerCount` é o número de peers remotos na sala; o padrão (1) mantém
 * os 8 Mbps de quem não informa. Deve ser reaplicado quando alguém entra ou sai.
 *
 * Áudio: prioridade máxima de rede e de encoding. Se o uplink apertar, o
 * navegador sacrifica o vídeo (que já tem teto menor) antes de cortar a voz.
 * O bitrate do áudio (poucas dezenas de kbps) não é alterado.
 *
 * Deve ser chamada depois de `setLocalDescription`: antes disso o navegador
 * ainda não preencheu `encodings`.
 *
 * `degradationPreference` nem sempre é lido de `setParameters` (Chrome o deriva
 * de `track.contentHint`), então também marcamos a track como 'motion', o que
 * faz o Chrome/WebView2 reduzir resolução antes de reduzir framerate.
 *
 * Perfil 'screen' (compartilhamento de tela): respeita o contentHint que a
 * captura definiu (services/screenShare.ts). 'detail' (aba com texto) prioriza
 * resolução; 'motion' (jogo, tela inteira) prioriza framerate, como a câmera.
 *
 * @returns true se os parâmetros foram aplicados.
 */
export async function enforceHighQualityStream(
  sender: RTCRtpSender,
  profile: 'camera' | 'screen' = 'camera',
  remotePeerCount = 1,
): Promise<boolean> {
  const track = sender.track;

  if (track?.kind === 'audio') {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      for (const encoding of params.encodings) {
        encoding.networkPriority = 'high';
        encoding.priority = 'high';
      }
      await sender.setParameters(params);
      return true;
    } catch (error) {
      console.warn('[Velt] audio priority failed:', error);
      return false;
    }
  }

  if (track && track.kind !== 'video') return false;
  if (track && track.contentHint === '') {
    track.contentHint = 'motion';
  }
  // Para compartilhamento de tela, prioriza nitidez (maintain-resolution) para
  // evitar que o navegador derrube a tela para 360p tentando segurar 60 fps.
  const degradationPreference: RTCDegradationPreference =
    profile === 'screen' ? 'maintain-resolution' : QUALITY.degradationPreference;

  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    const maxBitrate = videoBitrateForPeers(remotePeerCount);
    for (const encoding of params.encodings) {
      encoding.maxBitrate = maxBitrate;
      encoding.maxFramerate = QUALITY.maxFramerate;
      encoding.scaleResolutionDownBy = QUALITY.scaleResolutionDownBy;
    }
    params.degradationPreference = degradationPreference;
    await sender.setParameters(params);
    return true;
  } catch (error) {
    console.warn('[Velt] enforceHighQualityStream failed:', error);
    return false;
  }
}
/**
 * Cria um RTCPeerConnection com a configuração do Velt e os ICE servers atuais
 * (ver loadIceServers). `onTrack` é ligado a `ontrack`; o chamador é dono do
 * ciclo de vida (close()).
 */
export function createPeerConnection(
  onTrack: (event: RTCTrackEvent) => void,
): RTCPeerConnection {
  const pc = new RTCPeerConnection(rtcConfig());
  pc.ontrack = onTrack;
  return pc;
}
