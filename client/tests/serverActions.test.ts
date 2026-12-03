// Menu do servidor e exclusão (T6): permissões, confirmação e fim da chamada.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  callEndsOnServerDelete,
  callServerGone,
  canConfirmDelete,
  canDeleteServer,
  deleteOutcome,
  serverMenuItems,
} from '../src/lib/serverActions.ts';

test('só o dono pode excluir', () => {
  assert.equal(canDeleteServer({ role: 'owner' }), true);
  assert.equal(canDeleteServer({ role: 'admin' }), false);
  assert.equal(canDeleteServer({ role: 'member' }), false);
});

test('itens do menu: convidar se pode, excluir só para o dono e por último', () => {
  assert.deepEqual(serverMenuItems({ role: 'owner' }, true), ['invite', 'delete']);
  assert.deepEqual(serverMenuItems({ role: 'owner' }, false), ['delete']);
  assert.deepEqual(serverMenuItems({ role: 'admin' }, true), ['invite']);
  assert.deepEqual(serverMenuItems({ role: 'member' }, false), []);
});

test('confirmação exige o nome exato', () => {
  assert.equal(canConfirmDelete('Meu servidor', 'Meu servidor'), true);
  assert.equal(canConfirmDelete('  Meu servidor  ', 'Meu servidor'), true, 'espaços nas pontas aceitos');
  assert.equal(canConfirmDelete('meu servidor', 'Meu servidor'), false, 'caixa diferente recusada');
  assert.equal(canConfirmDelete('Meu', 'Meu servidor'), false);
  assert.equal(canConfirmDelete('', 'Meu servidor'), false);
  assert.equal(canConfirmDelete('', '   '), false, 'nome vazio nunca confirma');
});

test('chamada termina se o servidor da sessão foi excluído', () => {
  assert.equal(callEndsOnServerDelete({ serverId: 's1' }, 's1'), true);
});

test('chamada continua se outro servidor foi excluído (ou sem chamada)', () => {
  assert.equal(callEndsOnServerDelete({ serverId: 's1' }, 's2'), false);
  assert.equal(callEndsOnServerDelete(null, 's1'), false);
});

test('chamada termina se o servidor da sessão sumiu da lista recarregada', () => {
  assert.equal(callServerGone({ serverId: 's1' }, [{ id: 's2' }]), true);
  assert.equal(callServerGone({ serverId: 's1' }, [{ id: 's1' }, { id: 's2' }]), false);
  assert.equal(callServerGone({ serverId: 's1' }, undefined), false, 'lista não carregada: não decide');
  assert.equal(callServerGone(null, []), false);
});

test('resultado da exclusão: 404 conta como excluído, 403 é falta de permissão', () => {
  assert.equal(deleteOutcome(null), 'deleted');
  assert.equal(deleteOutcome({ status: 404 }), 'deleted');
  assert.equal(deleteOutcome({ status: 403 }), 'forbidden');
  assert.equal(deleteOutcome({ status: 500 }), 'failed');
  assert.equal(deleteOutcome(new Error('rede')), 'failed');
});
