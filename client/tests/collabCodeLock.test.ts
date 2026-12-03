// Trava de edição do Código ao vivo (T36): conflitos, fora de ordem, duplicadas, saída.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  FREE_LOCK,
  LOCK_GRACE_MS,
  LOCK_IDLE_MS,
  applyCodeEdit,
  applyLockMessage,
  canEdit,
  lockHolder,
  releaseOnLeave,
  resyncDone,
  type LockMessage,
} from '../src/services/collabCodeLock.ts';

const acquire = (userId: string, seq: number, acquiredAt: number): LockMessage => ({
  action: 'acquire',
  userId,
  name: userId.toUpperCase(),
  seq,
  acquiredAt,
});
const release = (userId: string, seq: number): LockMessage => ({ action: 'release', userId, name: userId, seq, acquiredAt: 0 });

test('trava livre: quem pega edita, os outros não', () => {
  const lock = applyLockMessage(FREE_LOCK, acquire('ana', 1, 100), 1_000, 'eu');
  assert.deepEqual(lockHolder(lock, 1_000), { id: 'ana', name: 'ANA' });
  assert.equal(canEdit(lock, 'ana', 1_000), true);
  assert.equal(canEdit(lock, 'bia', 1_000), false);
});

test('duas pessoas pegando ao mesmo tempo: todos os lados chegam ao mesmo dono', () => {
  const a = acquire('ana', 1, 500);
  const b = acquire('bia', 1, 480); // bia pegou antes (relógio dela)
  // Lado da Ana: ela pega e depois chega a da Bia.
  const ladoAna = applyLockMessage(applyLockMessage(FREE_LOCK, a, 1_000, 'ana'), b, 1_050, 'ana');
  // Lado da Bia: o contrário.
  const ladoBia = applyLockMessage(applyLockMessage(FREE_LOCK, b, 1_000, 'bia'), a, 1_050, 'bia');
  // Lado do Caio: ordem qualquer.
  const ladoCaio = applyLockMessage(applyLockMessage(FREE_LOCK, a, 1_000, 'caio'), b, 1_010, 'caio');
  for (const lock of [ladoAna, ladoBia, ladoCaio]) assert.equal(lockHolder(lock, 1_100)?.id, 'bia');
  // Quem venceu reenvia o código inteiro (Bia, no lado dela).
  assert.equal(ladoBia.resyncNeeded, true);
  assert.equal(ladoAna.resyncNeeded, false);
  assert.equal(resyncDone(ladoBia).resyncNeeded, false);
});

test('empate no horário: vence o menor userId', () => {
  const lock = applyLockMessage(applyLockMessage(FREE_LOCK, acquire('bia', 1, 500), 1_000, 'x'), acquire('ana', 1, 500), 1_000, 'x');
  assert.equal(lock.holderId, 'ana');
});

test('mensagens duplicadas ou fora de ordem do mesmo usuário são ignoradas', () => {
  let lock = applyLockMessage(FREE_LOCK, acquire('ana', 1, 100), 1_000, 'eu');
  lock = applyLockMessage(lock, release('ana', 2), 1_100, 'eu');
  assert.equal(lockHolder(lock, 1_100), null);
  // O "acquire" antigo chega de novo (duplicado/atrasado): não pega a trava.
  const again = applyLockMessage(lock, acquire('ana', 1, 100), 1_200, 'eu');
  assert.equal(again, lock);
  assert.equal(lockHolder(again, 1_200), null);
});

test('soltar de quem não tem a trava não muda o dono', () => {
  let lock = applyLockMessage(FREE_LOCK, acquire('ana', 1, 100), 1_000, 'eu');
  lock = applyLockMessage(lock, release('bia', 1), 1_100, 'eu');
  assert.equal(lock.holderId, 'ana');
});

test('edição de quem não tem a trava é recusada; com a trava livre, a edição pega a trava (cliente antigo)', () => {
  let lock = applyLockMessage(FREE_LOCK, acquire('ana', 1, 100), 1_000, 'eu');
  assert.equal(applyCodeEdit(lock, 'bia', 'Bia', 1_500).accept, false);
  const own = applyCodeEdit(lock, 'ana', 'Ana', 1_500);
  assert.equal(own.accept, true);
  assert.equal(own.lock.lastActivity, 1_500, 'renova a atividade');

  const implicit = applyCodeEdit(FREE_LOCK, 'caio', 'Caio', 2_000);
  assert.equal(implicit.accept, true);
  assert.equal(implicit.lock.holderId, 'caio');
  lock = implicit.lock;
  assert.equal(applyCodeEdit(lock, 'ana', 'Ana', 2_100).accept, false);
});

test('inatividade: a trava vence sozinha (com folga)', () => {
  const lock = applyLockMessage(FREE_LOCK, acquire('ana', 1, 100), 1_000, 'eu');
  assert.equal(lockHolder(lock, 1_000 + LOCK_IDLE_MS + LOCK_GRACE_MS)?.id, 'ana');
  assert.equal(lockHolder(lock, 1_000 + LOCK_IDLE_MS + LOCK_GRACE_MS + 1), null);
  assert.equal(canEdit(lock, 'bia', 1_000 + LOCK_IDLE_MS + LOCK_GRACE_MS + 1), true);
  // Depois de vencida, outra pessoa pega sem conflito.
  const next = applyLockMessage(lock, acquire('bia', 1, 99_999), 1_000 + LOCK_IDLE_MS + LOCK_GRACE_MS + 5, 'eu');
  assert.equal(next.holderId, 'bia');
});

test('quem sai da sala com a trava a solta na hora', () => {
  const lock = applyLockMessage(FREE_LOCK, acquire('ana', 1, 100), 1_000, 'eu');
  assert.equal(releaseOnLeave(lock, 'bia'), lock);
  assert.equal(lockHolder(releaseOnLeave(lock, 'ana'), 1_001), null);
});
