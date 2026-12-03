// Redução da foto antes do envio (T32): o servidor recusa acima de 2048×2048.
// Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AVATAR_MAX_DIMENSION, fitWithin } from '../src/lib/avatar.ts';

test('o limite é 2048, igual ao servidor', () => {
  assert.equal(AVATAR_MAX_DIMENSION, 2048);
});

test('foto que já cabe vai como está (inclusive exatamente 2048)', () => {
  assert.deepEqual(fitWithin({ width: 800, height: 600 }), { width: 800, height: 600, resized: false });
  assert.deepEqual(fitWithin({ width: 2048, height: 2048 }), { width: 2048, height: 2048, resized: false });
  assert.deepEqual(fitWithin({ width: 2048, height: 1 }), { width: 2048, height: 1, resized: false });
});

test('2049 já é reduzido', () => {
  const r = fitWithin({ width: 2049, height: 1000 });
  assert.equal(r.resized, true);
  assert.equal(r.width, 2048);
  assert.ok(r.height <= 2048);
});

test('foto de celular (4032×3024) cai para 2048×1536, mantendo a proporção', () => {
  assert.deepEqual(fitWithin({ width: 4032, height: 3024 }), { width: 2048, height: 1536, resized: true });
  assert.deepEqual(fitWithin({ width: 3024, height: 4032 }), { width: 1536, height: 2048, resized: true });
});

test('panorama extremo nunca fica com 0 px', () => {
  const r = fitWithin({ width: 100_000, height: 10 });
  assert.equal(r.width, 2048);
  assert.equal(r.height, 1);
});

test('nunca amplia e respeita um limite menor', () => {
  assert.deepEqual(fitWithin({ width: 300, height: 200 }, 256), { width: 256, height: 171, resized: true });
  assert.deepEqual(fitWithin({ width: 10, height: 10 }, 256), { width: 10, height: 10, resized: false });
});

test('medidas inválidas voltam sem redução (o servidor decide)', () => {
  for (const size of [
    { width: 0, height: 100 },
    { width: -5, height: 100 },
    { width: Number.NaN, height: 100 },
    { width: Number.POSITIVE_INFINITY, height: 100 },
  ]) {
    assert.equal(fitWithin(size).resized, false, JSON.stringify(size));
  }
});
