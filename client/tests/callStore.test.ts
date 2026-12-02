// Estado da troca de canal (store global da chamada).
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { useVeltCallStore } from '../src/store/useVeltCallStore.ts';

beforeEach(() => {
  useVeltCallStore.setState({ transition: null, lastSwitchMs: null });
});

test('começa sem troca e sem medição', () => {
  const { transition, lastSwitchMs } = useVeltCallStore.getState();
  assert.equal(transition, null);
  assert.equal(lastSwitchMs, null);
});

test('a troca guarda o destino e mede a duração ao terminar', () => {
  const store = useVeltCallStore.getState();
  store.beginTransition('canal-2', 'Sala de voz 2', 1_000);
  assert.deepEqual(useVeltCallStore.getState().transition, {
    channelId: 'canal-2',
    channelName: 'Sala de voz 2',
    startedAt: 1_000,
  });

  assert.equal(store.endTransition(1_420), 420);
  assert.equal(useVeltCallStore.getState().transition, null);
  assert.equal(useVeltCallStore.getState().lastSwitchMs, 420);
});

test('terminar sem troca em andamento não muda nada', () => {
  useVeltCallStore.setState({ lastSwitchMs: 300 });
  assert.equal(useVeltCallStore.getState().endTransition(5_000), null);
  assert.equal(useVeltCallStore.getState().lastSwitchMs, 300);
});

test('uma troca nova substitui a anterior (cliques em sequência)', () => {
  const store = useVeltCallStore.getState();
  store.beginTransition('b', 'B', 100);
  store.beginTransition('c', 'C', 150);
  assert.equal(useVeltCallStore.getState().transition?.channelId, 'c');
  assert.equal(store.endTransition(400), 250); // conta desde o último clique
});

test('reset (fim da chamada) descarta a troca pendente mas guarda a última medição', () => {
  const store = useVeltCallStore.getState();
  store.beginTransition('b', 'B', 0);
  store.endTransition(200);
  store.beginTransition('c', 'C', 300);
  store.reset();
  assert.equal(useVeltCallStore.getState().transition, null);
  assert.equal(useVeltCallStore.getState().lastSwitchMs, 200);
});
