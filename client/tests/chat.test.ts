// Chat da sala: texto, limites, envio/recebimento, conexão e não lidas (lógica pura).
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

import type { ChatClock, ChatEntry, ChatMessageEntry } from '../src/services/chat.ts';

// chat.ts importa copy/systemLines sem extensão (padrão do Vite): o Node precisa do `.ts`.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.includes('/client/src/') &&
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !specifier.endsWith('.ts')
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const {
  CHAT_HISTORY_LIMIT,
  CHAT_MAX_LENGTH,
  CHAT_OUTBOX_LIMIT,
  CHAT_PENDING_TTL_MS,
  CHAT_RATE_BURST,
  CHAT_SYNC_WINDOW_MS,
  ChatSession,
  chatLength,
  formatChatTime,
  prepareIncoming,
  prepareOutgoing,
  sanitizeChatText,
  sanitizeNickname,
  TokenBucket,
} = await import('../src/services/chat.ts');
type ChatSession = InstanceType<typeof ChatSession>;
type TokenBucket = InstanceType<typeof TokenBucket>;

// ---------------------------------------------------------------------------
// Relógio falso e "servidor" falso
// ---------------------------------------------------------------------------

class FakeClock implements ChatClock {
  t = 1_000_000;
  private seq = 0;
  private timers = new Map<number, { at: number; cb: () => void }>();
  now = (): number => this.t;
  setTimeout = (cb: () => void, ms: number): unknown => {
    this.seq += 1;
    this.timers.set(this.seq, { at: this.t + ms, cb });
    return this.seq;
  };
  clearTimeout = (h: unknown): void => {
    this.timers.delete(h as number);
  };
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      const due = [...this.timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.timers.delete(due[0]);
      this.t = Math.max(this.t, due[1].at);
      due[1].cb();
    }
    this.t = end;
  }
}

/**
 * Imita o servidor Go (protocol.md): broadcast do chat para todos MENOS quem
 * enviou, `sender` = id da conexão, sync de user-joined ao entrar, user-left ao
 * sair, e limite de 2 msg/s com rajada 10 (excesso descartado em silêncio).
 */
class FakeRoom {
  clock: FakeClock;
  members = new Map<string, { nickname: string; session: ChatSession; bucket: TokenBucket }>();
  wire: Array<{ from: string; payload: { message: string; timestamp: number } }> = [];
  dropped = 0;
  constructor(clock: FakeClock) {
    this.clock = clock;
  }
  join(id: string, nickname: string, session: ChatSession): void {
    // Como o handler Go: Join (sync + anúncio) antes do readPump. Frames que o
    // cliente manda no `open` ficam no buffer e são lidos depois do Join.
    // Ordem real: Join (registra + anuncia aos outros) → `open` no cliente
    // (que já pode enviar) → sync chega ao cliente novo.
    const others = [...this.members.entries()];
    this.members.set(id, { nickname, session, bucket: new TokenBucket(2, 10, this.clock.now()) });
    for (const [, other] of others) other.session.handleUserJoined(id, nickname);
    session.handleOpen();
    for (const [otherId, other] of others) session.handleUserJoined(otherId, other.nickname);
  }
  leave(id: string): void {
    this.members.delete(id);
    for (const other of this.members.values()) other.session.handleUserLeft(id);
  }
  route(from: string, payload: { message: string; timestamp: number }): boolean {
    const me = this.members.get(from);
    if (!me) return false;
    if (!me.bucket.take(this.clock.now())) {
      this.dropped += 1;
      return true; // o socket aceitou; o servidor descartou em silêncio
    }
    this.wire.push({ from, payload });
    for (const [id, other] of this.members) if (id !== from) other.session.handleChat(from, payload.message);
    return true;
  }
}

/** Participante: sessão de chat ligada à sala por um "socket" que pode cair. */
function participant(room: FakeRoom, id: string, nickname: string) {
  const state = { online: false, id };
  const session = new ChatSession({
    clock: room.clock,
    transport: { send: (p) => (state.online ? room.route(state.id, p) : false) },
  });
  return {
    session,
    connect(newId = state.id) {
      state.id = newId;
      state.online = true;
      room.join(newId, nickname, session);
    },
    drop() {
      state.online = false;
      room.leave(state.id);
      session.handleConnectionLost();
    },
  };
}

