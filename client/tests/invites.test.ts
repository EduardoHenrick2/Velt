// Presença, lista de membros e textos dos convites.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redirectTarget } from '../src/pages/redirectTarget.ts';
import {
  applyMemberUpdate,
  buildPresenceUrl,
  groupByRole,
  parsePresenceEvent,
} from '../src/services/presence.ts';
import type { PresenceEvent } from '../src/services/presence.ts';
import { formatExpiry, formatUses } from '../src/services/inviteFormat.ts';
import type { Member } from '../src/types/api.ts';

function member(userId: string, username: string, role: Member['role']): Member {
  return { userId, username, avatarUrl: null, role, status: 'online' };
}

function event(userId: string, status: PresenceEvent['status'], role: Member['role'] = 'member'): PresenceEvent {
  return { type: 'member_update', serverId: 's1', userId, username: userId, avatarUrl: null, role, status };
}

const WIRE = {
  type: 'member_update',
  serverId: 's1',
  userId: 'u1',
  username: 'ana',
  avatarUrl: null,
  role: 'owner',
  status: 'online',
};

test('lê um member_update do servidor', () => {
  assert.deepEqual(parsePresenceEvent(JSON.stringify(WIRE)), WIRE);
  // avatarUrl ausente vira null; campos extras não passam.
  const parsed = parsePresenceEvent(JSON.stringify({ ...WIRE, avatarUrl: undefined, extra: 1 }));
  assert.equal(parsed?.avatarUrl, null);
  assert.equal(Object.hasOwn(parsed ?? {}, 'extra'), false);
});

test('mensagem malformada ou de outro tipo é ignorada', () => {
  assert.equal(parsePresenceEvent('lixo'), null);
  assert.equal(parsePresenceEvent('null'), null);
  assert.equal(parsePresenceEvent(JSON.stringify({ ...WIRE, type: 'chat' })), null);
  assert.equal(parsePresenceEvent(JSON.stringify({ ...WIRE, status: 'away' })), null);
  assert.equal(parsePresenceEvent(JSON.stringify({ ...WIRE, role: 'god' })), null);
  assert.equal(parsePresenceEvent(JSON.stringify({ ...WIRE, userId: '' })), null);
  assert.equal(parsePresenceEvent(JSON.stringify({ ...WIRE, serverId: 7 })), null);
});

test('online entra na lista, ordenado por cargo e nome; offline sai', () => {
  let list: Member[] = [member('o', 'dono', 'owner')];
  list = applyMemberUpdate(list, event('z', 'online'));
  list = applyMemberUpdate(list, event('b', 'online'));
  list = applyMemberUpdate(list, event('a', 'online', 'admin'));
  assert.deepEqual(
    list.map((m) => m.userId),
    ['o', 'a', 'b', 'z'],
  );
  list = applyMemberUpdate(list, event('b', 'offline'));
  assert.deepEqual(
    list.map((m) => m.userId),
    ['o', 'a', 'z'],
  );
});

test('o mesmo online duas vezes não duplica e atualiza o cargo', () => {
  const before = [member('a', 'a', 'member')];
  const after = applyMemberUpdate(before, event('a', 'online', 'admin'));
  assert.equal(after.length, 1);
  assert.equal(after[0].role, 'admin');
  assert.equal(before[0].role, 'member', 'a lista recebida não é alterada');
});

test('offline de quem não está na lista não muda nada', () => {
  assert.deepEqual(applyMemberUpdate([member('a', 'a', 'member')], event('x', 'offline')).length, 1);
});

test('agrupa por cargo na ordem Dono, Admin, Membro, sem grupos vazios', () => {
  const groups = groupByRole([
    member('m2', 'zeca', 'member'),
    member('o', 'dono', 'owner'),
    member('m1', 'ana', 'member'),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.role, g.members.map((m) => m.username)]),
    [
      ['owner', ['dono']],
      ['member', ['ana', 'zeca']],
    ],
  );
  assert.deepEqual(groupByRole([]), []);
});

test('a URL de presença usa o mesmo servidor e leva o token', () => {
  const url = new URL(buildPresenceUrl('wss://signal.example.com', 'a.b.c'));
  assert.equal(url.protocol, 'wss:');
  assert.equal(url.pathname, '/ws/presence');
  assert.equal(url.searchParams.get('token'), 'a.b.c');
});

test('validade do convite em texto', () => {
  const now = Date.UTC(2026, 5, 1, 12, 0, 0);
  const at = (ms: number): string => new Date(now + ms).toISOString();
  assert.equal(formatExpiry(at(-1000), now), 'expirado');
  assert.equal(formatExpiry('lixo', now), 'expirado');
  assert.equal(formatExpiry(at(12 * 60_000), now), 'expira em 12 min');
  assert.equal(formatExpiry(at(23 * 3_600_000), now), 'expira em 23 h');
  assert.equal(formatExpiry(at(6 * 24 * 3_600_000), now), 'expira em 6 d');
});

test('usos do convite em texto', () => {
  assert.equal(formatUses(0, null), '0 usos');
  assert.equal(formatUses(1, null), '1 uso');
  assert.equal(formatUses(3, 10), '3 de 10 usos');
  assert.equal(formatUses(0, 1), '0 de 1 uso');
});

test('depois do login volta ao convite, mas só a caminhos internos', () => {
  assert.equal(redirectTarget({ from: '/invite/AB3XK7' }), '/invite/AB3XK7');
  assert.equal(redirectTarget({ from: '/app' }), '/app');
  assert.equal(redirectTarget({ from: '/application' }), '/app');
  assert.equal(redirectTarget({ from: '//evil.example.com/invite/x' }), '/app');
  assert.equal(redirectTarget({ from: 'https://evil.example.com/invite/x' }), '/app');
});
