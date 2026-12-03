// Qualidade da conexão a partir de relatórios getStats() falsos (T30).
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MIN_PACKETS_FOR_LOSS,
  STATS_INTERVAL_MS,
  classifyConnection,
  computeRtcQuality,
  readRtcSample,
  type RtcSample,
} from '../src/services/rtcQuality.ts';

interface FakeOptions {
  t: number;
  audio?: { received: number; lost: number; jitter?: number; track?: string };
  video?: { received: number; lost: number; bytes: number; fps?: number; w?: number; h?: number; track?: string };
  /** RTT em segundos do par selecionado; undefined = sem candidate-pair. */
  rtt?: number;
  viaTransport?: boolean;
}

function report({ t, audio, video, rtt, viaTransport = true }: FakeOptions): Map<string, Record<string, unknown>> {
  const r = new Map<string, Record<string, unknown>>();
  if (audio) {
    r.set('a', {
      type: 'inbound-rtp',
      kind: 'audio',
      timestamp: t,
      packetsReceived: audio.received,
      packetsLost: audio.lost,
      jitter: audio.jitter,
      trackIdentifier: audio.track ?? 'mic',
    });
  }
  if (video) {
    r.set('v', {
      type: 'inbound-rtp',
      kind: 'video',
      timestamp: t,
      packetsReceived: video.received,
      packetsLost: video.lost,
      bytesReceived: video.bytes,
      framesPerSecond: video.fps,
      frameWidth: video.w,
      frameHeight: video.h,
      trackIdentifier: video.track ?? 'cam',
    });
  }
  if (rtt !== undefined) {
    r.set('old', { type: 'candidate-pair', id: 'old', state: 'failed', currentRoundTripTime: 9 });
    r.set('cp', {
      type: 'candidate-pair',
      id: 'cp',
      state: 'succeeded',
      nominated: !viaTransport,
      currentRoundTripTime: rtt,
    });
    if (viaTransport) r.set('tr', { type: 'transport', selectedCandidatePairId: 'cp' });
  }
  return r;
}

const sample = (o: FakeOptions): RtcSample => {
  const s = readRtcSample(report(o));
  assert.ok(s);
  return s;
};

test('coleta a cada 5 s', () => {
  assert.equal(STATS_INTERVAL_MS, 5_000);
});

test('latência é o RTT real do par selecionado (pelo transport ou pelo nominated)', () => {
  assert.equal(sample({ t: 1, audio: { received: 10, lost: 0 }, rtt: 0.042 }).rttMs, 42);
  assert.equal(sample({ t: 1, audio: { received: 10, lost: 0 }, rtt: 0.05, viaTransport: false }).rttMs, 50);
});

test('sem candidate-pair: latência desconhecida (null), não um número fixo', () => {
  const s = sample({ t: 1, audio: { received: 10, lost: 0 } });
  assert.equal(s.rttMs, null);
  assert.equal(computeRtcQuality(s, null).latencyMs, null);
});

test('sem inbound-rtp: nada a medir', () => {
  assert.equal(readRtcSample(report({ t: 1, rtt: 0.02 })), null);
});

test('perda é o delta entre amostras, não o acumulado', () => {
  // Antes: 1000 recebidos e 100 perdidos (10 % acumulado). No intervalo: 200 recebidos, 0 perdidos.
  const a = sample({ t: 1_000, audio: { received: 1_000, lost: 100 } });
  const b = sample({ t: 6_000, audio: { received: 1_200, lost: 100 } });
  assert.equal(computeRtcQuality(b, a).packetLossPercent, 0);
  // No intervalo seguinte, 190 recebidos e 10 perdidos = 5 %.
  const c = sample({ t: 11_000, audio: { received: 1_390, lost: 110 } });
  assert.equal(computeRtcQuality(c, b).packetLossPercent, 5);
});

test('áudio e vídeo somam na perda; bitrate é o delta de bytes do vídeo', () => {
  const a = sample({ t: 1_000, audio: { received: 100, lost: 0 }, video: { received: 100, lost: 0, bytes: 0 } });
  const b = sample({
    t: 6_000,
    audio: { received: 150, lost: 0 },
    video: { received: 250, lost: 0, bytes: 625_000, fps: 30, w: 1280, h: 720 },
  });
  const q = computeRtcQuality(b, a);
  assert.equal(q.packetLossPercent, 0);
  assert.equal(q.bitrate, 1_000_000); // 625 kB em 5 s = 1 Mbps
  assert.equal(q.fps, 30);
  assert.deepEqual(q.resolution, { width: 1280, height: 720 });
});

test('contador que reinicia (stream novo): a leitura atual vira a base', () => {
  const a = sample({ t: 10_000, audio: { received: 5_000, lost: 40 }, video: { received: 5_000, lost: 0, bytes: 9_000_000 } });
  const b = sample({ t: 15_000, audio: { received: 30, lost: 0 }, video: { received: 20, lost: 0, bytes: 10_000 } });
  const q = computeRtcQuality(b, a);
  assert.equal(q.bitrate, null, 'sem bitrate negativo nem absurdo');
  assert.equal(q.packetLossPercent, 0, 'perda desde o reinício');
});

test('packetsLost que diminui (duplicados) não vira perda negativa', () => {
  const a = sample({ t: 1_000, audio: { received: 100, lost: 5 } });
  const b = sample({ t: 6_000, audio: { received: 200, lost: 3 } });
  assert.equal(computeRtcQuality(b, a).packetLossPercent, 0);
});

test('poucos pacotes no intervalo (silêncio/DTX): perda desconhecida', () => {
  const a = sample({ t: 1_000, audio: { received: 100, lost: 0 } });
  const b = sample({ t: 6_000, audio: { received: 100 + MIN_PACKETS_FOR_LOSS - 2, lost: 1 } });
  assert.equal(computeRtcQuality(b, a).packetLossPercent, null);
});

test('jitter em ms, preferindo o do áudio', () => {
  const s = sample({ t: 1, audio: { received: 10, lost: 0, jitter: 0.012 }, video: { received: 10, lost: 0, bytes: 1 } });
  assert.equal(s.jitterMs, 12);
});

test('filtro por tracks: a tela compartilhada não entra na conta', () => {
  const r = report({
    t: 1,
    audio: { received: 100, lost: 0, track: 'mic' },
    video: { received: 900, lost: 300, bytes: 1, track: 'tela' },
  });
  const s = readRtcSample(r, ['mic', 'cam']);
  assert.equal(s?.packetsLost, 0);
  assert.equal(s?.packetsReceived, 100);
});

test('classificação por perda, RTT e jitter; sem dados = unknown', () => {
  assert.equal(classifyConnection(null, null, null), 'unknown');
  assert.equal(classifyConnection(0, 40, 5), 'excellent');
  assert.equal(classifyConnection(2, 120, 25), 'good');
  assert.equal(classifyConnection(4, 250, 40), 'medium');
  assert.equal(classifyConnection(8, 40, 5), 'poor');
  assert.equal(classifyConnection(0, 500, 5), 'poor');
  assert.equal(classifyConnection(null, 60, null), 'excellent', 'o desconhecido não pesa contra');
});
