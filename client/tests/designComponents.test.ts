// Testes da lógica dos componentes-base v4 (Avatar, TextField). Sem DOM.
// Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { joinIds } from '../src/lib/a11y.ts';
import { avatarColorIndex, initialsFor } from '../src/lib/avatar.ts';

test('initialsFor segue os exemplos do mockup v4', () => {
  assert.equal(initialsFor('Ana'), 'AN');
  assert.equal(initialsFor('Servidor 1'), 'S1');
  assert.equal(initialsFor('Dunardo12'), 'DU');
  assert.equal(initialsFor('dunardo13'), 'DU');
});

test('initialsFor: espaços, @, vazio, acentos e emoji', () => {
  assert.equal(initialsFor('  ana   beatriz  souza '), 'AB');
  assert.equal(initialsFor('@dunardo12'), 'DU');
  assert.equal(initialsFor(''), '?');
  assert.equal(initialsFor('   '), '?');
  assert.equal(initialsFor('Ícaro'), 'ÍC');
  assert.equal(initialsFor('é'), 'É');
  assert.equal(initialsFor('🎮 Jogatina'), '🎮J', 'não parte o par substituto do emoji');
});

test('avatarColorIndex é estável, ignora caixa e fica no intervalo', () => {
  const a = avatarColorIndex('Ana', 5);
  assert.equal(avatarColorIndex('ana', 5), a);
  assert.equal(avatarColorIndex('  ANA ', 5), a);
  for (const name of ['Ana', 'Bruno', 'Carla', 'Diego', 'Eva', '', '🎮']) {
    const i = avatarColorIndex(name, 5);
    assert.ok(Number.isInteger(i) && i >= 0 && i < 5, `${name} → ${i}`);
  }
  assert.throws(() => avatarColorIndex('Ana', 0), RangeError);
});

test('avatarColorIndex espalha nomes diferentes por mais de uma cor', () => {
  const names = ['Ana', 'Bruno', 'Carla', 'Diego', 'Eva', 'Fábio', 'Gabi', 'Hugo', 'Iara', 'João'];
  const used = new Set(names.map((n) => avatarColorIndex(n, 5)));
  assert.ok(used.size >= 3, `só ${used.size} cores para 10 nomes`);
});

test('joinIds junta só os ids presentes e some com o atributo quando vazio', () => {
  assert.equal(joinIds('a-hint', 'a-error'), 'a-hint a-error');
  assert.equal(joinIds(undefined, 'a-error'), 'a-error');
  assert.equal(joinIds('a-hint', false, null, ''), 'a-hint');
  assert.equal(joinIds(), undefined);
  assert.equal(joinIds(false, undefined, '  '), undefined);
});