const messages = (entries: readonly ChatEntry[]) => entries.filter((e): e is ChatMessageEntry => e.kind === 'message');
const systems = (entries: readonly ChatEntry[]) => entries.filter((e) => e.kind === 'system').map((e) => e.text);
const texts = (s: ChatSession) => messages(s.getSnapshot().entries).map((m) => `${m.author}: ${m.text}`);

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

test('emojis e acentos contam como um caractere cada (code points)', () => {
  assert.equal(chatLength('olá'), 3);
  assert.equal(chatLength('🎮🔥'), 2);
  assert.equal(chatLength('a😀b'), 3);
});

test('caracteres especiais, HTML e emojis passam intactos (são exibidos como texto)', () => {
  const raw = '<img src=x onerror=alert(1)> & "aspas" \'simples\' 🎉 👨‍👩‍👧 ção ñ 日本語 € ©';
  assert.equal(sanitizeChatText(raw), raw);
});

test('remove controles, overrides de direção e BOM; mantém ZWJ dos emojis', () => {
  assert.equal(sanitizeChatText('a\u0000b\u0007c\u001b[31m'), 'abc[31m');
  assert.equal(sanitizeChatText('arquivo‮gpj.exe'), 'arquivogpj.exe');
  assert.equal(sanitizeChatText('﻿oi‎⁦'), 'oi');
  assert.equal(sanitizeChatText('👨‍💻'), '👨‍💻');
  assert.equal(sanitizeChatText('x\uD800y'), 'xy'); // surrogate solto
});

test('normaliza quebras de linha, tabs, espaços nas pontas e excesso de linhas em branco', () => {
  assert.equal(sanitizeChatText('  a\r\nb\rc\td  '), 'a\nb\nc d');
  assert.equal(sanitizeChatText('a\n\n\n\n\nb'), 'a\n\nb');
});

test('limita marcas combinantes empilhadas ("zalgo")', () => {
  const zalgo = 'a' + '́'.repeat(50);
  assert.equal(sanitizeChatText(zalgo), 'a' + '́'.repeat(4));
  assert.equal(sanitizeChatText('ação'), 'ação');
});

test('apelido vira uma linha de até 64 caracteres', () => {
  assert.equal(sanitizeNickname('  Ana\nMaria‮  '), 'Ana Maria');
  assert.equal(chatLength(sanitizeNickname('x'.repeat(200))), 64);
});

test('prepareOutgoing: vazia, só espaços, no limite e acima do limite', () => {
  assert.deepEqual(prepareOutgoing(''), { ok: false, reason: 'empty', length: 0 });
  assert.deepEqual(prepareOutgoing('   \n\t '), { ok: false, reason: 'empty', length: 0 });
  assert.deepEqual(prepareOutgoing('x'.repeat(CHAT_MAX_LENGTH)), { ok: true, text: 'x'.repeat(CHAT_MAX_LENGTH) });
  const over = prepareOutgoing('😀'.repeat(CHAT_MAX_LENGTH + 1));
  assert.equal(over.ok, false);
  assert.equal(!over.ok && over.reason, 'too-long');
});

test('prepareIncoming: corta mensagens enormes de outro cliente e ignora vazias', () => {
  const big = prepareIncoming('é'.repeat(60_000));
  assert.ok(big);
  assert.equal(big.truncated, true);
  assert.equal(chatLength(big.text), CHAT_MAX_LENGTH);
  assert.equal(prepareIncoming('\u0000‮  '), null);
  assert.deepEqual(prepareIncoming('oi'), { text: 'oi', truncated: false });
});

test('formatChatTime mostra HH:mm', () => {
  assert.match(formatChatTime(Date.UTC(2026, 11, 1, 15, 7)), /^\d{2}:\d{2}$/);
});

test('TokenBucket: rajada, reposição e tempo de espera', () => {
  const b = new TokenBucket(1, 2, 0);
  assert.equal(b.take(0), true);
  assert.equal(b.take(0), true);
  assert.equal(b.take(0), false);
  assert.equal(b.msUntilToken(0), 1000);
  assert.equal(b.take(999), false);
  assert.equal(b.take(1000), true);
});

// ---------------------------------------------------------------------------
// Envio e recebimento
// ---------------------------------------------------------------------------

