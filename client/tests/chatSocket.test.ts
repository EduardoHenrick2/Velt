// ChatSocket: assinatura, reconexão com backoff, erros fatais e encerramento.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatSocket } from '../src/services/chatSocket.ts';
import type { ChatSocketStatus, WebSocketLike } from '../src/services/chatSocket.ts';
import { parseChatEvent } from '../src/services/channelChat.ts';
import type { ChatServerEvent } from '../src/types/channelChat.ts';

class FakeSocket implements WebSocketLike {
  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  closedWith: number | undefined;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(code?: number): void {
    this.closedWith = code;
    this.readyState = 3;
  }
  // ---- o que o servidor/rede faria
  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(frame: unknown): void {
    this.onmessage?.({ data: typeof frame === 'string' ? frame : JSON.stringify(frame) });
  }
  drop(code = 1006): void {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

interface Harness {
  chat: ChatSocket;
  sockets: FakeSocket[];
  statuses: ChatSocketStatus[];
  events: ChatServerEvent[];
  urls: number;
}

function harness(): Harness {
  const h: Harness = { sockets: [], statuses: [], events: [], urls: 0 } as unknown as Harness;
  h.chat = new ChatSocket({
    url: () => `ws://test/ws/chat?token=t${++h.urls}`,
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      h.sockets.push(socket);
      return socket;
    },
    parseEvent: parseChatEvent,
    backoff: (attempt) => 1_000 * 2 ** attempt, // sem sorteio: previsível
    onStatus: (s) => h.statuses.push(s),
  });
  h.chat.addListener((e) => h.events.push(e));
  return h;
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
afterEach(() => mock.timers.reset());

test('conecta, e assina os canais pedidos antes e depois de abrir', () => {
  const h = harness();
  h.chat.subscribe('c1'); // antes de conectar: fica na lista
  h.chat.connect();
  const [socket] = h.sockets as [FakeSocket];
  assert.equal(h.chat.status, 'connecting');
  assert.deepEqual(socket.sent, [], 'nada é enviado antes de abrir');

  socket.open();
  assert.equal(h.chat.status, 'open');
  assert.deepEqual(socket.sent, [{ type: 'subscribe', channelId: 'c1' }]);

  h.chat.subscribe('c2'); // com a conexão aberta: vai direto
  assert.deepEqual(socket.sent.at(-1), { type: 'subscribe', channelId: 'c2' });
});

test('usa uma URL nova (token novo) a cada tentativa', () => {
  const h = harness();
  h.chat.connect();
  h.sockets[0]!.drop();
  mock.timers.tick(1_000);
  assert.deepEqual(
    h.sockets.map((s) => s.url),
    ['ws://test/ws/chat?token=t1', 'ws://test/ws/chat?token=t2'],
  );
});

test('depois de cair, reconecta com backoff e assina de novo', () => {
  const h = harness();
  h.chat.subscribe('c1');
  h.chat.connect();
  h.sockets[0]!.open();

  h.sockets[0]!.drop();
  assert.equal(h.chat.status, 'reconnecting');
  mock.timers.tick(999);
  assert.equal(h.sockets.length, 1, 'ainda esperando 1 s');
  mock.timers.tick(1);
  assert.equal(h.sockets.length, 2);

  h.sockets[1]!.drop(); // a segunda tentativa também falha: espera 2 s
  mock.timers.tick(1_999);
  assert.equal(h.sockets.length, 2);
  mock.timers.tick(1);
  assert.equal(h.sockets.length, 3);

  h.sockets[2]!.open();
  assert.equal(h.chat.status, 'open');
  assert.deepEqual(h.sockets[2]!.sent, [{ type: 'subscribe', channelId: 'c1' }], 'as assinaturas morrem com a conexão');

  mock.timers.tick(10_000); // ficou de pé por 10 s: conexão estável
  h.sockets[2]!.drop(); // então o backoff recomeça de 1 s
  mock.timers.tick(1_000);
  assert.equal(h.sockets.length, 4);
});

test('abrir e cair logo em seguida não zera o backoff (sem loop de 1 s)', () => {
  const h = harness();
  h.chat.connect();
  h.sockets[0]!.open();
  h.sockets[0]!.drop(1013);
  mock.timers.tick(1_000);
  assert.equal(h.sockets.length, 2);

  // O servidor aceita e fecha de novo em seguida: espera 2 s, não 1 s.
  h.sockets[1]!.open();
  h.sockets[1]!.drop(1013);
  mock.timers.tick(1_999);
  assert.equal(h.sockets.length, 2, 'ainda esperando 2 s');
  mock.timers.tick(1);
  assert.equal(h.sockets.length, 3);

  h.sockets[2]!.open();
  h.sockets[2]!.drop(1011);
  mock.timers.tick(3_999);
  assert.equal(h.sockets.length, 3, 'depois 4 s');
  mock.timers.tick(1);
  assert.equal(h.sockets.length, 4);
});

test('4005 (token) e 4003 (protocolo) não reconectam', () => {
  for (const code of [4005, 4003]) {
    const h = harness();
    h.chat.connect();
    h.sockets[0]!.open();
    h.sockets[0]!.drop(code);
    assert.equal(h.chat.status, 'failed', String(code));
    mock.timers.tick(120_000);
    assert.equal(h.sockets.length, 1, `${code}: não tenta de novo`);
  }
});

test('1013 (servidor ocupado ou cliente lento) reconecta', () => {
  const h = harness();
  h.chat.connect();
  h.sockets[0]!.open();
  h.sockets[0]!.drop(1013);
  assert.equal(h.chat.status, 'reconnecting');
  mock.timers.tick(1_000);
  assert.equal(h.sockets.length, 2);
});

test('unsubscribe para de assinar e não volta depois da reconexão', () => {
  const h = harness();
  h.chat.subscribe('c1');
  h.chat.connect();
  h.sockets[0]!.open();
  h.chat.unsubscribe('c1');
  assert.deepEqual(h.sockets[0]!.sent.at(-1), { type: 'unsubscribe', channelId: 'c1' });
  h.sockets[0]!.drop();
  mock.timers.tick(1_000);
  h.sockets[1]!.open();
  assert.deepEqual(h.sockets[1]!.sent, []);
});

test('typing só é enviado com a conexão aberta', () => {
  const h = harness();
  h.chat.connect();
  h.chat.typing('c1');
  assert.deepEqual(h.sockets[0]!.sent, []);
  h.sockets[0]!.open();
  h.chat.typing('c1');
  assert.deepEqual(h.sockets[0]!.sent, [{ type: 'typing', channelId: 'c1' }]);
});

test('entrega eventos válidos aos ouvintes e ignora o resto', () => {
  const h = harness();
  h.chat.connect();
  const socket = h.sockets[0]!;
  socket.open();
  socket.receive({ type: 'subscribed', channelId: 'c1' });
  socket.receive('lixo');
  socket.receive({ type: 'message_edited', channelId: 'c1' });
  assert.deepEqual(h.events, [{ type: 'subscribed', channelId: 'c1' }]);
});

test('um ouvinte que lança erro não impede os outros', () => {
  const h = harness();
  const silenced = mock.method(console, 'error', () => undefined);
  const received: string[] = [];
  h.chat.addListener(() => {
    throw new Error('defeito');
  });
  h.chat.addListener((e) => received.push(e.type));
  h.chat.connect();
  h.sockets[0]!.open();
  h.sockets[0]!.receive({ type: 'subscribed', channelId: 'c1' });
  silenced.mock.restore();
  assert.deepEqual(received, ['subscribed']);
});

test('addListener devolve a função que cancela', () => {
  const h = harness();
  const got: string[] = [];
  const off = h.chat.addListener((e) => got.push(e.type));
  h.chat.connect();
  h.sockets[0]!.open();
  off();
  h.sockets[0]!.receive({ type: 'subscribed', channelId: 'c1' });
  assert.deepEqual(got, []);
});

test('close encerra de vez: sem reconexão, sem eventos, e connect() não faz nada', () => {
  const h = harness();
  h.chat.connect();
  const socket = h.sockets[0]!;
  socket.open();
  h.chat.close();
  assert.equal(socket.closedWith, 1000);
  assert.equal(h.chat.status, 'closed');

  socket.receive({ type: 'subscribed', channelId: 'c1' }); // frame que ainda estava a caminho
  socket.drop();
  mock.timers.tick(120_000);
  h.chat.connect();
  assert.equal(h.sockets.length, 1);
  assert.deepEqual(h.events, []);
});

test('close durante a espera cancela a reconexão agendada', () => {
  const h = harness();
  h.chat.connect();
  h.sockets[0]!.drop();
  assert.equal(h.chat.status, 'reconnecting');
  h.chat.close();
  mock.timers.tick(120_000);
  assert.equal(h.sockets.length, 1);
});

test('reconnectNow antecipa a tentativa quando a rede volta', () => {
  const h = harness();
  h.chat.connect();
  h.sockets[0]!.open();
  h.chat.reconnectNow();
  assert.equal(h.sockets.length, 1, 'aberta: nada a fazer');

  h.sockets[0]!.drop();
  h.chat.reconnectNow();
  assert.equal(h.sockets.length, 2, 'sem esperar o backoff');
  mock.timers.tick(120_000);
  assert.equal(h.sockets.length, 2, 'e o timer antigo não abre uma terceira');
});

test('eventos de uma conexão antiga, já substituída, são ignorados', () => {
  const h = harness();
  h.chat.connect();
  const old = h.sockets[0]!;
  old.open();
  old.drop();
  mock.timers.tick(1_000);
  h.sockets[1]!.open();
  old.receive({ type: 'subscribed', channelId: 'velho' });
  old.drop(4005); // não pode derrubar a conexão nova
  assert.equal(h.chat.status, 'open');
  assert.deepEqual(h.events, []);
});

test('se createSocket lançar erro, tenta de novo com backoff', () => {
  const statuses: ChatSocketStatus[] = [];
  let attempts = 0;
  const chat = new ChatSocket({
    url: () => 'ws://x',
    createSocket: () => {
      attempts += 1;
      throw new Error('URL inválida');
    },
    parseEvent: parseChatEvent,
    backoff: (n) => 1_000 * 2 ** n,
    onStatus: (s) => statuses.push(s),
  });
  chat.connect();
  assert.equal(attempts, 1);
  assert.equal(chat.status, 'reconnecting');
  mock.timers.tick(1_000);
  assert.equal(attempts, 2);
  chat.close();
});
