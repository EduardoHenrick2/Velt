// Palco da chamada: trocar grade ↔ destaque ↔ tela não muda a lista de tiles (T29).
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SPOTLIGHT_MIN_PARTICIPANTS, stageLayout } from '../src/lib/stageLayout.ts';

const IDS = ['eu', 'ana', 'bia', 'caio'];
const ids = (layout: ReturnType<typeof stageLayout>) => layout.tiles.map((t) => t.userId);

test('a lista de tiles é a mesma, na mesma ordem, em todos os modos', () => {
  const grid = stageLayout({ participantIds: IDS, featuredSpeaker: null, hasScreen: false });
  const spot = stageLayout({ participantIds: IDS, featuredSpeaker: 'bia', hasScreen: false });
  const spot2 = stageLayout({ participantIds: IDS, featuredSpeaker: 'caio', hasScreen: false });
  const screen = stageLayout({ participantIds: IDS, featuredSpeaker: 'bia', hasScreen: true });
  for (const layout of [grid, spot, spot2, screen]) assert.deepEqual(ids(layout), IDS);
});

test('destaque: só o falante fica grande, o resto na faixa', () => {
  const layout = stageLayout({ participantIds: IDS, featuredSpeaker: 'bia', hasScreen: false });
  assert.equal(layout.mode, 'spotlight');
  assert.deepEqual(
    layout.tiles.map((t) => t.size),
    ['thumb', 'thumb', 'main', 'thumb'],
  );
});

test('sem falante, com poucas pessoas ou falante que saiu: grade normal', () => {
  assert.equal(stageLayout({ participantIds: IDS, featuredSpeaker: null, hasScreen: false }).mode, 'grid');
  assert.equal(
    stageLayout({ participantIds: IDS.slice(0, SPOTLIGHT_MIN_PARTICIPANTS - 1), featuredSpeaker: 'ana', hasScreen: false }).mode,
    'grid',
  );
  assert.equal(stageLayout({ participantIds: IDS, featuredSpeaker: 'saiu', hasScreen: false }).mode, 'grid');
});

test('tela compartilhada: tiles ficam montados, fora de vista (o áudio continua)', () => {
  const layout = stageLayout({ participantIds: IDS, featuredSpeaker: 'bia', hasScreen: true });
  assert.equal(layout.mode, 'screen');
  assert.ok(layout.tiles.every((t) => t.size === 'hidden'));
});
