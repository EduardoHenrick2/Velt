// client/src/hooks/useWebRTCStats.ts
//
// Coleta getStats() de UMA RTCPeerConnection a cada 5 s e calcula a qualidade
// com services/rtcQuality.ts (só dados reais: RTT do par de candidatos em uso,
// perda como delta entre amostras, jitter). Para com a aba oculta e ao desmontar.
import { useEffect, useRef, useState } from 'react';

import {
  STATS_INTERVAL_MS,
  computeRtcQuality,
  readRtcSample,
  type ConnectionQuality,
  type RtcSample,
} from '../services/rtcQuality';

export type { ConnectionQuality };

export interface WebRTCStats {
  /** Bitrate de vídeo recebido em bits por segundo (0 = sem vídeo ou ainda sem medição). */
  bitrate: number;
  /** RTT em ms (0 = ainda desconhecido). */
  latency: number;
  /** Frames por segundo do vídeo recebido (0 = sem vídeo). */
  fps: number;
  /** Perda de pacotes no último intervalo, em % (0-100). */
  packetLoss: number;
  /** Jitter em ms (0 = desconhecido). */
  jitter: number;
  /** 'unknown' enquanto não há nada medido. */
  quality: ConnectionQuality;
  resolution?: { width: number; height: number };
}

export interface UseWebRTCStatsProps {
  peerConnection: RTCPeerConnection | null;
  /**
   * Stream medido (câmera/mic do peer). Com ele, só conta o que foi recebido
   * desse stream: uma tela compartilhada na mesma conexão não mistura os números.
   */
  stream?: MediaStream | null;
  /** Intervalo de coleta em ms. Padrão: 5000. */
  interval?: number;
}

export const EMPTY_STATS: WebRTCStats = {
  bitrate: 0,
  latency: 0,
  fps: 0,
  packetLoss: 0,
  jitter: 0,
  quality: 'unknown',
};

/**
 * @example
 * const stats = useWebRTCStats({ peerConnection: pc, stream });
 */
export function useWebRTCStats({
  peerConnection,
  stream = null,
  interval = STATS_INTERVAL_MS,
}: UseWebRTCStatsProps): WebRTCStats {
  const [stats, setStats] = useState<WebRTCStats>(EMPTY_STATS);
  const previous = useRef<RtcSample | null>(null);
  // Lido a cada coleta: as tracks podem chegar depois.
  const streamRef = useRef(stream);
  streamRef.current = stream;

  useEffect(() => {
    previous.current = null;
    setStats(EMPTY_STATS);
    if (!peerConnection) return;

    let cancelled = false;
    let timer: number | undefined;

    const collect = async (): Promise<void> => {
      let report: RTCStatsReport;
      try {
        report = await peerConnection.getStats();
      } catch {
        return;
      }
      if (cancelled) return;
      const trackIds = streamRef.current?.getTracks().map((t) => t.id);
      const sample = readRtcSample(report, trackIds && trackIds.length > 0 ? trackIds : undefined);
      if (!sample) return;
      const q = computeRtcQuality(sample, previous.current);
      previous.current = sample;
      setStats({
        bitrate: q.bitrate ?? 0,
        latency: q.latencyMs ?? 0,
        fps: q.fps ?? 0,
        packetLoss: q.packetLossPercent ?? 0,
        jitter: q.jitterMs ?? 0,
        quality: q.quality,
        resolution: q.resolution ?? undefined,
      });
    };

    const start = (): void => {
      if (timer !== undefined) return;
      void collect();
      timer = window.setInterval(() => void collect(), interval);
    };
    const stop = (): void => {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
    };
    // Aba oculta: nada de getStats() (economiza CPU); volta ao ficar visível.
    const onVisibility = (): void => (document.hidden ? stop() : start());

    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [peerConnection, interval]);

  return stats;
}
