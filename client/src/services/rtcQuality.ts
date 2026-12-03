// client/src/services/rtcQuality.ts
//
// Qualidade da conexão com UM participante (T30), a partir do getStats() da
// RTCPeerConnection dele. Só dados reais: latência = RTT do par de candidatos
// em uso (currentRoundTripTime), perda = DELTA de packetsLost/packetsReceived
// do inbound-rtp entre duas leituras (não o acumulado), jitter do inbound-rtp,
// bitrate e fps do vídeo recebido. Sem dado, o campo fica null: nada de valor fixo.
//
// Sem dependências nem DOM, para o node --test importar direto.

export type ConnectionQuality = 'excellent' | 'good' | 'medium' | 'poor' | 'unknown';

/** Uma leitura do getStats (contadores acumulados desde o início do stream). */
export interface RtcSample {
  /** Momento da leitura, em ms (timestamp do inbound-rtp). */
  timestamp: number;
  /** Soma de áudio + vídeo recebidos deste participante. */
  packetsReceived: number;
  packetsLost: number;
  /** Bytes de vídeo recebidos (para o bitrate); 0 se não há vídeo. */
  videoBytes: number;
  /** Jitter em ms (áudio, se houver; senão vídeo); null se o navegador não informa. */
  jitterMs: number | null;
  /** RTT do par de candidatos em uso, em ms; null sem par selecionado. */
  rttMs: number | null;
  fps: number | null;
  width: number | null;
  height: number | null;
}

export interface RtcQuality {
  /** Bits por segundo de vídeo no intervalo; null na primeira leitura ou após reinício. */
  bitrate: number | null;
  /** RTT em ms; null se desconhecido. */
  latencyMs: number | null;
  /** Perda no intervalo, em % (0 a 100); null sem pacotes suficientes para medir. */
  packetLossPercent: number | null;
  jitterMs: number | null;
  fps: number | null;
  resolution: { width: number; height: number } | null;
  quality: ConnectionQuality;
}

/** Intervalo de coleta (o mesmo para todos os indicadores da sala). */
export const STATS_INTERVAL_MS = 5_000;

/**
 * Limites de classificação. RTT: < 80 ms imperceptível numa conversa, > 300 ms
 * atrapalha (ITU-T G.114 fala em 150 ms de boca a ouvido num sentido). Perda e
 * jitter: o Opus esconde até ~2–3 % e o buffer absorve ~30 ms.
 */
export const RTC_THRESHOLDS = {
  excellent: { lossPercent: 1, rttMs: 80, jitterMs: 20 },
  good: { lossPercent: 2.5, rttMs: 150, jitterMs: 30 },
  medium: { lossPercent: 5, rttMs: 300, jitterMs: 50 },
} as const;

type StatsRecord = Record<string, unknown>;

/** RTCStatsReport, um Map ou um array de registros. */
export type StatsSource = { forEach: (callback: (value: unknown) => void) => void };

function isRecord(value: unknown): value is StatsRecord {
  return typeof value === 'object' && value !== null;
}

