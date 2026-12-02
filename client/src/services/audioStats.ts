// client/src/services/audioStats.ts
//
// Qualidade do áudio RECEBIDO de um participante, a partir do getStats() da
// RTCPeerConnection dele (na malha há uma conexão por participante).
//
// Uso esperado (a interface vai consumir depois, sem tela nova agora):
//
//   let previous: AudioStatsSnapshot | null = null;
//   setInterval(async () => {
//     const snap = readAudioStats(await pc.getStats(), stream.getAudioTracks().map((t) => t.id));
//     if (!snap) return;
//     const quality = computeAudioQuality(snap, previous); // { packetLossPercent, delayMs, level... }
//     previous = snap;
//   }, 2000);
//
// O hook useWebRTCStats mede só o vídeo; este módulo é o par dele para o áudio.
// Sem dependências, para os testes importarem direto.

export type AudioQualityLevel = 'good' | 'fair' | 'poor' | 'unknown';

/** Leitura de um instante do getStats (contadores acumulados desde o início). */
export interface AudioStatsSnapshot {
  /** Momento da leitura, em ms (o `timestamp` do inbound-rtp). */
  timestamp: number;
  packetsReceived: number;
  packetsLost: number;
  /** Soma, em segundos, do tempo que cada amostra ficou no buffer de jitter. */
  jitterBufferDelay: number;
  /** Quantas amostras saíram do buffer de jitter (divide o jitterBufferDelay). */
  jitterBufferEmittedCount: number;
  /** Variação do tempo de chegada dos pacotes, em ms; null se o navegador não informa. */
  jitterMs: number | null;
  /** Ida e volta na rede (par de candidatos em uso), em ms; null se desconhecido. */
  rttMs: number | null;
}

export interface AudioQuality {
  /** Pacotes de áudio perdidos no intervalo, em % (0 a 100). */
  packetLossPercent: number;
  jitterMs: number | null;
  /** Tempo médio que o áudio espera no buffer de jitter antes de tocar, em ms. */
  jitterBufferMs: number | null;
  rttMs: number | null;
  /**
   * Atraso estimado de quem fala até quem ouve, em ms: metade do RTT (rede, num
   * sentido) mais o buffer de jitter. Não inclui captura, codec nem saída de som.
   */
  delayMs: number | null;
  level: AudioQualityLevel;
}

/**
 * Abaixo disto o intervalo tem pacotes de menos para uma porcentagem confiável
 * (com DTX, em silêncio chegam poucos pacotes); usa-se o acumulado.
 */
export const MIN_PACKETS_FOR_INTERVAL = 25;

