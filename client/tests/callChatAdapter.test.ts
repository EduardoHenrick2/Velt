// Chat da chamada com histórico salvo (T7): modo, mapeamento, junção e não lidas.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  callChatMode,
  callChatProblem,
  countUnread,
  latestMessageAt,
  mergeCallEntries,
  messageToEntry,
  pendingToEntry,
} from '../src/services/callChatAdapter.ts';
import type { ChatEntry } from '../src/services/chat.ts';
import type { ChannelMessage } from '../src/types/channelChat.ts';

const msg = (id: string, userId: string, username: string, createdAt: string, content = `msg ${id}`): ChannelMessage => ({
  id,
  channelId: 'voz-1',
  userId,
  content,
  createdAt,
  author: { id: userId, username, avatarUrl: null },
});

const T0 = '2026-12-03T12:00:00.000000Z';
const T1 = '2026-12-03T12:00:05.000000Z';
const T2 = '2026-12-03T12:00:10.000000Z';
const at = (iso: string) => Date.parse(iso);

test('com conta o chat é salvo; sem conta (anônimo) fica no caminho efêmero', () => {
  assert.equal(callChatMode('jwt'), 'persisted');
  assert.equal(callChatMode(null), 'ephemeral');
  assert.equal(callChatMode(''), 'ephemeral');
  assert.equal(callChatMode(undefined), 'ephemeral');
});

test('mensagem salva vira linha com autor, horário e "própria"', () => {
  assert.deepEqual(messageToEntry(msg('m1', 'u-ana', 'Ana', T0, 'oi'), 'u-eu'), {
    kind: 'message',
    id: 'm1',
    own: false,
    authorId: 'u-ana',
    author: 'Ana',
    text: 'oi',
    at: at(T0),
    status: 'sent',
    truncated: false,
  });
  assert.equal(messageToEntry(msg('m2', 'u-eu', 'Eu', T0), 'u-eu').own, true);
  assert.equal(messageToEntry(msg('m3', 'u-eu', 'Eu', 'lixo'), 'u-eu').at, 0, 'data inválida não quebra');
});

test('pendente vira linha própria "pending" ou "failed"', () => {
  const sending = pendingToEntry({ localId: 'l1', content: 'a', status: 'sending', createdAt: 5 }, 'u-eu', 'Você');
  assert.equal(sending.status, 'pending');
  assert.equal(sending.own, true);
  assert.equal(sending.author, 'Você');
  const failed = pendingToEntry({ localId: 'l2', content: 'b', status: 'failed', createdAt: 6 }, 'u-eu', 'Você');
  assert.equal(failed.status, 'failed');
});

test('junta salvas e linhas de entrada/saída em ordem; pendentes no fim; ignora mensagens efêmeras', () => {
  const local: ChatEntry[] = [
    { kind: 'system', id: 's1', text: 'Bia entrou na sala', at: at(T1), tone: 'info' },
    {
      kind: 'message',
      id: 'e1',
      own: false,
      authorId: 'x',
      author: 'X',
      text: 'efêmera',
      at: at(T1),
      status: 'sent',
      truncated: false,
    },
  ];
  const entries = mergeCallEntries({
    local,
    messages: [msg('m2', 'u-ana', 'Ana', T2), msg('m1', 'u-ana', 'Ana', T0)],
    pending: [{ localId: 'l1', content: 'enviando', status: 'sending', createdAt: 1 }],
    selfId: 'u-eu',
    selfLabel: 'Você',
  });
  assert.deepEqual(
    entries.map((e) => e.id),
    ['m1', 's1', 'm2', 'l1'],
  );
});

test('a mesma mensagem vinda do REST e do WebSocket aparece uma vez', () => {
  const m = msg('m1', 'u-ana', 'Ana', T0);
  const entries = mergeCallEntries({ local: [], messages: [m, { ...m }], pending: [], selfId: 'u-eu', selfLabel: 'Você' });
  assert.equal(entries.length, 1);
});

test('não lidas: só de outras pessoas depois do último visto', () => {
  const messages = [msg('m1', 'u-ana', 'Ana', T0), msg('m2', 'u-eu', 'Eu', T1), msg('m3', 'u-ana', 'Ana', T2)];
  assert.equal(countUnread(messages, 'u-eu', at(T0)), 1);
  assert.equal(countUnread(messages, 'u-eu', 0), 2);
  assert.equal(countUnread(messages, 'u-eu', latestMessageAt(messages)), 0);
  assert.equal(latestMessageAt([]), 0);
});

test('erros do chat salvo aparecem no painel: carga falhou (com recarregar) antes do aviso pontual', () => {
  assert.equal(callChatProblem({ mode: 'ephemeral', status: 'error', error: 'x', notice: 'y' }), null);
  assert.equal(callChatProblem({ mode: 'persisted', status: 'ready', error: null, notice: null }), null);
  assert.deepEqual(callChatProblem({ mode: 'persisted', status: 'error', error: 'Falhou a carga', notice: 'Envio falhou' }), {
    text: 'Falhou a carga',
    action: 'reload',
  });
  assert.deepEqual(callChatProblem({ mode: 'persisted', status: 'ready', error: null, notice: 'Envio falhou' }), {
    text: 'Envio falhou',
    action: 'dismiss',
  });
});