function num(record: StatsRecord, key: string): number | undefined {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function kindOf(record: StatsRecord): string | undefined {
  const kind = record['kind'] ?? record['mediaType'];
  return typeof kind === 'string' ? kind : undefined;
}

/**
 * Lê uma amostra do relatório. `trackIds` restringe às tracks do participante
 * (a câmera e o microfone, e não uma tela compartilhada na mesma conexão).
 * null se não há nada recebido ainda.
 */
export function readRtcSample(report: StatsSource, trackIds?: readonly string[]): RtcSample | null {
  const inbound: StatsRecord[] = [];
  const pairs = new Map<string, StatsRecord>();
  let selectedPairId: string | undefined;

  report.forEach((entry) => {
    if (!isRecord(entry)) return;
    const type = entry['type'];
    if (type === 'inbound-rtp') {
      const id = entry['trackIdentifier'];
      if (!trackIds || typeof id !== 'string' || trackIds.includes(id)) inbound.push(entry);
    } else if (type === 'candidate-pair' && typeof entry['id'] === 'string') {
      pairs.set(entry['id'], entry);
    } else if (type === 'transport' && typeof entry['selectedCandidatePairId'] === 'string') {
      selectedPairId = entry['selectedCandidatePairId'];
    }
  });

  if (inbound.length === 0) return null;

  // Par em uso: o que o transport aponta; senão, o indicado e bem-sucedido.
  let pair = selectedPairId ? pairs.get(selectedPairId) : undefined;
  if (!pair) {
    for (const p of pairs.values()) {
      if (p['state'] === 'succeeded' && (p['nominated'] === true || p['selected'] === true)) {
        pair = p;
        break;
      }
    }
  }
  const rtt = pair ? num(pair, 'currentRoundTripTime') : undefined;

  const audio = inbound.filter((e) => kindOf(e) === 'audio');
  const video = inbound.filter((e) => kindOf(e) === 'video');
  // Vídeo principal: o com mais bytes (a câmera, se a tela não foi filtrada).
  const mainVideo = video.reduce<StatsRecord | null>(
    (best, e) => (!best || (num(e, 'bytesReceived') ?? 0) > (num(best, 'bytesReceived') ?? 0) ? e : best),
    null,
  );
  const jitterSource = audio[0] ?? mainVideo;
  const jitter = jitterSource ? num(jitterSource, 'jitter') : undefined;
  const timestamp = Math.max(...inbound.map((e) => num(e, 'timestamp') ?? 0));
  if (timestamp <= 0) return null;

  const width = mainVideo ? num(mainVideo, 'frameWidth') : undefined;
  const height = mainVideo ? num(mainVideo, 'frameHeight') : undefined;
  const fps = mainVideo ? num(mainVideo, 'framesPerSecond') : undefined;

  return {
    timestamp,
    packetsReceived: inbound.reduce((sum, e) => sum + (num(e, 'packetsReceived') ?? 0), 0),
    packetsLost: inbound.reduce((sum, e) => sum + (num(e, 'packetsLost') ?? 0), 0),
    videoBytes: mainVideo ? num(mainVideo, 'bytesReceived') ?? 0 : 0,
    jitterMs: jitter !== undefined ? jitter * 1000 : null,
    rttMs: rtt !== undefined ? rtt * 1000 : null,
    fps: fps ?? null,
    width: width ?? null,
    height: height ?? null,
  };
}

/** Pacotes mínimos no intervalo para a porcentagem de perda valer alguma coisa. */
export const MIN_PACKETS_FOR_LOSS = 20;

/**
 * Classifica pela perda, RTT e jitter; o que é desconhecido não pesa contra.
 * Tudo desconhecido = 'unknown' (em vez de inventar "Excelente").
 */
export function classifyConnection(
  lossPercent: number | null,
  rttMs: number | null,
  jitterMs: number | null,
): ConnectionQuality {
  if (lossPercent === null && rttMs === null && jitterMs === null) return 'unknown';
  const loss = lossPercent ?? 0;
  const rtt = rttMs ?? 0;
  const jitter = jitterMs ?? 0;
  for (const level of ['excellent', 'good', 'medium'] as const) {
    const t = RTC_THRESHOLDS[level];
    if (loss < t.lossPercent && rtt <= t.rttMs && jitter <= t.jitterMs) return level;
  }
  return 'poor';
}

/**
 * Qualidade entre `previous` e `current` (leituras do mesmo participante).
 * Perda e bitrate são DELTAS do intervalo. Sem `previous`, ou se os contadores
 * recomeçaram (stream novo, renegociação), a leitura atual vira a base: bitrate
 * fica null e a perda é a acumulada desde o reinício.
 */
export function computeRtcQuality(current: RtcSample, previous: RtcSample | null): RtcQuality {
  const comparable =
    previous !== null &&
    current.timestamp > previous.timestamp &&
    current.packetsReceived >= previous.packetsReceived &&
    current.videoBytes >= previous.videoBytes;

  const received = comparable ? current.packetsReceived - previous.packetsReceived : current.packetsReceived;
  // packetsLost pode diminuir (pacotes duplicados/atrasados chegando): nunca negativo.
  const lost = Math.max(0, comparable ? current.packetsLost - previous.packetsLost : current.packetsLost);
  const total = received + lost;
  const packetLossPercent = total >= MIN_PACKETS_FOR_LOSS ? (lost / total) * 100 : null;

  let bitrate: number | null = null;
  if (comparable && current.videoBytes > 0) {
    bitrate = ((current.videoBytes - previous.videoBytes) * 8 * 1000) / (current.timestamp - previous.timestamp);
  }

  return {
    bitrate,
    latencyMs: current.rttMs,
    packetLossPercent,
    jitterMs: current.jitterMs,
    fps: current.fps,
    resolution: current.width !== null && current.height !== null ? { width: current.width, height: current.height } : null,
    quality: classifyConnection(packetLossPercent, current.rttMs, current.jitterMs),
  };
}
