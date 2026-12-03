// Estado da troca de canal (store global da chamada).
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_CONNECTION, useVeltCallStore } from '../src/store/useVeltCallStore.ts';

beforeEach(() => {
  useVeltCallStore.setState({ transition: null, lastSwitchMs: null, connection: IDLE_CONNECTION, reconnectNonce: 0 });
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

test('setConnection guarda a tentativa e o máximo ("Tentativa X de 5")', () => {
  useVeltCallStore.getState().setConnection({ status: 'reconnecting', attempt: 3, maxAttempts: 5, nextRetryAt: 9_000 });
  assert.deepEqual(useVeltCallStore.getState().connection, { status: 'reconnecting', attempt: 3, maxAttempts: 5, nextRetryAt: 9_000 });
});

test('requestReconnect incrementa o nonce (o useSignaling observa)', () => {
  const seen: number[] = [];
  const off = useVeltCallStore.subscribe((state) => seen.push(state.reconnectNonce));
  useVeltCallStore.getState().requestReconnect();
  useVeltCallStore.getState().requestReconnect();
  off();
  assert.deepEqual(seen, [1, 2]);
});

test('reset limpa o estado da conexão', () => {
  useVeltCallStore.getState().setConnection({ status: 'failed', attempt: 5, maxAttempts: 5, nextRetryAt: null });
  useVeltCallStore.getState().reset();
  assert.deepEqual(useVeltCallStore.getState().connection, IDLE_CONNECTION);
});