/** Limites de classificação (atraso de boca a ouvido: até 150 ms é bom, ITU-T G.114). */
export const AUDIO_THRESHOLDS = {
  good: { lossPercent: 2, delayMs: 150 },
  fair: { lossPercent: 5, delayMs: 300 },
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

function isAudio(record: StatsRecord): boolean {
  return record['kind'] === 'audio' || record['mediaType'] === 'audio';
}

/**
 * Lê do relatório o áudio recebido. `trackIds` restringe às tracks do
 * participante (o microfone, e não o áudio de uma tela compartilhada). Sem
 * filtro, fica com o inbound de áudio com mais pacotes. null se não há áudio.
 */
export function readAudioStats(report: StatsSource, trackIds?: readonly string[]): AudioStatsSnapshot | null {
  const inbound: StatsRecord[] = [];
  const pairs = new Map<string, StatsRecord>();
  let selectedPairId: string | undefined;

  report.forEach((entry) => {
    if (!isRecord(entry)) return;
    const type = entry['type'];
    if (type === 'inbound-rtp' && isAudio(entry)) {
      const id = entry['trackIdentifier'];
      if (!trackIds || typeof id !== 'string' || trackIds.includes(id)) inbound.push(entry);
    } else if (type === 'candidate-pair' && typeof entry['id'] === 'string') {
      pairs.set(entry['id'], entry);
    } else if (type === 'transport' && typeof entry['selectedCandidatePairId'] === 'string') {
      selectedPairId = entry['selectedCandidatePairId'];
    }
  });

  if (inbound.length === 0) return null;
  const media = inbound.reduce((best, e) =>
    (num(e, 'packetsReceived') ?? 0) > (num(best, 'packetsReceived') ?? 0) ? e : best,
  );
  const timestamp = num(media, 'timestamp');
  if (timestamp === undefined) return null;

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
  const jitter = num(media, 'jitter');

  return {
    timestamp,
    packetsReceived: num(media, 'packetsReceived') ?? 0,
    packetsLost: num(media, 'packetsLost') ?? 0,
    jitterBufferDelay: num(media, 'jitterBufferDelay') ?? 0,
    jitterBufferEmittedCount: num(media, 'jitterBufferEmittedCount') ?? 0,
    jitterMs: jitter !== undefined ? jitter * 1000 : null,
    rttMs: rtt !== undefined ? rtt * 1000 : null,
  };
}

/** Perda em %: lost / (lost + received), nunca negativa (duplicados reduzem o packetsLost). */
function lossPercent(lost: number, received: number): number {
  const lostClamped = Math.max(lost, 0);
  const total = lostClamped + Math.max(received, 0);
  return total > 0 ? (lostClamped / total) * 100 : 0;
}

/** Classifica pela perda e pelo atraso (atraso desconhecido não pesa contra). */
export function classifyAudioQuality(packetLossPercent: number, delayMs: number | null): Exclude<AudioQualityLevel, 'unknown'> {
  const delay = delayMs ?? 0;
  const { good, fair } = AUDIO_THRESHOLDS;
  if (packetLossPercent < good.lossPercent && delay < good.delayMs) return 'good';
  if (packetLossPercent < fair.lossPercent && delay < fair.delayMs) return 'fair';
  return 'poor';
}

/**
 * Qualidade do áudio entre `previous` e `current` (leituras do mesmo
 * participante). Sem `previous`, ou se os contadores recomeçaram (novo stream),
 * usa os acumulados desde o início.
 */
export function computeAudioQuality(current: AudioStatsSnapshot, previous: AudioStatsSnapshot | null): AudioQuality {
  const usable =
    previous !== null &&
    current.timestamp > previous.timestamp &&
    current.packetsReceived >= previous.packetsReceived &&
    current.jitterBufferEmittedCount >= previous.jitterBufferEmittedCount;

  // Perda: no intervalo, se ele tem pacotes suficientes; senão, acumulada.
  let loss = lossPercent(current.packetsLost, current.packetsReceived);
  if (usable) {
    const received = current.packetsReceived - previous.packetsReceived;
    const lost = current.packetsLost - previous.packetsLost;
    if (received + Math.max(lost, 0) >= MIN_PACKETS_FOR_INTERVAL) loss = lossPercent(lost, received);
  }

  // Buffer de jitter: média do intervalo; sem amostras novas, média acumulada.
  let jitterBufferMs: number | null = null;
  const emitted = usable ? current.jitterBufferEmittedCount - previous.jitterBufferEmittedCount : 0;
  if (usable && emitted > 0) {
    jitterBufferMs = ((current.jitterBufferDelay - previous.jitterBufferDelay) / emitted) * 1000;
  } else if (current.jitterBufferEmittedCount > 0) {
    jitterBufferMs = (current.jitterBufferDelay / current.jitterBufferEmittedCount) * 1000;
  }
  if (jitterBufferMs !== null && (!Number.isFinite(jitterBufferMs) || jitterBufferMs < 0)) jitterBufferMs = null;

  let delayMs: number | null = null;
  if (current.rttMs !== null || jitterBufferMs !== null) {
    delayMs = (current.rttMs ?? 0) / 2 + (jitterBufferMs ?? 0);
  }

  const nothingYet = current.packetsReceived <= 0 && current.packetsLost <= 0;
  return {
    packetLossPercent: loss,
    jitterMs: current.jitterMs,
    jitterBufferMs,
    rttMs: current.rttMs,
    delayMs,
    level: nothingYet ? 'unknown' : classifyAudioQuality(loss, delayMs),
  };
}
