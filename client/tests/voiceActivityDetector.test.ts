// Testes do detector de voz (lógica pura, sem DOM).
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_VAD,
  INITIAL_VAD,
  rmsOf,
  stepVad,
  type VadState,
} from '../src/services/voiceActivityDetector.ts';

const SPEECH = 0.05; // ~ -26 dBFS
const NOISE = 0.006; // ~ -44 dBFS: entre os limiares de desligar e ligar
const SILENCE = 0.0005; // ~ -66 dBFS
const TALKING: VadState = { speaking: true, above: 5, below: 0 };

/** Aplica uma sequência de níveis e devolve o estado `speaking` após cada tick. */
function run(levels: Array<number | null>, start: VadState = INITIAL_VAD): boolean[] {
  let state = start;
  return levels.map((level) => {
    state = stepVad(state, level);
    return state.speaking;
  });
}

function repeat<T>(value: T, times: number): T[] {
  return Array.from({ length: times }, () => value);
}

test('silêncio nunca liga o indicador', () => {
  assert.ok(run(repeat(SILENCE, 50)).every((s) => !s));
});

test('ruído de fundo abaixo do limiar de ligar não liga o indicador', () => {
  assert.ok(run(repeat(NOISE, 50)).every((s) => !s));
});

test('transiente de um tick (clique de teclado) não liga o indicador', () => {
  assert.ok(run([SILENCE, SPEECH, SILENCE, SILENCE, SPEECH, SILENCE]).every((s) => !s));
});

test('ruído oscilando em torno do limiar não pisca o indicador', () => {
  const flicker = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 0.012 : 0.003));
  assert.ok(run(flicker).every((s) => !s));
});

test('fala contínua liga exatamente após attackTicks', () => {
  const out = run(repeat(SPEECH, DEFAULT_VAD.attackTicks + 3));
  assert.ok(out.slice(0, DEFAULT_VAD.attackTicks - 1).every((s) => !s));
  assert.ok(out.slice(DEFAULT_VAD.attackTicks - 1).every(Boolean));
});

test('pausas curtas entre palavras mantêm o indicador ligado', () => {
  const pause = repeat(SILENCE, DEFAULT_VAD.releaseTicks - 1);
  assert.ok(run([...pause, SPEECH, ...pause, SPEECH], TALKING).every(Boolean));
});

test('silêncio além do release desliga o indicador', () => {
  const out = run(repeat(SILENCE, DEFAULT_VAD.releaseTicks), TALKING);
  assert.ok(out.slice(0, -1).every(Boolean));
  assert.equal(out.at(-1), false);
});

test('nível entre os limiares mantém quem já está falando (histerese)', () => {
  assert.ok(run(repeat(NOISE, 30), TALKING).every(Boolean));
});

test('microfone desligado (nível null) desliga na hora, sem esperar o release', () => {
  assert.deepEqual(stepVad(TALKING, null), INITIAL_VAD);
});

test('microfone desligado não liga mesmo intercalado com fala', () => {
  assert.ok(run([SPEECH, null, SPEECH, null, SPEECH]).every((s) => !s));
});

test('stepVad não muta o estado recebido', () => {
  const start: VadState = { speaking: false, above: 0, below: 0 };
  stepVad(start, SPEECH);
  assert.deepEqual(start, { speaking: false, above: 0, below: 0 });
});

test('rmsOf calcula a raiz da média dos quadrados', () => {
  assert.equal(rmsOf(new Float32Array(0)), 0);
  assert.equal(rmsOf(new Float32Array([0, 0, 0])), 0);
  assert.ok(Math.abs(rmsOf(new Float32Array([0.5, -0.5, 0.5, -0.5])) - 0.5) < 1e-6);
  // Seno de amplitude 1: RMS = 1/√2.
  const sine = Float32Array.from({ length: 4800 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / 48000));
  assert.ok(Math.abs(rmsOf(sine) - Math.SQRT1_2) < 1e-3);
});
