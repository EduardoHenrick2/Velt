// Chat dos canais de texto: fusão e ordem, ressincronização, pendentes,
// "digitando", tempo relativo, scroll e validação do que vem do servidor.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_HISTORY,
  applyLatestPage,
  applyOlderPage,
  buildChatSocketUrl,
  clearTyping,
  compareMessages,
  dropMatchingPending,
  formatRelativeTime,
  isNearBottom,
  mergeMessages,
  noteTyping,
  parseChatEvent,
  parseMessagesPage,
  parseSentMessage,
  pruneTyping,
  reconnectDelay,
  shouldSendTyping,
  typingLabel,
  typingNames,
} from '../src/services/channelChat.ts';
import type { ChannelMessage } from '../src/types/channelChat.ts';
import type { PendingMessage } from '../src/services/channelChat.ts';

function msg(n: number, extra: Partial<ChannelMessage> = {}): ChannelMessage {
  const second = String(n % 60).padStart(2, '0');
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    channelId: 'c1',
    userId: 'u1',
    content: `m${n}`,
    createdAt: `2025-01-31T14:03:${second}.000000Z`,
    author: { id: 'u1', username: 'ana', avatarUrl: null },
    ...extra,
  };
}
const ids = (list: ChannelMessage[]) => list.map((m) => m.content);

// ---- ordem e fusão ---------------------------------------------------------

test('compareMessages ordena por createdAt e desempata pelo id', () => {
  assert.ok(compareMessages(msg(1), msg(2)) < 0);
  assert.ok(compareMessages(msg(2), msg(1)) > 0);
  const sameInstant = msg(5, { createdAt: msg(4).createdAt });
  assert.ok(compareMessages(msg(4), sameInstant) < 0, 'mesmo instante: o id menor vem antes');
  assert.equal(compareMessages(msg(3), msg(3)), 0);
});

test('mergeMessages não repete ids e mantém a ordem', () => {
  const merged = mergeMessages([msg(1), msg(3)], [msg(2), msg(3), msg(4)]);
  assert.deepEqual(ids(merged), ['m1', 'm2', 'm3', 'm4']);
});

test('mergeMessages devolve a mesma lista quando não há nada novo', () => {
  const current = [msg(1), msg(2)];
  assert.equal(mergeMessages(current, [msg(2), msg(1)]), current);
  assert.equal(mergeMessages(current, []), current);
});

test('mergeMessages acrescenta uma mensagem ao vivo no fim e ordena páginas antigas', () => {
  assert.deepEqual(ids(mergeMessages([msg(5), msg(6)], [msg(7)])), ['m5', 'm6', 'm7']);
  assert.deepEqual(ids(mergeMessages([msg(5), msg(6)], [msg(3), msg(4)])), ['m3', 'm4', 'm5', 'm6']);
  assert.deepEqual(ids(mergeMessages([], [msg(2), msg(1)])), ['m1', 'm2'], 'lista vazia + página fora de ordem');
});

test('mergeMessages não altera a lista recebida', () => {
  const current = Object.freeze([msg(1)]);
  const merged = mergeMessages(current, [msg(2)]);
  assert.equal(current.length, 1);
  assert.equal(merged.length, 2);
});

// ---- histórico e ressincronização -----------------------------------------

test('a primeira página define o cursor e marca como carregado', () => {
  const state = applyLatestPage(EMPTY_HISTORY, { messages: [msg(6), msg(7)], nextCursor: 'antes-de-6' });
  assert.deepEqual(ids(state.messages), ['m6', 'm7']);
  assert.equal(state.nextCursor, 'antes-de-6');
  assert.equal(state.loaded, true);
});

test('mensagens ao vivo que chegam antes da primeira página se fundem com ela', () => {
  const beforeLoad = { ...EMPTY_HISTORY, messages: [msg(8)] };
  const state = applyLatestPage(beforeLoad, { messages: [msg(6), msg(7), msg(8)], nextCursor: 'c' });
  assert.deepEqual(ids(state.messages), ['m6', 'm7', 'm8']);
  assert.equal(state.nextCursor, 'c');
});

test('um canal vazio carregado tem nextCursor null e loaded true', () => {
  const state = applyLatestPage(EMPTY_HISTORY, { messages: [], nextCursor: null });
  assert.deepEqual(state, { messages: [], nextCursor: null, loaded: true });
});

test('ressincronizar com sobreposição funde e mantém o cursor do histórico já carregado', () => {
  let state = applyLatestPage(EMPTY_HISTORY, { messages: [msg(6), msg(7)], nextCursor: 'antes-de-6' });
  state = applyOlderPage(state, { messages: [msg(4), msg(5)], nextCursor: 'antes-de-4' });
  state = applyLatestPage(state, { messages: [msg(6), msg(7), msg(8)], nextCursor: 'antes-de-6' });
  assert.deepEqual(ids(state.messages), ['m4', 'm5', 'm6', 'm7', 'm8']);
  assert.equal(state.nextCursor, 'antes-de-4', 'o cursor não pode voltar para a página recente');
});

