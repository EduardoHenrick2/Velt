// Testes da ocupação das salas de voz (voice_state, T10).
// Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  applyVoiceState,
  createVoiceStore,
  diffParticipants,
  parsePresenceEvent,
  parseVoiceStateEvent,
  selectServerVoiceRooms,
  selectVoiceParticipants,
  type VoiceChange,
  type VoiceOccupancy,
  type VoiceStateEvent,
} from '../src/services/presence.ts';

const ana = { userId: 'u-ana', username: 'ana' };
const beto = { userId: 'u-beto', username: 'beto' };

function ev(channelId: string, participants: Array<{ userId: string; username: string }>, extra: Partial<VoiceStateEvent> = {}): VoiceStateEvent {
  return { type: 'voice_state', serverId: 's1', channelId, participants, snapshot: false, ...extra };
}

test('parseVoiceStateEvent: aceita o formato do protocol.md', () => {
  const raw = JSON.stringify({
    type: 'voice_state',
    serverId: 's1',
    channelId: 'c1',
    participants: [ana, beto],
    snapshot: true,
  });
  assert.deepEqual(parseVoiceStateEvent(raw), {
    type: 'voice_state',
    serverId: 's1',
    channelId: 'c1',
    participants: [ana, beto],
    snapshot: true,
  });
});

test('parseVoiceStateEvent: snapshot ausente = evento ao vivo', () => {
  const e = parseVoiceStateEvent(JSON.stringify({ type: 'voice_state', serverId: 's1', channelId: 'c1', participants: [] }));
  assert.equal(e?.snapshot, false);
  assert.deepEqual(e?.participants, []);
});

test('parseVoiceStateEvent: recusa mensagens malformadas', () => {
  const bad = [
    'nem json',
    JSON.stringify({ type: 'member_update', serverId: 's1', channelId: 'c1', participants: [] }),
    JSON.stringify({ type: 'voice_state', serverId: '', channelId: 'c1', participants: [] }),
    JSON.stringify({ type: 'voice_state', serverId: 's1', channelId: 'c1' }),
    JSON.stringify({ type: 'voice_state', serverId: 's1', channelId: 'c1', participants: [{ userId: 1, username: 'x' }] }),
    JSON.stringify({ type: 'voice_state', serverId: 's1', channelId: 'c1', participants: [null] }),
  ];
  for (const raw of bad) assert.equal(parseVoiceStateEvent(raw), null, raw);
});

test('parsePresenceEvent continua ignorando voice_state (compatibilidade)', () => {
  assert.equal(parsePresenceEvent(JSON.stringify(ev('c1', [ana]))), null);
});

test('applyVoiceState: substitui a lista, remove sala vazia e servidor sem salas', () => {
  let state: VoiceOccupancy = {};
  state = applyVoiceState(state, ev('c1', [ana]));
  state = applyVoiceState(state, ev('c2', [beto]));
  assert.deepEqual(selectVoiceParticipants(state, 's1', 'c1'), [ana]);
  assert.deepEqual(Object.keys(selectServerVoiceRooms(state, 's1')).sort(), ['c1', 'c2']);

  state = applyVoiceState(state, ev('c1', [ana, beto]));
  assert.deepEqual(selectVoiceParticipants(state, 's1', 'c1'), [ana, beto]);

  state = applyVoiceState(state, ev('c1', []));
  assert.equal(state['s1']?.['c1'], undefined);
  state = applyVoiceState(state, ev('c2', []));
  assert.equal(state['s1'], undefined);
});

test('applyVoiceState: sem mudança devolve a mesma referência; não altera o estado recebido', () => {
  const first = applyVoiceState({}, ev('c1', [ana]));
  assert.equal(applyVoiceState(first, ev('c1', [ana])), first);
  const second = applyVoiceState(first, ev('c1', [ana, beto]));
  assert.notEqual(second, first);
  assert.deepEqual(selectVoiceParticipants(first, 's1', 'c1'), [ana]);
});

test('seletores: lista e objeto vazios estáveis', () => {
  const a = selectVoiceParticipants({}, 's1', 'c1');
  assert.equal(selectVoiceParticipants({}, 's9', 'c9'), a);
  assert.equal(selectVoiceParticipants({}, undefined, 'c1'), a);
  assert.equal(selectServerVoiceRooms({}, 's1'), selectServerVoiceRooms({}, undefined));
});

test('diffParticipants: entradas e saídas por userId', () => {
  assert.deepEqual(diffParticipants([ana], [beto]), { joined: [beto], left: [ana] });
  assert.deepEqual(diffParticipants([ana], [ana]), { joined: [], left: [] });
});

test('createVoiceStore: avisa mudanças com quem entrou/saiu e marca snapshot', () => {
  const store = createVoiceStore();
  const changes: VoiceChange[] = [];
  let ticks = 0;
  store.subscribe(() => (ticks += 1));
  const stop = store.onChange((c) => changes.push(c));

  store.apply(ev('c1', [ana], { snapshot: true }));
  store.apply(ev('c1', [ana, beto]));
  store.apply(ev('c1', [ana, beto])); // repetido (troca de conexão da mesma conta): nada muda
  store.apply(ev('c1', [beto]));

  assert.equal(ticks, 3);
  assert.equal(changes.length, 3);
  assert.equal(changes[0]?.snapshot, true);
  assert.deepEqual(changes[0]?.joined, [ana]);
  assert.deepEqual(changes[1]?.joined, [beto]);
  assert.equal(changes[1]?.snapshot, false);
  assert.deepEqual(changes[2]?.left, [ana]);
  assert.deepEqual(changes[2]?.participants, [beto]);

  stop();
  store.apply(ev('c1', []));
  assert.equal(changes.length, 3);
  assert.deepEqual(selectVoiceParticipants(store.getSnapshot(), 's1', 'c1'), []);
});

test('createVoiceStore: reset esquece tudo e só avisa se havia algo', () => {
  const store = createVoiceStore();
  let ticks = 0;
  store.subscribe(() => (ticks += 1));
  store.reset();
  assert.equal(ticks, 0);
  store.apply(ev('c1', [ana]));
  store.reset();
  assert.equal(ticks, 2);
  assert.deepEqual(store.getSnapshot(), {});
});

test('createVoiceStore: um listener com erro não impede os outros', () => {
  const store = createVoiceStore();
  const seen: string[] = [];
  store.onChange(() => {
    throw new Error('quebrou');
  });
  store.onChange((c) => seen.push(c.channelId));
  const original = console.error;
  console.error = () => {};
  try {
    store.apply(ev('c1', [ana]));
  } finally {
    console.error = original;
  }
  assert.deepEqual(seen, ['c1']);
});
