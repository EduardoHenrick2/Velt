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

/** STUN público usado enquanto o servidor não responde (ou se nunca responder). */
export const DEFAULT_ICE_SERVERS: readonly RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
/** Tempo máximo de cada tentativa de GET /ice-servers. */
export const ICE_FETCH_TIMEOUT_MS = 10_000;
/** Tentativas por busca (a primeira + 2 novas tentativas). */
export const ICE_FETCH_ATTEMPTS = 3;
/** Espera antes da 2ª tentativa; dobra a cada nova (2 s, 4 s), com até 25% de variação. */
export const ICE_RETRY_BASE_MS = 2_000;
/**
 * Depois de esgotar as tentativas, loadIceServers devolve este valor para o
 * chamador agendar uma nova busca (em vez de 0, que significava "nunca mais").
 */
export const ICE_RETRY_AFTER_FAILURE_S = 60;

let currentIceServers: RTCIceServer[] = [...DEFAULT_ICE_SERVERS];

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

/** Resposta mínima que fetchIceServers usa (facilita os testes). */
export interface IceFetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type IceFetch = (url: string, init: { signal: AbortSignal; cache: RequestCache }) => Promise<IceFetchResponse>;

export interface IceFetchOptions {
  /** Padrão: ICE_FETCH_ATTEMPTS. */
  attempts?: number;
  /** Padrão: ICE_FETCH_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Padrão: ICE_RETRY_BASE_MS. */
  retryBaseMs?: number;
  /** Padrão: fetch global. */
  fetchImpl?: IceFetch;
  /** Padrão: Math.random (variação do backoff). */
  random?: () => number;
  /** Padrão: signalingHttpUrl('/ice-servers'). */
  url?: string;
}

export interface IceFetchResult {
  servers: RTCIceServer[];
  /** Validade da credencial TURN em segundos (0 = sem TURN). */
  ttl: number;
}

/** Falha que não melhora tentando de novo (resposta malformada, 4xx de configuração). */
class PermanentIceError extends Error {}

/** Espera `ms`, ou menos se `signal` abortar. */
function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/** Espera antes da tentativa `attempt` (2 = primeira nova tentativa): base·2^(n-2), +0–25%. */
export function iceRetryDelay(attempt: number, baseMs = ICE_RETRY_BASE_MS, random: () => number = Math.random): number {
  const exp = baseMs * 2 ** Math.max(0, attempt - 2);
  return Math.round(exp * (1 + 0.25 * random()));
}

/** Valida o corpo de /ice-servers. Lança PermanentIceError se vier malformado. */
function parseIceResponse(body: unknown): IceFetchResult {
  if (typeof body !== 'object' || body === null) throw new PermanentIceError('resposta inválida');
  const record = body as Record<string, unknown>;
  const list = record['iceServers'];
  const ttl = record['ttl'];
  if (!Array.isArray(list)) throw new PermanentIceError('resposta sem iceServers');
  const servers = list.map(toIceServer).filter((s): s is RTCIceServer => s !== null);
  if (servers.length === 0) throw new PermanentIceError('nenhum ICE server válido');
  return { servers, ttl: typeof ttl === 'number' && Number.isFinite(ttl) && ttl > 0 ? ttl : 0 };
}

/**
 * Descreve uma falha para o log sem dados sensíveis: só a categoria (timeout,
 * HTTP NNN, rede, resposta inválida). Nunca o corpo, que traz a credencial TURN.
 */
function describeIceFailure(error: unknown, timedOut: boolean): string {
  if (timedOut) return 'timeout';
  if (error instanceof PermanentIceError) return error.message;
  if (error instanceof Error && /^HTTP \d{3}$/.test(error.message)) return error.message;
  return 'falha de rede';
}

/** 5xx, 408 e 429 podem passar; outros 4xx são configuração (ex.: 403 de Origin). */
function isRetryableStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