test('ressincronizar com buraco troca a lista pela página recente', () => {
  let state = applyLatestPage(EMPTY_HISTORY, { messages: [msg(1), msg(2)], nextCursor: null });
  state = { ...state, nextCursor: 'antes-de-1' }; // finge que ainda havia histórico antigo
  // Chegaram 3 mensagens enquanto estava fora, e a página só tem as 2 últimas: m3 sumiria.
  const gap = applyLatestPage(state, { messages: [msg(4), msg(5)], nextCursor: 'antes-de-4' });
  assert.deepEqual(ids(gap.messages), ['m4', 'm5']);
  assert.equal(gap.nextCursor, 'antes-de-4', 'o scroll para cima passa por m3, sem buraco');
});

test('ressincronizar com a página que cobre o canal inteiro funde mesmo sem sobreposição', () => {
  const state = applyLatestPage(EMPTY_HISTORY, { messages: [msg(1)], nextCursor: null });
  const next = applyLatestPage(state, { messages: [msg(2), msg(3)], nextCursor: null });
  assert.deepEqual(ids(next.messages), ['m1', 'm2', 'm3']);
  assert.equal(next.nextCursor, null);
});

test('applyOlderPage prepende a página e adota o cursor dela', () => {
  const state = applyLatestPage(EMPTY_HISTORY, { messages: [msg(5), msg(6)], nextCursor: 'c5' });
  const older = applyOlderPage(state, { messages: [msg(3), msg(4)], nextCursor: null });
  assert.deepEqual(ids(older.messages), ['m3', 'm4', 'm5', 'm6']);
  assert.equal(older.nextCursor, null);
});

// ---- envio pendente ---------------------------------------------------------

function pending(localId: string, content: string, status: PendingMessage['status'] = 'sending'): PendingMessage {
  return { localId, content, status, createdAt: 0 };
}

test('dropMatchingPending tira uma pendente em envio com o mesmo texto', () => {
  const list = [pending('a', 'oi'), pending('b', 'oi'), pending('c', 'outra')];
  assert.deepEqual(
    dropMatchingPending(list, { content: 'oi' }).map((p) => p.localId),
    ['b', 'c'],
    'só a primeira: duas mensagens iguais continuam sendo duas',
  );
});

test('dropMatchingPending ignora pendentes que falharam e textos diferentes', () => {
  const list = [pending('a', 'oi', 'failed'), pending('b', 'tchau')];
  assert.equal(dropMatchingPending(list, { content: 'oi' }), list);
});

// ---- digitando --------------------------------------------------------------

test('o aviso de digitando vale 5 s e expira', () => {
  const map = noteTyping({}, 'u1', 'Ana', 1_000);
  assert.deepEqual(typingNames(map, 5_999), ['Ana']);
  assert.deepEqual(typingNames(map, 6_000), []);
  assert.deepEqual(pruneTyping(map, 6_000), {});
  assert.equal(pruneTyping(map, 2_000), map, 'nada venceu: mesmo objeto');
});

test('renovar o aviso estende o prazo e clearTyping tira a pessoa', () => {
  let map = noteTyping({}, 'u1', 'Ana', 0);
  map = noteTyping(map, 'u1', 'Ana', 4_000);
  assert.deepEqual(typingNames(map, 8_000), ['Ana']);
  assert.deepEqual(clearTyping(map, 'u1'), {});
  assert.equal(clearTyping(map, 'outro'), map);
});

test('typingLabel descreve 0, 1, 2 e várias pessoas', () => {
  assert.equal(typingLabel([]), null);
  assert.equal(typingLabel(['Ana']), 'Ana está digitando...');
  assert.equal(typingLabel(['Ana', 'Bia']), 'Ana e Bia estão digitando...');
  assert.equal(typingLabel(['Ana', 'Bia', 'Caio']), 'Várias pessoas estão digitando...');
});

test('typingNames sai em ordem alfabética', () => {
  let map = noteTyping({}, 'u2', 'Bia', 0);
  map = noteTyping(map, 'u1', 'Ana', 0);
  assert.deepEqual(typingNames(map, 1), ['Ana', 'Bia']);
});

test('shouldSendTyping limita a um aviso a cada 3 s', () => {
  assert.equal(shouldSendTyping(null, 100), true);
  assert.equal(shouldSendTyping(1_000, 3_999), false);
  assert.equal(shouldSendTyping(1_000, 4_000), true);
});

// ---- tempo ------------------------------------------------------------------

