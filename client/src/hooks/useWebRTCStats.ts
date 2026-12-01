// client/src/hooks/useWebRTCStats.ts
import { useEffect, useRef, useState } from 'react';

export type ConnectionQuality = 'excellent' | 'good' | 'medium' | 'poor';

export interface WebRTCStats {
  /** Bitrate de vídeo em bits por segundo. */
  bitrate: number;
  /** Round Trip Time em milissegundos. */
  latency: number;
  /** Frames por segundo. */
  fps: number;
  /** Perda de pacotes em porcentagem (0-100). */
  packetLoss: number;
  quality: ConnectionQuality;
  resolution?: { width: number; height: number };
}

export interface UseWebRTCStatsProps {
  peerConnection: RTCPeerConnection | null;
  /**
   * Stream medido (câmera do peer). Com ele, só conta o vídeo recebido desse
   * stream: uma tela compartilhada na mesma conexão não mistura os números.
   */
  stream?: MediaStream | null;
  /** Intervalo de coleta em ms. Padrão: 1000. */
  interval?: number;
}

export const EMPTY_STATS: WebRTCStats = {
  bitrate: 0,
  latency: 0,
  fps: 0,
  packetLoss: 0,
  quality: 'poor',
};

/** Classifica a qualidade pelo bitrate (>=6Mbps, >=3Mbps, >=1Mbps). */
export function qualityFromBitrate(bps: number): ConnectionQuality {
  if (bps >= 6_000_000) return 'excellent';
  if (bps >= 3_000_000) return 'good';
  if (bps >= 1_000_000) return 'medium';
  return 'poor';
}

type StatsRecord = Record<string, unknown>;

function isRecord(value: unknown): value is StatsRecord {
  return typeof value === 'object' && value !== null;
}

function num(record: StatsRecord, key: string): number | undefined {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function isVideo(record: StatsRecord): boolean {
  return record['kind'] === 'video' || record['mediaType'] === 'video';
}

interface ByteSample {
  bytes: number;
  timestamp: number;
}

/**
 * Coleta stats de um RTCPeerConnection via getStats() e calcula
 * bitrate, latência (RTT), fps, perda de pacotes e qualidade.
 *
 * @example
 * const stats = useWebRTCStats({ peerConnection: pc });
 */
export function useWebRTCStats({
  peerConnection,
  stream = null,
  interval = 1000,
}: UseWebRTCStatsProps): WebRTCStats {
  const [stats, setStats] = useState<WebRTCStats>(EMPTY_STATS);
  const previous = useRef<ByteSample | null>(null);
  // Lido a cada coleta: a track de vídeo pode chegar depois.
  const streamRef = useRef(stream);
  streamRef.current = stream;

  useEffect(() => {
    previous.current = null;
    setStats(EMPTY_STATS);
    if (!peerConnection) return;

    let cancelled = false;

    const collect = async (): Promise<void> => {
      let report: RTCStatsReport;
      try {
        report = await peerConnection.getStats();
      } catch {
        return;
      }
      if (cancelled) return;

      let inbound: StatsRecord | null = null;
      let outbound: StatsRecord | null = null;
      let latencyMs: number | undefined;
      const videoIds = streamRef.current?.getVideoTracks().map((t) => t.id);
      const fromStream = (entry: StatsRecord): boolean => {
        const id = entry['trackIdentifier'];
        return !videoIds || typeof id !== 'string' || videoIds.includes(id);
      };

      report.forEach((entry: unknown) => {
        if (!isRecord(entry)) return;
        const type = entry['type'];
        if (type === 'inbound-rtp' && isVideo(entry) && fromStream(entry)) inbound = entry;
        else if (type === 'outbound-rtp' && isVideo(entry)) outbound = entry;
        else if (type === 'candidate-pair') {
          const selected = entry['nominated'] === true || entry['selected'] === true;
          const rtt = num(entry, 'currentRoundTripTime');
          if (entry['state'] === 'succeeded' && selected && rtt !== undefined) {
            latencyMs = rtt * 1000;
          }
        }
      });

      const media: StatsRecord | null = inbound ?? outbound;
      if (!media) return;

      const bytes = num(media, inbound ? 'bytesReceived' : 'bytesSent');
      const timestamp = num(media, 'timestamp');
      if (bytes === undefined || timestamp === undefined) return;

      let bitrate = 0;
      const prev = previous.current;
      if (prev && timestamp > prev.timestamp && bytes >= prev.bytes) {
        bitrate = ((bytes - prev.bytes) / (timestamp - prev.timestamp)) * 1000 * 8;
      }
      previous.current = { bytes, timestamp };

      const lost = num(media, 'packetsLost') ?? 0;
      const received = num(media, 'packetsReceived') ?? num(media, 'packetsSent') ?? 0;
      const total = lost + received;
      const width = num(media, 'frameWidth');
      const height = num(media, 'frameHeight');

      setStats({
        bitrate,
        latency: latencyMs ?? 0,
        fps: num(media, 'framesPerSecond') ?? 0,
        packetLoss: total > 0 ? (Math.max(lost, 0) / total) * 100 : 0,
        quality: qualityFromBitrate(bitrate),
        resolution: width !== undefined && height !== undefined ? { width, height } : undefined,
      });
    };

    void collect();
    const id = window.setInterval(() => void collect(), interval);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [peerConnection, interval]);

  return stats;
}
