// Ocupação das salas de voz (fonte única dos contadores fora da chamada).
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { occupantsFor, toRoomPreviews, totalInVoice, type VoiceStateMap } from '../src/lib/voiceOccupancy.ts';

const ana = { userId: 'u-ana', username: 'Ana', avatarUrl: null };
const bia = { userId: 'u-bia', username: 'Bia', avatarUrl: 'https://x/bia.png' };
const caio = { userId: 'u-caio', username: 'Caio' };
const eu = { userId: 'u-eu', username: 'Eu', avatarUrl: null };

test('sala com 3 pessoas mostra 3 para quem está fora', () => {
  const state: VoiceStateMap = new Map([['sala-1', [ana, bia, caio]]]);
  assert.equal(occupantsFor(state, 'sala-1', { ...eu, channelId: null }).length, 3);
  assert.equal(occupantsFor(state, 'sala-1', null).length, 3);
});

test('inclui você enquanto o evento não chega, sem duplicar quando chega', () => {
  const self = { ...eu, channelId: 'sala-1' };
  const before: VoiceStateMap = new Map([['sala-1', [ana]]]);
  assert.deepEqual(
    occupantsFor(before, 'sala-1', self).map((p) => p.userId),
    ['u-eu', 'u-ana'],
  );
  const after: VoiceStateMap = new Map([['sala-1', [ana, eu]]]);
  assert.deepEqual(
    occupantsFor(after, 'sala-1', self).map((p) => p.userId),
    ['u-eu', 'u-ana'],
  );
});

test('não te mostra numa sala que você deixou (servidor ainda não avisou)', () => {
  const state: VoiceStateMap = new Map([['sala-1', [eu, ana]]]);
  assert.deepEqual(
    occupantsFor(state, 'sala-1', { ...eu, channelId: null }).map((p) => p.userId),
    ['u-ana'],
  );
  // Trocou para outra sala: some da antiga e aparece na nova.
  const moved = { ...eu, channelId: 'sala-2' };
  assert.equal(occupantsFor(state, 'sala-1', moved).length, 1);
  assert.equal(occupantsFor(state, 'sala-2', moved).length, 1);
});

test('sala sem entrada no voice_state = 0', () => {
  assert.equal(occupantsFor(new Map(), 'vazia', { ...eu, channelId: null }).length, 0);
});

test('soma das salas do servidor', () => {
  const state: VoiceStateMap = new Map([
    ['sala-1', [ana, bia]],
    ['sala-2', [caio]],
  ]);
  assert.equal(totalInVoice(state, ['sala-1', 'sala-2', 'sala-3'], { ...eu, channelId: 'sala-3' }), 4);
  assert.equal(totalInVoice(state, [], null), 0);
});

test('prévias dos cards pegam a foto da lista de membros', () => {
  const previews = toRoomPreviews([ana, bia, caio], [{ userId: 'u-ana', avatarUrl: 'https://x/ana.png' }]);
  assert.deepEqual(previews, [
    { name: 'Ana', avatarUrl: 'https://x/ana.png' },
    { name: 'Bia', avatarUrl: 'https://x/bia.png' },
    { name: 'Caio', avatarUrl: null },
  ]);
});
