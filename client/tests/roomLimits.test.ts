// Limite de pessoas por sala: o cliente espelha o servidor.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DIRECT_CALL_COMFORT_LIMIT,
  MAX_ROOM_USERS,
  isRoomFull,
  shouldShowLargeCallNotice,
} from '../src/services/roomLimits.ts';

test('MAX_ROOM_USERS é igual ao MaxRoomUsers do servidor (fonte de verdade)', () => {
  const goSource = readFileSync(new URL('../../server/internal/models/types.go', import.meta.url), 'utf8');
  const match = /MaxRoomUsers\s*=\s*(\d+)/.exec(goSource);
  assert.ok(match, 'MaxRoomUsers não encontrado em server/internal/models/types.go');
  assert.equal(MAX_ROOM_USERS, Number(match[1]));
});

test('isRoomFull só a partir do limite', () => {
  assert.equal(isRoomFull(0), false);
  assert.equal(isRoomFull(MAX_ROOM_USERS - 1), false);
  assert.equal(isRoomFull(MAX_ROOM_USERS), true);
  assert.equal(isRoomFull(MAX_ROOM_USERS + 1), true);
});

test('aviso de chamada grande: acima de 4 pessoas, uma vez só, sem bloquear', () => {
  assert.equal(DIRECT_CALL_COMFORT_LIMIT, 4);
  assert.ok(DIRECT_CALL_COMFORT_LIMIT < MAX_ROOM_USERS);
  assert.equal(shouldShowLargeCallNotice(4, false), false);
  assert.equal(shouldShowLargeCallNotice(5, false), true);
  assert.equal(shouldShowLargeCallNotice(6, true), false, 'já mostrado nesta chamada');
});