test('dois participantes: enviar e receber, com eco local e apelido do autor', () => {
  const room = new FakeRoom(new FakeClock());
  const ana = participant(room, 'id-ana', 'Ana');
  const bia = participant(room, 'id-bia', 'Bia');
  ana.connect();
  bia.connect();

  assert.equal(ana.session.send('oi, Bia!').ok, true);
  assert.equal(bia.session.send('oi 👋').ok, true);

  assert.deepEqual(texts(ana.session), ['Você: oi, Bia!', 'Bia: oi 👋']);
  assert.deepEqual(texts(bia.session), ['Ana: oi, Bia!', 'Você: oi 👋']);
  const own = messages(ana.session.getSnapshot().entries)[0];
  assert.equal(own.own, true);
  assert.equal(own.status, 'sent');
  // O que vai no fio é só { message, timestamp } (protocol.md).
  assert.deepEqual(Object.keys(room.wire[0].payload).sort(), ['message', 'timestamp']);
  assert.equal(typeof room.wire[0].payload.timestamp, 'number');
});

test('três participantes: todos recebem, ninguém recebe a própria mensagem duas vezes', () => {
  const room = new FakeRoom(new FakeClock());
  const [a, b, c] = [participant(room, 'a', 'Ana'), participant(room, 'b', 'Bia'), participant(room, 'c', 'Caio')];
  a.connect();
  b.connect();
  c.connect();
  c.session.send('cheguei');
  assert.deepEqual(texts(a.session), ['Caio: cheguei']);
  assert.deepEqual(texts(b.session), ['Caio: cheguei']);
  assert.deepEqual(texts(c.session), ['Você: cheguei']);
});

test('mensagem longa (no limite) chega inteira; acima do limite é recusada sem enviar', () => {
  const room = new FakeRoom(new FakeClock());
  const ana = participant(room, 'a', 'Ana');
  const bia = participant(room, 'b', 'Bia');
  ana.connect();
  bia.connect();
  const long = 'Lorem ipsum 🎮 '.repeat(100);
  const fitted = Array.from(long).slice(0, CHAT_MAX_LENGTH).join('').trim();
  assert.equal(ana.session.send(fitted).ok, true);
  assert.equal(messages(bia.session.getSnapshot().entries)[0].text, fitted);

  const result = ana.session.send(long);
  assert.deepEqual(result, { ok: false, reason: 'too-long' });
  assert.equal(room.wire.length, 1);
});

test('caracteres especiais e emojis chegam iguais do outro lado', () => {
  const room = new FakeRoom(new FakeClock());
  const ana = participant(room, 'a', 'Ana');
  const bia = participant(room, 'b', 'Bia');
  ana.connect();
  bia.connect();
  const text = '<script>alert("x")</script> ção ñ 😀👨‍👩‍👧 &amp; \\n `code`';
  ana.session.send(text);
  assert.equal(messages(bia.session.getSnapshot().entries)[0].text, text);
});

test('autor desconhecido aparece como "Participante" (sem expor o id)', () => {
  const s = new ChatSession({ clock: new FakeClock(), transport: { send: () => true } });
  s.handleOpen();
  s.handleChat('3f9c2a1e-uuid', 'olá');
  const m = messages(s.getSnapshot().entries)[0];
  assert.equal(m.author, 'Participante');
});

// ---------------------------------------------------------------------------
// Anti-spam
// ---------------------------------------------------------------------------

test('limite local recusa rajadas antes do servidor descartar em silêncio', () => {
  const clock = new FakeClock();
  const room = new FakeRoom(clock);
  const ana = participant(room, 'a', 'Ana');
  const bia = participant(room, 'b', 'Bia');
  ana.connect();
  bia.connect();

  const results = Array.from({ length: 20 }, (_, i) => ana.session.send(`spam ${i}`));
  assert.equal(results.filter((r) => r.ok).length, CHAT_RATE_BURST);
  const refused = results.find((r) => !r.ok);
  assert.equal(refused && !refused.ok && refused.reason, 'rate-limited');
  assert.ok(refused && !refused.ok && (refused.retryInMs ?? 0) > 0);

  // Uso contínuo no ritmo permitido nunca é descartado pelo servidor.
  for (let i = 0; i < 30; i++) {
    clock.advance(1_000);
    assert.equal(ana.session.send(`ritmo ${i}`).ok, true);
  }
  assert.equal(room.dropped, 0);
  assert.equal(messages(bia.session.getSnapshot().entries).length, CHAT_RATE_BURST + 30);
});

// ---------------------------------------------------------------------------
// Desconexão, reconexão e falhas
// ---------------------------------------------------------------------------

