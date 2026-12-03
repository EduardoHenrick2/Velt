// Avisos de chamada: fila (reconexão, limite) e "começou uma chamada" pelo voice_state.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  EMPTY_QUEUE,
  MAX_NOTICES,
  RECONNECT_GRACE_MS,
  diffVoiceState,
  dismissNotice,
  enqueueNotice,
  noticeFromVoiceChange,
  callStartedPlace,
  resolvePendingJoin,
  loadCallSoundsEnabled,
  saveCallSoundsEnabled,
  shouldPlaySound,
  type NoticeQueue,
} from '../src/services/callNotices.ts';
import type { VoiceStateMap } from '../src/lib/voiceOccupancy.ts';

const ana = { userId: 'u-ana', username: 'Ana' };
const bia = { userId: 'u-bia', username: 'Bia' };
const eu = { userId: 'u-eu', username: 'Eu' };
const ctxFora = { selfId: 'u-eu', myChannelId: null };

test('fila limitada a 3: o mais antigo sai', () => {
  let q: NoticeQueue = EMPTY_QUEUE;
  for (let i = 0; i < 5; i++) {
    q = enqueueNotice(q, { kind: 'joined', userId: `u${i}`, name: `P${i}`, channelId: null }, `n${i}`, i * 1_000);
  }
  assert.equal(q.notices.length, MAX_NOTICES);
  assert.deepEqual(q.notices.map((n) => n.id), ['n2', 'n3', 'n4']);
});

test('saída + entrada do mesmo nome em menos de 5s não gera aviso (reconexão)', () => {
  let q = enqueueNotice(EMPTY_QUEUE, { kind: 'left', userId: 'a1', name: 'Ana', channelId: null }, 'n1', 0);
  assert.equal(q.notices.length, 1);
  // Anônimo volta com outro id: a chave é o nome.
  q = enqueueNotice(q, { kind: 'joined', userId: 'a2', name: 'Ana', channelId: null }, 'n2', RECONNECT_GRACE_MS - 1);
  assert.deepEqual(q.notices, [], 'o "saiu" some e o "entrou" não aparece');
});

test('entrada depois de 5s da saída é entrada nova', () => {
  let q = enqueueNotice(EMPTY_QUEUE, { kind: 'left', userId: 'a1', name: 'Ana', channelId: null }, 'n1', 0);
  q = enqueueNotice(q, { kind: 'joined', userId: 'a1', name: 'Ana', channelId: null }, 'n2', RECONNECT_GRACE_MS);
  assert.deepEqual(q.notices.map((n) => n.kind), ['left', 'joined']);
});

test('dismissNotice remove por id', () => {
  let q = enqueueNotice(EMPTY_QUEUE, { kind: 'joined', userId: 'a', name: 'Ana', channelId: null }, 'n1', 0);
  q = enqueueNotice(q, { kind: 'joined', userId: 'b', name: 'Bia', channelId: null }, 'n2', 0);
  assert.deepEqual(dismissNotice(q, 'n1').notices.map((n) => n.id), ['n2']);
});

test('sala de 0 para 1 gera call-started para quem está fora', () => {
  const prev: VoiceStateMap = new Map();
  const next: VoiceStateMap = new Map([['sala-1', [ana]]]);
  assert.deepEqual(diffVoiceState(prev, next, ctxFora), [
    { kind: 'call-started', userId: 'u-ana', name: 'Ana', channelId: 'sala-1' },
  ]);
});

test('primeiro snapshot (prev null) não avisa chamadas já em andamento', () => {
  assert.deepEqual(diffVoiceState(null, new Map([['sala-1', [ana]]]), ctxFora), []);
});

test('não avisa quem já está na sala nem sobre você mesmo', () => {
  const next: VoiceStateMap = new Map([['sala-1', [ana]]]);
  assert.deepEqual(diffVoiceState(new Map(), next, { selfId: 'u-eu', myChannelId: 'sala-1' }), []);
  assert.deepEqual(diffVoiceState(new Map(), new Map([['sala-2', [eu]]]), ctxFora), []);
});

test('sala de 1 para 2 não gera call-started', () => {
  const prev: VoiceStateMap = new Map([['sala-1', [ana]]]);
  const next: VoiceStateMap = new Map([['sala-1', [ana, bia]]]);
  assert.deepEqual(diffVoiceState(prev, next, ctxFora), []);
});