/**
 * GET /ice-servers com até `attempts` tentativas, cada uma limitada a
 * `timeoutMs`, com backoff exponencial entre elas (iceRetryDelay). Não tenta de
 * novo quando a falha é permanente (resposta malformada, 4xx de configuração).
 *
 * Os avisos no console trazem só a tentativa e a categoria da falha.
 *
 * @returns os servidores e o ttl, ou null se todas as tentativas falharem ou
 *          `outer` for abortado.
 */
export async function fetchIceServers(outer?: AbortSignal, options: IceFetchOptions = {}): Promise<IceFetchResult | null> {
  const attempts = Math.max(1, options.attempts ?? ICE_FETCH_ATTEMPTS);
  const timeoutMs = options.timeoutMs ?? ICE_FETCH_TIMEOUT_MS;
  const retryBaseMs = options.retryBaseMs ?? ICE_RETRY_BASE_MS;
  const fetchImpl: IceFetch = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const random = options.random ?? Math.random;
  const url = options.url ?? signalingHttpUrl('/ice-servers');

  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (outer?.aborted) return null;
    if (attempt > 1) {
      await abortableSleep(iceRetryDelay(attempt, retryBaseMs, random), outer);
      if (outer?.aborted) return null;
    }

    const controller = new AbortController();
    let timedOut = false;
    const abort = (): void => controller.abort();
    outer?.addEventListener('abort', abort);
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetchImpl(url, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) {
        const failure = new Error(`HTTP ${response.status}`);
        throw isRetryableStatus(response.status) ? failure : new PermanentIceError(failure.message);
      }
      return parseIceResponse(await response.json());
    } catch (error: unknown) {
      if (outer?.aborted) return null;
      const permanent = error instanceof PermanentIceError;
      const last = permanent || attempt === attempts;
      console.warn(
        `[Velt] ICE: /ice-servers falhou (tentativa ${attempt}/${attempts}: ${describeIceFailure(error, timedOut)})` +
          (last ? '' : '; tentando de novo'),
      );
      if (permanent) return null;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', abort);
    }
  }
  return null;
}

/**
 * Busca os ICE servers no servidor (com novas tentativas, ver fetchIceServers)
 * e passa a usá-los nas próximas conexões. Se todas falharem, mantém o que já
 * valia (STUN público ou uma busca anterior) e pede nova busca mais tarde.
 *
 * @returns em quantos segundos o chamador deve buscar de novo: a validade da
 *          credencial TURN, ICE_RETRY_AFTER_FAILURE_S depois de uma falha, ou
 *          0 quando não precisa (servidor sem TURN, ou busca cancelada).
 */
/**
 * Opções da busca de ICE servers pela sala. A PRIMEIRA carga segura a entrada na
 * chamada: só uma tentativa (sem ~36 s de retries); se falhar, entra com STUN e a
 * nova busca (ICE_RETRY_AFTER_FAILURE_S) usa as tentativas completas.
 */
export function iceLoadOptions(initial: boolean): IceFetchOptions | undefined {
  return initial ? { attempts: 1 } : undefined;
}

export async function loadIceServers(outer?: AbortSignal, options?: IceFetchOptions): Promise<number> {
  const result = await fetchIceServers(outer, options);
  if (outer?.aborted) return 0;
  if (!result) {
    // Mantém o que já valia: STUN público, ou o resultado de uma busca anterior.
    console.warn(`[Velt] ICE: mantendo os ICE servers atuais (STUN público se nenhuma busca deu certo); nova busca em ${ICE_RETRY_AFTER_FAILURE_S} s`);
    return ICE_RETRY_AFTER_FAILURE_S;
  }
  currentIceServers = result.servers;
  const hasTurn = result.servers.some((s) => s.credential !== undefined);
  debugLog(`[Velt] ICE: ${result.servers.length} servidor(es) do servidor de sinalização${hasTurn ? ', com TURN' : ', sem TURN'}`);
  return result.ttl;
}

/** ICE servers que a próxima RTCPeerConnection vai usar (cópia). */
export function getIceServers(): RTCIceServer[] {
  return currentIceServers.map((s) => ({ ...s }));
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