test('offline: mensagem fica pendente e sai ao reconectar, no ritmo do limite', () => {
  const clock = new FakeClock();
  const room = new FakeRoom(clock);
  const ana = participant(room, 'a1', 'Ana');
  const bia = participant(room, 'b', 'Bia');
  ana.connect();
  bia.connect();
  clock.advance(CHAT_SYNC_WINDOW_MS);

  ana.drop();
  // A queda não vira linha no chat (vai para o indicador de status).
  assert.ok(!systems(ana.session.getSnapshot().entries).some((t) => t.includes('Conexão')));
  assert.ok(systems(bia.session.getSnapshot().entries).includes('Ana saiu da sala'));

  for (let i = 0; i < 8; i++) assert.equal(ana.session.send(`offline ${i}`).ok, true);
  assert.ok(messages(ana.session.getSnapshot().entries).every((m) => m.status === 'pending'));
  assert.equal(room.wire.length, 0);

  clock.advance(2_000);
  ana.connect('a2'); // reconexão = id novo (protocol.md)
  assert.ok(!systems(ana.session.getSnapshot().entries).some((t) => t.includes('Conexão')));
  // Rajada local de 5 sai já; o resto a 1/s.
  assert.equal(room.wire.length, CHAT_RATE_BURST);
  clock.advance(3_000);
  assert.equal(room.wire.length, 8);
  assert.equal(room.dropped, 0);
  assert.ok(messages(ana.session.getSnapshot().entries).every((m) => m.status === 'sent'));
  assert.deepEqual(
    messages(bia.session.getSnapshot().entries).map((m) => m.text),
    Array.from({ length: 8 }, (_, i) => `offline ${i}`),
  );
  assert.equal(messages(bia.session.getSnapshot().entries)[0].author, 'Ana');
});

test('quedas repetidas não geram linhas no chat e a pendente sai ao reconectar', () => {
  const clock = new FakeClock();
  const room = new FakeRoom(clock);
  const ana = participant(room, 'a0', 'Ana');
  ana.connect();
  clock.advance(CHAT_SYNC_WINDOW_MS);
  const before = systems(ana.session.getSnapshot().entries).length;

  for (let i = 1; i <= 10; i++) {
    ana.drop();
    clock.advance(1_000);
    ana.connect(`a${i}`);
  }
  assert.equal(systems(ana.session.getSnapshot().entries).length, before, 'nenhuma linha nova de sistema');

  ana.drop();
  assert.equal(ana.session.send('oi').ok, true);
  assert.equal(messages(ana.session.getSnapshot().entries)[0].status, 'pending');
  ana.connect('a11');
  assert.equal(messages(ana.session.getSnapshot().entries)[0].status, 'sent');
});

test('pendente por mais que o limite vira "não enviada"; tentar de novo reenvia no fim', () => {
  const clock = new FakeClock();
  const room = new FakeRoom(clock);
  const ana = participant(room, 'a1', 'Ana');
  const bia = participant(room, 'b', 'Bia');
  ana.connect();
  bia.connect();
  ana.drop();

  assert.equal(ana.session.send('perdida?').ok, true);
  clock.advance(CHAT_PENDING_TTL_MS + 6_000);
  const failed = messages(ana.session.getSnapshot().entries).find((m) => m.text === 'perdida?');
  assert.equal(failed?.status, 'failed');

  // Retry offline: volta a pendente.
  assert.equal(ana.session.retry(failed!.id).ok, true);
  ana.connect('a2');
  const after = messages(ana.session.getSnapshot().entries).filter((m) => m.text === 'perdida?');
  assert.equal(after.length, 1);
  assert.equal(after[0].status, 'sent');
  assert.equal(messages(bia.session.getSnapshot().entries).at(-1)?.text, 'perdida?');
});

test('falha do socket marca "não enviada"; descartar remove; fila offline tem limite', () => {
  const clock = new FakeClock();
  let fail = true;
  const s = new ChatSession({ clock, transport: { send: () => !fail } });
  s.handleOpen();
  assert.equal(s.send('x').ok, true);
  const m = messages(s.getSnapshot().entries)[0];
  assert.equal(m.status, 'failed');
  s.discard(m.id);
  assert.equal(messages(s.getSnapshot().entries).length, 0);

  fail = false;
  s.handleConnectionLost();
  for (let i = 0; i < CHAT_OUTBOX_LIMIT; i++) assert.equal(s.send(`m${i}`).ok, true);
  assert.deepEqual(s.send('demais'), { ok: false, reason: 'outbox-full' });
});