test('som respeita a preferência e nunca toca para você mesmo', () => {
  assert.equal(shouldPlaySound(true, { userId: 'u-ana' }, 'u-eu'), true);
  assert.equal(shouldPlaySound(false, { userId: 'u-ana' }, 'u-eu'), false);
  assert.equal(shouldPlaySound(true, { userId: 'u-eu' }, 'u-eu'), false);

  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  assert.equal(loadCallSoundsEnabled(storage), true, 'ligado por padrão');
  saveCallSoundsEnabled(storage, false);
  assert.equal(loadCallSoundsEnabled(storage), false);
  assert.equal(loadCallSoundsEnabled(null), true);
});

const change = (over: Partial<Parameters<typeof noticeFromVoiceChange>[0]> = {}) => ({
  serverId: 's1',
  channelId: 'sala-1',
  participants: [ana],
  joined: [ana],
  snapshot: false,
  ...over,
});
const ctx = { selfId: 'u-eu', myChannelId: null, serverIds: new Set(['s1', 's2']) };

test('voice_state ao vivo: sala vazia que ganhou alguém vira call-started', () => {
  assert.deepEqual(noticeFromVoiceChange(change(), ctx), {
    kind: 'call-started',
    userId: 'u-ana',
    name: 'Ana',
    channelId: 'sala-1',
    serverId: 's1',
  });
});

test('voice_state: avisa em qualquer servidor seu, não só no aberto', () => {
  assert.equal(noticeFromVoiceChange(change({ serverId: 's2' }), ctx)?.serverId, 's2');
  assert.equal(noticeFromVoiceChange(change({ serverId: 's9' }), ctx), null, 'servidor que não é seu');
  assert.equal(noticeFromVoiceChange(change({ serverId: 's9' }), { selfId: 'u-eu', myChannelId: null })?.serverId, 's9');
});

test('voice_state: ignora snapshot, sua sala e você mesmo', () => {
  assert.equal(noticeFromVoiceChange(change({ snapshot: true }), ctx), null);
  assert.equal(noticeFromVoiceChange(change(), { ...ctx, myChannelId: 'sala-1' }), null);
  assert.equal(noticeFromVoiceChange(change({ participants: [eu], joined: [eu] }), ctx), null);
});

test('voice_state: alguém entrando numa sala já ocupada não é "começou uma chamada"', () => {
  assert.equal(noticeFromVoiceChange(change({ participants: [ana, bia], joined: [bia] }), ctx), null);
  assert.equal(noticeFromVoiceChange(change({ participants: [ana], joined: [] }), ctx), null);
});

test('lugar do aviso: sala no servidor aberto; "sala · servidor" ou só o servidor fora dele', () => {
  assert.equal(callStartedPlace('Sala de voz', 'Meu servidor', true), 'Sala de voz');
  assert.equal(callStartedPlace('Sala de voz', 'Outro', false), 'Sala de voz · Outro');
  assert.equal(callStartedPlace(null, 'Outro', false), 'Outro');
  assert.equal(callStartedPlace('Sala de voz', null, false), 'Sala de voz');
  assert.equal(callStartedPlace(undefined, undefined, false), '');
});

test('Entrar em aviso de outro servidor: espera o servidor e os canais, depois abre a sala', () => {
  const pending = { serverId: 's2', channelId: 'v1' };
  const channels = [
    { id: 't1', type: 'text' },
    { id: 'v1', type: 'voice' },
  ];
  assert.equal(resolvePendingJoin(pending, 's1', channels), 'wait', 'ainda no servidor antigo');
  assert.equal(resolvePendingJoin(pending, 's2', undefined), 'wait', 'canais ainda carregando');
  assert.deepEqual(resolvePendingJoin(pending, 's2', channels), { id: 'v1', type: 'voice' });
  assert.equal(resolvePendingJoin({ serverId: 's2', channelId: 'sumiu' }, 's2', channels), 'drop');
  assert.equal(resolvePendingJoin({ serverId: 's2', channelId: 't1' }, 's2', channels), 'drop', 'canal de texto não é sala');
});
