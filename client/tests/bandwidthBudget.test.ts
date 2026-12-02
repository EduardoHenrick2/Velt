// Testes do orçamento de banda de vídeo por peer (lógica pura).
// Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_VIDEO_BITRATE, videoBitrateForPeers } from '../src/services/bandwidthBudget.ts';

test('1 peer remoto mantém 8 Mbps', () => {
  assert.equal(videoBitrateForPeers(1), 8_000_000);
  assert.equal(videoBitrateForPeers(1), MAX_VIDEO_BITRATE);
});

test('0 peers (sala vazia) não reduz o teto', () => {
  assert.equal(videoBitrateForPeers(0), MAX_VIDEO_BITRATE);
});

test('2 e 3 peers usam 4,5 Mbps', () => {
  assert.equal(videoBitrateForPeers(2), 4_500_000);
  assert.equal(videoBitrateForPeers(3), 4_500_000);
});

test('4 ou mais peers usam 2,5 Mbps', () => {
  assert.equal(videoBitrateForPeers(4), 2_500_000);
  assert.equal(videoBitrateForPeers(5), 2_500_000);
});

test('o upload total da sala fica abaixo de 14 Mbps de vídeo da câmera', () => {
  for (let peers = 2; peers <= 5; peers++) {
    assert.ok(videoBitrateForPeers(peers) * peers <= 14_000_000, `${peers} peers`);
  }
});