test('entrada recusada (4001-4004): pendentes falham e não há como enviar', () => {
  const s = new ChatSession({ clock: new FakeClock(), transport: { send: () => true } });
  s.send('antes de conectar');
  s.handleClosed();
  assert.equal(messages(s.getSnapshot().entries)[0].status, 'failed');
  assert.deepEqual(s.send('depois'), { ok: false, reason: 'unavailable' });
  assert.equal(s.getSnapshot().closed, true);
});

// ---------------------------------------------------------------------------
// Entrada/saída de participantes
// ---------------------------------------------------------------------------

test('sync inicial vira "Também aqui", não uma série de "entrou"', () => {
  const clock = new FakeClock();
  const room = new FakeRoom(clock);
  const a = participant(room, 'a', 'Ana');
  const b = participant(room, 'b', 'Bia');
  const c = participant(room, 'c', 'Caio');
  a.connect();
  clock.advance(CHAT_SYNC_WINDOW_MS);
  b.connect();
  clock.advance(CHAT_SYNC_WINDOW_MS);
  c.connect();
  clock.advance(CHAT_SYNC_WINDOW_MS);

  assert.deepEqual(systems(a.session.getSnapshot().entries), [
    'Você entrou na sala. Ninguém mais por aqui ainda.',
    'Bia entrou na sala',
    'Caio entrou na sala',
  ]);
  assert.deepEqual(systems(c.session.getSnapshot().entries), ['Você entrou na sala. Também aqui: Ana, Bia.']);

  room.leave('b');
  assert.equal(systems(a.session.getSnapshot().entries).at(-1), 'Bia saiu da sala');
  // user-left de id desconhecido é ignorado.
  a.session.handleUserLeft('fantasma');
  assert.equal(systems(a.session.getSnapshot().entries).at(-1), 'Bia saiu da sala');
});

// ---------------------------------------------------------------------------
// Não lidas e histórico
// ---------------------------------------------------------------------------

test('não lidas contam só mensagens dos outros fora da vista e zeram ao ver', () => {
  const room = new FakeRoom(new FakeClock());
  const ana = participant(room, 'a', 'Ana');
  const bia = participant(room, 'b', 'Bia');
  ana.connect();
  bia.connect();

  bia.session.send('1');
  bia.session.send('2');
  ana.session.send('minha'); // própria não conta
  assert.equal(ana.session.getSnapshot().unread, 2);

  ana.session.setViewing(true);
  assert.equal(ana.session.getSnapshot().unread, 0);
  bia.session.send('3');
  assert.equal(ana.session.getSnapshot().unread, 0); // vendo: já lida

  ana.session.setViewing(false);
  bia.session.send('4');
  assert.equal(ana.session.getSnapshot().unread, 1);
});

test('entrada de alguém conta como não lida com o painel fechado (e não com ele aberto)', () => {
  const clock = new FakeClock();
  const room = new FakeRoom(clock);
  const ana = participant(room, 'a', 'Ana');
  ana.connect();
  clock.advance(CHAT_SYNC_WINDOW_MS);

  participant(room, 'b', 'Bia').connect();
  assert.equal(ana.session.getSnapshot().unread, 1);

  ana.session.setViewing(true);
  participant(room, 'c', 'Caio').connect();
  assert.equal(ana.session.getSnapshot().unread, 0);
});

test('entrada durante a sincronização inicial não conta nem dispara aviso; depois, dispara entrada e saída', () => {
  const clock = new FakeClock();
  const events: string[] = [];
  const session = new ChatSession({
    clock,
    transport: { send: () => true },
    onParticipantEvent: (e) => events.push(`${e.kind}:${e.userId}:${e.name}`),
  });
  session.handleOpen();
  session.handleUserJoined('b', 'Bia'); // já estava na sala
  assert.equal(session.getSnapshot().unread, 0);
  assert.deepEqual(events, []);

  clock.advance(CHAT_SYNC_WINDOW_MS);
  session.handleUserJoined('c', 'Caio');
  session.handleUserLeft('b');
  session.handleUserLeft('desconhecido'); // nunca visto: nada
  assert.deepEqual(events, ['joined:c:Caio', 'left:b:Bia']);
});

