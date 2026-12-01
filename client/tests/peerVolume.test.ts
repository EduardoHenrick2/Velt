// Testes do volume por participante (lógica pura, sem DOM).
// Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_PREF,
  clampVolume,
  formatPercent,
  isDefaultPref,
  playbackPlan,
  prefKey,
  sanitizePrefs,
  withReset,
  withToggledMute,
  withVolume,
  type PeerAudioPrefs,
} from '../src/services/peerVolume.ts';

test('clampVolume limita a 0..2 e arredonda em passos de 5%', () => {
  assert.equal(clampVolume(-1), 0);
  assert.equal(clampVolume(0), 0);
  assert.equal(clampVolume(1), 1);
  assert.equal(clampVolume(2), 2);
  assert.equal(clampVolume(3.7), 2);
  assert.equal(clampVolume(1.234), 1.25);
  assert.equal(clampVolume(0.33), 0.35);
});

test('clampVolume trata valores inválidos como o padrão (100%)', () => {
  assert.equal(clampVolume(Number.NaN), 1);
  assert.equal(clampVolume(Number.POSITIVE_INFINITY), 1);
});

test('prefKey ignora espaços nas pontas e maiúsculas, mas mantém acentos', () => {
  assert.equal(prefKey('  Ana '), prefKey('ana'));
  assert.notEqual(prefKey('Ána'), prefKey('Ana'));
  // Mesma letra em formas Unicode diferentes (NFD x NFC) = mesma pessoa.
  assert.equal(prefKey('Ána'), prefKey('Ána'));
});

test('playbackPlan: até 100% usa só o volume do elemento (sem processamento)', () => {
  assert.deepEqual(playbackPlan({ volume: 1, muted: false }), { elementVolume: 1, elementMuted: false, boostGain: null });
  assert.deepEqual(playbackPlan({ volume: 0.5, muted: false }), { elementVolume: 0.5, elementMuted: false, boostGain: null });
});

test('playbackPlan: volume zero e silenciado não tocam nada e não criam ganho', () => {
  for (const pref of [{ volume: 0, muted: false }, { volume: 1, muted: true }, { volume: 1.8, muted: true }]) {
    const plan = playbackPlan(pref);
    assert.equal(plan.elementMuted, true);
    assert.equal(plan.boostGain, null);
  }
});

test('playbackPlan: acima de 100% silencia o elemento e usa ganho', () => {
  assert.deepEqual(playbackPlan({ volume: 1.5, muted: false }), { elementVolume: 1, elementMuted: true, boostGain: 1.5 });
  assert.deepEqual(playbackPlan({ volume: 2, muted: false }), { elementVolume: 1, elementMuted: true, boostGain: 2 });
});

test('formatPercent', () => {
  assert.equal(formatPercent(0), '0%');
  assert.equal(formatPercent(1), '100%');
  assert.equal(formatPercent(1.55), '155%');
  assert.equal(formatPercent(2), '200%');
});

test('isDefaultPref', () => {
  assert.equal(isDefaultPref(DEFAULT_PREF), true);
  assert.equal(isDefaultPref({ volume: 1, muted: true }), false);
  assert.equal(isDefaultPref({ volume: 0.9, muted: false }), false);
});

test('withVolume altera só o participante pedido', () => {
  const start: PeerAudioPrefs = { bia: { volume: 0.4, muted: false } };
  const next = withVolume(start, 'Ana', 1.5);
  assert.deepEqual(next.ana, { volume: 1.5, muted: false });
  assert.deepEqual(next.bia, { volume: 0.4, muted: false });
  assert.deepEqual(start, { bia: { volume: 0.4, muted: false } }, 'não muta o objeto anterior');
});

test('withVolume acima de zero reativa quem estava silenciado; zero mantém silenciado', () => {
  const muted: PeerAudioPrefs = { ana: { volume: 0.8, muted: true } };
  assert.deepEqual(withVolume(muted, 'ana', 1.2).ana, { volume: 1.2, muted: false });
  assert.deepEqual(withVolume(muted, 'ana', 0).ana, { volume: 0, muted: true });
});

test('withVolume de volta para 100% sem mute remove a entrada (armazenamento enxuto)', () => {
  const next = withVolume({ ana: { volume: 0.5, muted: false } }, 'ana', 1);
  assert.equal('ana' in next, false);
});

test('withToggledMute silencia e restaura mantendo o volume escolhido', () => {
  const a = withToggledMute({}, 'Ana');
  assert.deepEqual(a.ana, { volume: 1, muted: true });
  const b = withToggledMute(withVolume(a, 'ana', 0.6), 'ana');
  assert.deepEqual(b.ana, { volume: 0.6, muted: true });
  const c = withToggledMute(b, 'ana');
  assert.deepEqual(c.ana, { volume: 0.6, muted: false });
});

test('reativar alguém silenciado com volume 0 volta para 100% (senão continuaria mudo)', () => {
  const start: PeerAudioPrefs = { ana: { volume: 0, muted: true } };
  assert.equal('ana' in withToggledMute(start, 'ana'), false);
});

test('withReset volta ao padrão (100%, não silenciado) só para aquele participante', () => {
  const start: PeerAudioPrefs = { ana: { volume: 1.7, muted: true }, bia: { volume: 0.2, muted: false } };
  const next = withReset(start, ' ANA ');
  assert.equal('ana' in next, false);
  assert.deepEqual(next.bia, { volume: 0.2, muted: false });
});

test('sanitizePrefs descarta dados corrompidos do armazenamento local', () => {
  assert.deepEqual(sanitizePrefs(null), {});
  assert.deepEqual(sanitizePrefs('x'), {});
  assert.deepEqual(sanitizePrefs([1, 2]), {});
  assert.deepEqual(
    sanitizePrefs({
      ana: { volume: 1.5, muted: false },
      bia: { volume: 9, muted: true },
      caio: { volume: 'alto', muted: false },
      duda: 'nada',
      eli: { volume: 1, muted: false },
      '': { volume: 0.5, muted: false },
    }),
    { ana: { volume: 1.5, muted: false }, bia: { volume: 2, muted: true } },
  );
});
