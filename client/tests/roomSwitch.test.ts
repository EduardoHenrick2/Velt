// Troca de sala na mesma conexão: lógica do RoomSwitcher e contrato com o protocolo.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CHANNEL_SWITCH_TYPE,
  RoomSwitcher,
  SWITCH_ACK_TIMEOUT_MS,
  type RoomSwitcherDeps,
} from '../src/services/roomSwitch.ts';

interface Harness {
  switcher: RoomSwitcher;
  sent: string[];
  events: string[];
  clock: { now: number };
  /** Avança o relógio e dispara os timers vencidos. */
  advance: (ms: number) => void;
  failSend: () => void;
}

function harness(): Harness {
  const clock = { now: 1_000 };
  const sent: string[] = [];
  const events: string[] = [];
  const timers: { id: number; at: number; fn: () => void }[] = [];
  let nextId = 1;
  let sendOk = true;

  const deps: RoomSwitcherDeps = {
    timers: {
      set: (fn, ms) => {
        const id = nextId++;
        timers.push({ id, at: clock.now + ms, fn });
        return id;
      },
      clear: (handle) => {
        const i = timers.findIndex((t) => t.id === handle);
        if (i >= 0) timers.splice(i, 1);
      },
    },
    now: () => clock.now,
    send: (frame) => {
      if (!sendOk) return false;
      sent.push(frame);
      return true;
    },
    onSwitching: (switching) => events.push(`switching:${switching}`),
    onRoomChange: () => events.push('room-change'),
    onGiveUp: () => events.push('give-up'),
  };
  const switcher = new RoomSwitcher(deps);
  return {
    switcher,
    sent,
    events,
    clock,
    advance: (ms) => {
      clock.now += ms;
      for (const t of timers.filter((x) => x.at <= clock.now)) {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
    },
    failSend: () => {
      sendOk = false;
    },
  };
}

const msg = (type: string, room: string, sender: string) => ({ type, room, sender });

test('o tipo da mensagem é o mesmo do protocolo (types/protocol.ts)', () => {
  const source = readFileSync(new URL('../src/types/protocol.ts', import.meta.url), 'utf8');
  assert.ok(source.includes(`ChannelSwitch = '${CHANNEL_SWITCH_TYPE}'`));
});

test('pedir a sala em que já está não envia nada', () => {
  const h = harness();
  h.switcher.attach('  sala-a ');
  assert.equal(h.switcher.room, 'sala-a'); // o servidor só remove espaços das pontas
  assert.equal(h.switcher.request('sala-a', '', true, 'me'), 'none');
  assert.equal(h.switcher.request(' sala-a', '', true, 'me'), 'none');
  assert.deepEqual(h.sent, []);
  assert.equal(h.switcher.switching, false);
});

test('sem socket aberto não envia: a próxima conexão já entra na sala certa', () => {
  const h = harness();
  h.switcher.attach('a');
  assert.equal(h.switcher.request('b', '', false, 'me'), 'none');
  assert.deepEqual(h.sent, []);
  h.switcher.attach('b'); // a reconexão usa a sala atual
  assert.equal(h.switcher.room, 'b');
});

test('o pedido leva só o destino, e a senha só quando existe', () => {
  const h = harness();
  h.switcher.attach('a');
  assert.equal(h.switcher.request('b', '', true, 'me'), 'sent');
  const open = JSON.parse(h.sent[0]) as { type: string; payload: Record<string, unknown> };
  assert.equal(open.type, CHANNEL_SWITCH_TYPE);
  assert.deepEqual(open.payload, { to: 'b' });

  assert.equal(h.switcher.request('c', 's3nha', true, 'me'), 'sent');
  assert.deepEqual((JSON.parse(h.sent[1]) as { payload: unknown }).payload, { to: 'c', password: 's3nha' });
});

test('ao pedir: zera o estado da sala antes de enviar e passa a aceitar só a sala nova', () => {
  const h = harness();
  h.switcher.attach('a');
  h.switcher.request('b', '', true, 'me');

  assert.deepEqual(h.events, ['switching:true', 'room-change']);
  assert.equal(h.switcher.switching, true);
  assert.equal(h.switcher.room, 'b');
  // O que já estava na fila vindo da sala antiga é descartado.
  assert.equal(h.switcher.accepts(msg('offer', 'a', 'peer')), false);
  assert.equal(h.switcher.accepts(msg('user-joined', 'b', 'peer')), true);
});

test('o aviso de conclusão encerra a troca, informa o tempo e é consumido', () => {
  const h = harness();
  h.switcher.attach('a');
  h.switcher.request('b', '', true, 'me');
  h.advance(240);

  assert.equal(h.switcher.handleAck(msg(CHANNEL_SWITCH_TYPE, 'b', 'me'), 'me'), 240);
  assert.equal(h.switcher.switching, false);
  assert.deepEqual(h.events.slice(-1), ['switching:false']);
  // Concluída: o timer de desistência não dispara.
  h.advance(SWITCH_ACK_TIMEOUT_MS * 2);
  assert.equal(h.events.includes('give-up'), false);
});

test('channel_switch de outra pessoa ou de outra sala não é o aviso', () => {
  const h = harness();
  h.switcher.attach('a');
  h.switcher.request('b', '', true, 'me');

  // Alguém da sala antiga que saiu (não é o nosso id).
  assert.equal(h.switcher.handleAck(msg(CHANNEL_SWITCH_TYPE, 'b', 'outro'), 'me'), null);
  // Aviso de uma troca anterior que perdemos a corrida (sala já não é a atual).
  assert.equal(h.switcher.handleAck(msg(CHANNEL_SWITCH_TYPE, 'a', 'me'), 'me'), null);
  assert.equal(h.switcher.handleAck(msg('user-joined', 'b', 'me'), 'me'), null);
  assert.equal(h.switcher.switching, true);
});

test('trocas em sequência: só o aviso da última conclui', () => {
  const h = harness();
  h.switcher.attach('a');
  h.switcher.request('b', '', true, 'me');
  h.switcher.request('c', '', true, 'me');
  assert.equal(h.sent.length, 2);

  assert.equal(h.switcher.handleAck(msg(CHANNEL_SWITCH_TYPE, 'b', 'me'), 'me'), null); // aviso atrasado de b
  assert.equal(h.switcher.switching, true);
  assert.notEqual(h.switcher.handleAck(msg(CHANNEL_SWITCH_TYPE, 'c', 'me'), 'me'), null);
  assert.equal(h.switcher.switching, false);
});

test('sem aviso a tempo, desiste e pede um socket novo', () => {
  const h = harness();
  h.switcher.attach('a');
  h.switcher.request('b', '', true, 'me');

  h.advance(SWITCH_ACK_TIMEOUT_MS - 1);
  assert.equal(h.events.includes('give-up'), false);
  h.advance(1);
  assert.deepEqual(h.events.slice(-2), ['switching:false', 'give-up']);
  assert.equal(h.switcher.room, 'b'); // o novo socket entra na sala de destino
});

test('falha ao enviar: pede reconexão e não deixa a troca pendente', () => {
  const h = harness();
  h.switcher.attach('a');
  h.failSend();
  assert.equal(h.switcher.request('b', '', true, 'me'), 'reconnect');
  assert.equal(h.switcher.switching, false);
});

test('servidor sem suporte (4003 logo após o pedido): reconecta e não tenta de novo', () => {
  const h = harness();
  h.switcher.attach('a');
  h.switcher.request('b', '', true, 'me');

  assert.equal(h.switcher.handleClose(4003), 'unsupported');
  h.switcher.attach('b'); // socket novo, já na sala nova
  assert.equal(h.switcher.request('c', '', true, 'me'), 'reconnect'); // sem mandar o pedido
  assert.equal(h.sent.length, 1);
});

test('fechamentos comuns não marcam o servidor como sem suporte', () => {
  const h = harness();
  h.switcher.attach('a');
  assert.equal(h.switcher.handleClose(4003), 'normal'); // 4003 sem troca pendente é outro erro
  h.switcher.attach('a');
  h.switcher.request('b', '', true, 'me');
  assert.equal(h.switcher.handleClose(1006), 'normal');
  assert.equal(h.switcher.switching, false);
  h.switcher.attach('b');
  assert.equal(h.switcher.request('c', '', true, 'me'), 'sent');
});

test('detach cancela a troca pendente e o timer', () => {
  const h = harness();
  h.switcher.attach('a');
  h.switcher.request('b', '', true, 'me');
  h.switcher.detach();
  assert.equal(h.switcher.switching, false);
  h.advance(SWITCH_ACK_TIMEOUT_MS * 2);
  assert.equal(h.events.includes('give-up'), false);
});
