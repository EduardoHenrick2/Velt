// Seção "Salas temporárias" do hub (T13): some quando não há nada para mostrar.
// Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextRoomAction, shouldShowTemporaryRooms } from '../src/lib/hubSections.ts';

const base = { activeCount: 0, spawnOpen: false, showArchived: false, archivedCount: 0 };

test('0 ativas e nada aberto: seção não aparece', () => {
  assert.equal(shouldShowTemporaryRooms(base), false);
});

test('com sala ativa: seção aparece', () => {
  assert.equal(shouldShowTemporaryRooms({ ...base, activeCount: 1 }), true);
});

test('formulário de criação aberto (pelo botão discreto): seção aparece', () => {
  assert.equal(shouldShowTemporaryRooms({ ...base, spawnOpen: true }), true);
});

test('arquivadas abertas com itens: seção aparece para poder restaurar', () => {
  assert.equal(shouldShowTemporaryRooms({ ...base, showArchived: true, archivedCount: 2 }), true);
});

test('arquivadas "abertas" mas vazias: não aparece', () => {
  assert.equal(shouldShowTemporaryRooms({ ...base, showArchived: true, archivedCount: 0 }), false);
});

test('só existir arquivada não basta para mostrar a seção', () => {
  assert.equal(shouldShowTemporaryRooms({ ...base, archivedCount: 3 }), false);
});

test('sala temporária: "Participar" entra no tópico; de novo, sai', () => {
  assert.equal(contextRoomAction([], 'u-eu'), 'join');
  assert.equal(contextRoomAction(['u-ana'], 'u-eu'), 'join');
  assert.equal(contextRoomAction(['u-ana', 'u-eu'], 'u-eu'), 'leave');
});
