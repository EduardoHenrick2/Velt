// Destaque de quem está falando (T29): histerese, silêncio, empate e você mesmo.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  INITIAL_SPEAKER_STATE,
  MIN_SPEAK_MS,
  MIN_SWITCH_MS,
  nextActiveSpeaker,
  type ActiveSpeakerState,
} from '../src/services/activeSpeaker.ts';

const PEOPLE = ['eu', 'ana', 'bia', 'caio'];

/** Roda a regra em passos de 250 ms, com `speaking` em cada instante. */
function run(
  timeline: Array<{ from: number; to: number; speaking: string[] }>,
  start: ActiveSpeakerState = INITIAL_SPEAKER_STATE,
): { state: ActiveSpeakerState; switches: Array<{ at: number; to: string | null }> } {
  let state = start;
  const switches: Array<{ at: number; to: string | null }> = [];
  for (const span of timeline) {
    for (let now = span.from; now <= span.to; now += 250) {
      const next = nextActiveSpeaker(state, { speaking: new Set(span.speaking), participants: PEOPLE, selfId: 'eu', now });
      if (next.featured !== state.featured) switches.push({ at: now, to: next.featured });
      state = next;
    }
  }
  return { state, switches };
}

test('só vira destaque depois de falar 1,5 s sem parar', () => {
  const { switches } = run([{ from: 0, to: 2_000, speaking: ['ana'] }]);
  assert.deepEqual(switches, [{ at: MIN_SPEAK_MS, to: 'ana' }]);
});

test('fala curta (tosse, "ok") não vira destaque', () => {
  const { state } = run([
    { from: 0, to: 1_000, speaking: ['ana'] },
    { from: 1_250, to: 3_000, speaking: [] },
  ]);
  assert.equal(state.featured, null);
});

test('silêncio não tira o último falante do destaque', () => {
  const { state } = run([
    { from: 0, to: 2_000, speaking: ['ana'] },
    { from: 2_250, to: 20_000, speaking: [] },
  ]);
  assert.equal(state.featured, 'ana');
});

test('histerese: outra pessoa só assume 3 s depois da última troca', () => {
  const { switches } = run([
    { from: 0, to: 1_500, speaking: ['ana'] }, // ana vira destaque em 1500
    { from: 1_750, to: 8_000, speaking: ['bia'] }, // bia fala 1,5 s em 3250, mas a troca só pode em 4500
  ]);
  assert.deepEqual(switches, [
    { at: 1_500, to: 'ana' },
    { at: 1_500 + MIN_SWITCH_MS, to: 'bia' },
  ]);
});

test('conversa rápida alternada não fica piscando', () => {
  const timeline = [];
  for (let t = 0; t < 12_000; t += 1_000) {
    timeline.push({ from: t, to: t + 750, speaking: [t % 2000 === 0 ? 'ana' : 'bia'] });
  }
  const { switches } = run(timeline);
  assert.equal(switches.length, 0, 'ninguém fala 1,5 s seguidos');
});

test('empate: fica quem já está em destaque; sem destaque, vale a ordem da tela', () => {
  const both = run([{ from: 0, to: 2_000, speaking: ['bia', 'ana'] }]);
  assert.equal(both.state.featured, 'ana', 'ana vem antes de bia na tela');

  const keep = run([{ from: 0, to: 10_000, speaking: ['ana', 'bia'] }]);
  assert.deepEqual(keep.switches.map((s) => s.to), ['ana']);
});

test('quem fala há mais tempo vence', () => {
  const { state } = run([
    { from: 0, to: 500, speaking: ['caio'] },
    { from: 750, to: 3_000, speaking: ['caio', 'ana'] },
  ]);
  assert.equal(state.featured, 'caio');
});

test('você mesmo nunca vira destaque', () => {
  const { state, switches } = run([{ from: 0, to: 10_000, speaking: ['eu'] }]);
  assert.equal(state.featured, null);
  assert.deepEqual(switches, []);
});

test('quem saiu da sala deixa o destaque na hora', () => {
  let { state } = run([{ from: 0, to: 2_000, speaking: ['ana'] }]);
  state = nextActiveSpeaker(state, { speaking: new Set(), participants: ['eu', 'bia'], selfId: 'eu', now: 2_250 });
  assert.equal(state.featured, null);
});
