// client/tests/audioStats.test.ts
// Qualidade do áudio recebido por participante (perda de pacotes e atraso).
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  classifyAudioQuality,
  computeAudioQuality,
  MIN_PACKETS_FOR_INTERVAL,
  readAudioStats,
  type AudioStatsSnapshot,
} from '../src/services/audioStats.ts';

/** Relatório no formato do getStats (Map de id para registro). */
function report(...entries: Record<string, unknown>[]): Map<string, Record<string, unknown>> {
  return new Map(entries.map((e, i) => [String(e['id'] ?? `e${i}`), e]));
}

const MIC = {
  id: 'in-mic',
  type: 'inbound-rtp',
  kind: 'audio',
  trackIdentifier: 'mic-track',
  timestamp: 10_000,
  packetsReceived: 500,
  packetsLost: 5,
  jitter: 0.012,
  jitterBufferDelay: 24, // 24 s somados em 480 amostras = 50 ms cada
  jitterBufferEmittedCount: 480,
};

const PAIR = { id: 'pair1', type: 'candidate-pair', state: 'succeeded', nominated: true, currentRoundTripTime: 0.08 };

function snap(over: Partial<AudioStatsSnapshot> = {}): AudioStatsSnapshot {
  return {
    timestamp: 0,
    packetsReceived: 0,
    packetsLost: 0,
    jitterBufferDelay: 0,
    jitterBufferEmittedCount: 0,
    jitterMs: null,
    rttMs: null,
    ...over,
  };
}

test('lê o áudio recebido, o jitter e o RTT do par em uso', () => {
  const s = readAudioStats(report(MIC, PAIR, { id: 'v', type: 'inbound-rtp', kind: 'video', packetsReceived: 9999 }));
  assert.ok(s);
  assert.equal(s.packetsReceived, 500);
  assert.equal(s.packetsLost, 5);
  assert.equal(s.timestamp, 10_000);
  assert.ok(Math.abs((s.jitterMs ?? 0) - 12) < 1e-9);
  assert.ok(Math.abs((s.rttMs ?? 0) - 80) < 1e-9);
});

test('o par apontado pelo transport tem prioridade sobre o nominated', () => {
  const other = { id: 'pair2', type: 'candidate-pair', state: 'succeeded', nominated: true, currentRoundTripTime: 0.3 };
  const transport = { id: 't', type: 'transport', selectedCandidatePairId: 'pair1' };
  const s = readAudioStats(report(MIC, other, PAIR, transport));
  assert.ok(Math.abs((s?.rttMs ?? 0) - 80) < 1e-9);
});

test('filtra pelas tracks do participante (microfone, não o áudio da tela)', () => {
  const screenAudio = { ...MIC, id: 'in-screen', trackIdentifier: 'screen-track', packetsReceived: 9000 };
  assert.equal(readAudioStats(report(MIC, screenAudio), ['mic-track'])?.packetsReceived, 500);
  // Sem filtro, fica com o de mais pacotes.
  assert.equal(readAudioStats(report(MIC, screenAudio))?.packetsReceived, 9000);
  assert.equal(readAudioStats(report(MIC), ['outra']), null);
});

test('sem áudio, sem timestamp ou com lixo: null', () => {
  assert.equal(readAudioStats(report(PAIR)), null);
  assert.equal(readAudioStats(report({ ...MIC, timestamp: undefined })), null);
  assert.equal(readAudioStats([null, 7, 'x', { type: 'inbound-rtp', kind: 'audio', timestamp: 'x' }]), null);
});

test('campos ausentes viram zero ou null; aceita mediaType antigo', () => {
  const s = readAudioStats([{ type: 'inbound-rtp', mediaType: 'audio', timestamp: 1 }]);
  assert.deepEqual(s, snap({ timestamp: 1 }));
});

test('primeira leitura: perda e buffer acumulados, atraso = RTT/2 + buffer', () => {
  const s = readAudioStats(report(MIC, PAIR));
  assert.ok(s);
  const q = computeAudioQuality(s, null);
  assert.ok(Math.abs(q.packetLossPercent - (5 / 505) * 100) < 1e-9);
  assert.ok(Math.abs((q.jitterBufferMs ?? 0) - 50) < 1e-9);
  assert.ok(Math.abs((q.delayMs ?? 0) - 90) < 1e-9); // 80/2 + 50
  assert.equal(q.level, 'good');
});

test('leituras seguintes: perda e buffer do intervalo, não do acumulado', () => {
  const prev = snap({ timestamp: 1000, packetsReceived: 1000, packetsLost: 0, jitterBufferDelay: 50, jitterBufferEmittedCount: 1000, rttMs: 40 });
  // No intervalo: 90 recebidos e 10 perdidos (10%); buffer subiu para 200 ms.
  const cur = snap({ timestamp: 3000, packetsReceived: 1090, packetsLost: 10, jitterBufferDelay: 50 + 20, jitterBufferEmittedCount: 1100, rttMs: 40 });
  const q = computeAudioQuality(cur, prev);
  assert.ok(Math.abs(q.packetLossPercent - 10) < 1e-9);
  assert.ok(Math.abs((q.jitterBufferMs ?? 0) - 200) < 1e-9);
  assert.ok(Math.abs((q.delayMs ?? 0) - 220) < 1e-9);
  assert.equal(q.level, 'poor');
});

test('intervalo com poucos pacotes (DTX em silêncio) usa a perda acumulada', () => {
  const prev = snap({ timestamp: 1000, packetsReceived: 1000, packetsLost: 10 });
  const cur = snap({ timestamp: 3000, packetsReceived: 1004, packetsLost: 12 }); // 2 de 6 no intervalo
  assert.ok(MIN_PACKETS_FOR_INTERVAL > 6);
  const q = computeAudioQuality(cur, prev);
  assert.ok(Math.abs(q.packetLossPercent - (12 / 1016) * 100) < 1e-9);
});

test('contadores que recomeçaram (stream novo) ou leitura fora de ordem: usa o acumulado', () => {
  const prev = snap({ timestamp: 5000, packetsReceived: 5000, packetsLost: 500 });
  const restarted = snap({ timestamp: 6000, packetsReceived: 100, packetsLost: 0 });
  assert.equal(computeAudioQuality(restarted, prev).packetLossPercent, 0);
  const older = snap({ timestamp: 4000, packetsReceived: 6000, packetsLost: 0 });
  assert.equal(computeAudioQuality(older, prev).packetLossPercent, 0);
});

test('packetsLost negativo (duplicados) não gera perda negativa', () => {
  const q = computeAudioQuality(snap({ timestamp: 1, packetsReceived: 100, packetsLost: -3 }), null);
  assert.equal(q.packetLossPercent, 0);
});

test('sem pacotes ainda: nível desconhecido e atraso null', () => {
  const q = computeAudioQuality(snap({ timestamp: 1 }), null);
  assert.equal(q.level, 'unknown');
  assert.equal(q.delayMs, null);
  assert.equal(q.jitterBufferMs, null);
});

test('classificação por perda e atraso', () => {
  assert.equal(classifyAudioQuality(0, 100), 'good');
  assert.equal(classifyAudioQuality(1.9, null), 'good');
  assert.equal(classifyAudioQuality(2, 100), 'fair');
  assert.equal(classifyAudioQuality(0, 150), 'fair');
  assert.equal(classifyAudioQuality(4.9, 299), 'fair');
  assert.equal(classifyAudioQuality(5, 0), 'poor');
  assert.equal(classifyAudioQuality(0, 300), 'poor');
});