const NOW = Date.parse('2025-02-10T12:00:00.000000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

test('formatRelativeTime em português', () => {
  assert.equal(formatRelativeTime(ago(5_000), NOW), 'agora mesmo');
  assert.equal(formatRelativeTime(ago(59_999), NOW), 'agora mesmo');
  assert.equal(formatRelativeTime(ago(60_000), NOW), 'há 1 minuto');
  assert.equal(formatRelativeTime(ago(2 * 60_000 + 30_000), NOW), 'há 2 minutos');
  assert.equal(formatRelativeTime(ago(59 * 60_000), NOW), 'há 59 minutos');
  assert.equal(formatRelativeTime(ago(3 * 3_600_000), NOW), 'há 3 horas');
  assert.equal(formatRelativeTime(ago(2 * 86_400_000), NOW), 'há 2 dias');
});

test('formatRelativeTime usa a data a partir de 7 dias e lida com valores estranhos', () => {
  assert.match(formatRelativeTime(ago(7 * 86_400_000), NOW), /^\d{2}\/\d{2}\/\d{4}$/);
  assert.equal(formatRelativeTime(new Date(NOW + 60_000).toISOString(), NOW), 'agora mesmo', 'futuro');
  assert.equal(formatRelativeTime('não é data', NOW), '');
  assert.equal(formatRelativeTime(NOW - 3 * 60_000, NOW), 'há 3 minutos', 'aceita ms');
});

test('formatRelativeTime entende o createdAt do servidor (6 casas)', () => {
  assert.equal(formatRelativeTime('2025-02-10T11:57:00.123456Z', NOW), 'há 2 minutos');
});

// ---- scroll -----------------------------------------------------------------

test('isNearBottom usa 80 px de folga', () => {
  const at = (scrollTop: number) => ({ scrollHeight: 1_000, clientHeight: 400, scrollTop });
  assert.equal(isNearBottom(at(600)), true, 'no fundo');
  assert.equal(isNearBottom(at(520)), true, 'a 80 px');
  assert.equal(isNearBottom(at(519)), false, 'a 81 px');
  assert.equal(isNearBottom(at(0)), false);
  assert.equal(isNearBottom({ scrollHeight: 100, clientHeight: 400, scrollTop: 0 }), true, 'conteúdo menor que a janela');
});

// ---- WebSocket: URL, espera, eventos ---------------------------------------

test('buildChatSocketUrl monta /ws/chat com o token escapado', () => {
  assert.equal(buildChatSocketUrl('wss://velt.example.com', 'a.b-c'), 'wss://velt.example.com/ws/chat?token=a.b-c');
  assert.equal(buildChatSocketUrl('ws://localhost:8080/ws', 'x y&z'), 'ws://localhost:8080/ws/chat?token=x+y%26z');
});

test('reconnectDelay dobra até 30 s e sorteia entre 50% e 100%', () => {
  assert.equal(reconnectDelay(0, () => 1), 1_000);
  assert.equal(reconnectDelay(3, () => 1), 8_000);
  assert.equal(reconnectDelay(10, () => 1), 30_000, 'teto');
  assert.equal(reconnectDelay(10, () => 0), 15_000, 'piso do sorteio');
  const sorted = reconnectDelay(0); // sorteio real
  assert.ok(sorted >= 500 && sorted <= 1_000, `fora da faixa: ${sorted}`);
});

test('parseChatEvent lê os quatro eventos do contrato', () => {
  const message = msg(1);
  assert.deepEqual(parseChatEvent('{"type":"subscribed","channelId":"c1"}'), { type: 'subscribed', channelId: 'c1' });
  assert.deepEqual(parseChatEvent(JSON.stringify({ type: 'new_message', channelId: 'c1', message })), {
    type: 'new_message',
    channelId: 'c1',
    message,
  });
  assert.deepEqual(parseChatEvent('{"type":"typing","channelId":"c1","userId":"u2","username":"bia"}'), {
    type: 'typing',
    channelId: 'c1',
    userId: 'u2',
    username: 'bia',
  });
  assert.deepEqual(parseChatEvent('{"type":"error","channelId":"c1","code":"not_found","message":"x"}'), {
    type: 'error',
    channelId: 'c1',
    code: 'not_found',
    message: 'x',
  });
});

test('parseChatEvent ignora o que não segue o contrato', () => {
  for (const raw of [
    'não é json',
    '[]',
    'null',
    '{"type":"subscribed"}',
    '{"type":"message_edited","channelId":"c1"}', // fase 2: tipo desconhecido é ignorado
    '{"type":"new_message","channelId":"c1","message":{"id":1}}',
    '{"type":"typing","channelId":"c1","userId":"u2"}',
    '{"type":"error","channelId":"c1","code":"outro","message":"x"}',
  ]) {
    assert.equal(parseChatEvent(raw), null, raw);
  }
});

test('parseMessagesPage valida a resposta do GET', () => {
  const page = { messages: [msg(1), msg(2)], nextCursor: 'abc' };
  assert.deepEqual(parseMessagesPage(page), page);
  assert.deepEqual(parseMessagesPage({ messages: [], nextCursor: null }), { messages: [], nextCursor: null });
  assert.equal(parseMessagesPage({ messages: [{ id: 'x' }], nextCursor: null }), null);
  assert.equal(parseMessagesPage({ messages: [], nextCursor: 5 }), null);
  assert.equal(parseMessagesPage({ messages: [] }), null);
  assert.equal(parseMessagesPage(null), null);
});

test('parseSentMessage valida a resposta do POST', () => {
  assert.deepEqual(parseSentMessage({ message: msg(1) }), msg(1));
  assert.equal(parseSentMessage({ message: { id: 'x' } }), null);
  assert.equal(parseSentMessage({}), null);
});