test('um onParticipantEvent que lança erro não quebra o chat', () => {
  const clock = new FakeClock();
  const session = new ChatSession({
    clock,
    transport: { send: () => true },
    onParticipantEvent: () => {
      throw new Error('boom');
    },
  });
  session.handleOpen();
  clock.advance(CHAT_SYNC_WINDOW_MS);
  const original = console.error;
  console.error = () => undefined;
  try {
    session.handleUserJoined('c', 'Caio');
  } finally {
    console.error = original;
  }
  assert.ok(systems(session.getSnapshot().entries).includes('Caio entrou na sala'));
});

test('histórico da sessão: preservado na reconexão e limitado em memória', () => {
  const clock = new FakeClock();
  const room = new FakeRoom(clock);
  const ana = participant(room, 'a1', 'Ana');
  const bia = participant(room, 'b', 'Bia');
  ana.connect();
  bia.connect();
  bia.session.send('antes da queda');
  ana.drop();
  ana.connect('a2');
  assert.ok(texts(ana.session).includes('Bia: antes da queda'));

  const s = new ChatSession({ clock, transport: { send: () => true } });
  s.handleOpen();
  for (let i = 0; i < CHAT_HISTORY_LIMIT + 50; i++) s.handleChat('x', `m${i}`);
  const entries = s.getSnapshot().entries;
  assert.equal(entries.length, CHAT_HISTORY_LIMIT);
  assert.equal(messages(entries).at(-1)?.text, `m${CHAT_HISTORY_LIMIT + 49}`);
});

test('snapshot é imutável e só muda quando algo muda (useSyncExternalStore)', () => {
  const s = new ChatSession({ clock: new FakeClock(), transport: { send: () => true } });
  let calls = 0;
  const off = s.subscribe(() => (calls += 1));
  const first = s.getSnapshot();
  assert.equal(s.getSnapshot(), first);
  s.handleOpen();
  assert.notEqual(s.getSnapshot(), first);
  assert.ok(calls > 0);
  off();
  const before = calls;
  s.handleChat('x', 'y');
  assert.equal(calls, before);
});

// ---------------------------------------------------------------------------
// Troca de canal na mesma conexão (channel_switch)
// ---------------------------------------------------------------------------

test('trocar de sala zera o chat como uma entrada nova, sem "Conexão restabelecida"', () => {
  const clock = new FakeClock();
  const sent: string[] = [];
  const session = new ChatSession({
    clock,
    transport: {
      send: (payload) => {
        sent.push(payload.message);
        return true;
      },
    },
  });
  session.handleOpen();
  session.handleUserJoined('u2', 'Bia');
  clock.advance(CHAT_SYNC_WINDOW_MS + 1);
  assert.equal(session.send('oi sala velha').ok, true);
  session.handleChat('u2', 'resposta');
  assert.ok(session.getSnapshot().entries.length >= 2);
  assert.equal(session.getSnapshot().unread, 1);

  session.handleRoomSwitch();

  const after = session.getSnapshot();
  assert.equal(after.connected, true);
  assert.equal(after.unread, 0);
  assert.equal(after.entries.length, 0, 'o histórico da sala antiga não vai para a nova');

  // A sala nova anuncia quem está nela pelo sync; depois da janela vira a mensagem de entrada.
  session.handleUserJoined('u3', 'Caio');
  clock.advance(CHAT_SYNC_WINDOW_MS + 1);
  const texts = session
    .getSnapshot()
    .entries.filter((e) => e.kind === 'system')
    .map((e) => e.text);
  assert.deepEqual(texts, ['Você entrou na sala. Também aqui: Caio.']);
  assert.equal(texts.some((t) => t.includes('restabelecida')), false);

  // Quem saiu da sala antiga não deixa rastro na nova, e mensagens novas seguem normais.
  session.handleUserLeft('u2');
  assert.equal(session.getSnapshot().entries.filter((e) => e.kind === 'system').length, 1);
  assert.equal(session.send('oi sala nova').ok, true);
  assert.deepEqual(sent, ['oi sala velha', 'oi sala nova']);
});

test('trocar de sala descarta mensagens que esperavam na fila de envio', () => {
  const clock = new FakeClock();
  const sent: string[] = [];
  const session = new ChatSession({
    clock,
    transport: {
      send: (payload) => {
        sent.push(payload.message);
        return true;
      },
    },
  });
  session.handleOpen();
  session.handleConnectionLost();
  assert.equal(session.send('para a sala antiga').ok, true); // fica na fila: offline

  session.handleRoomSwitch();
  clock.advance(5_000);

  assert.deepEqual(sent, [], 'a fila da sala antiga não pode vazar para a sala nova');
});