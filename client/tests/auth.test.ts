// Sessão de login, validação de formulários e URL de conexão com token.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSession,
  isTokenExpired,
  loadSession,
  msUntilExpiry,
  readClaims,
  saveSession,
  SESSION_KEY,
  tokenUserId,
} from '../src/services/authSession.ts';
import type { StorageLike } from '../src/services/authSession.ts';
import {
  validateEmail,
  validatePassword,
  validateServerName,
  validateUsername,
} from '../src/services/authValidation.ts';
import { buildSignalingUrl, redactSignalingUrl } from '../src/services/signalingUrl.ts';
import { redirectTarget } from '../src/pages/redirectTarget.ts';

const USER = {
  id: '11111111-1111-1111-1111-111111111111',
  username: 'ana',
  email: 'ana@example.com',
  avatarUrl: null,
  createdAt: '2026-01-01T00:00:00Z',
};

/** JWT sem assinatura verificável: o cliente só lê as claims. */
function fakeToken(claims: Record<string, unknown>): string {
  const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.assinatura`;
}

const NOW = Date.UTC(2026, 5, 1);
const inOneHour = Math.floor(NOW / 1000) + 3600;

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: (key) => {
      delete data[key];
    },
  };
}

test('lê sub, username e exp do token', () => {
  const token = fakeToken({ sub: USER.id, username: 'ana', exp: inOneHour });
  assert.deepEqual(readClaims(token), { sub: USER.id, username: 'ana', exp: inOneHour });
  assert.equal(tokenUserId(token), USER.id);
});

test('token malformado ou incompleto não vira claims', () => {
  assert.equal(readClaims('lixo'), null);
  assert.equal(readClaims(fakeToken({ username: 'ana', exp: inOneHour })), null);
  assert.equal(readClaims(fakeToken({ sub: USER.id, exp: inOneHour })), null);
  assert.equal(readClaims(fakeToken({ sub: USER.id, username: 'ana' })), null);
  assert.equal(tokenUserId('lixo'), null);
});

test('expiração: vencido, quase vencendo (margem) e válido', () => {
  const valid = fakeToken({ sub: USER.id, username: 'ana', exp: inOneHour });
  const expired = fakeToken({ sub: USER.id, username: 'ana', exp: Math.floor(NOW / 1000) - 1 });
  const aboutToExpire = fakeToken({ sub: USER.id, username: 'ana', exp: Math.floor(NOW / 1000) + 10 });
  assert.equal(isTokenExpired(valid, NOW), false);
  assert.equal(isTokenExpired(expired, NOW), true);
  assert.equal(isTokenExpired(aboutToExpire, NOW), true);
  assert.equal(isTokenExpired('lixo', NOW), true);
  assert.equal(msUntilExpiry(valid, NOW), 3_600_000);
  assert.equal(msUntilExpiry(expired, NOW), 0);
});

test('salva, recarrega e apaga a sessão', () => {
  const storage = memoryStorage();
  const token = fakeToken({ sub: USER.id, username: 'ana', exp: inOneHour });
  saveSession(storage, { token, user: USER });
  assert.deepEqual(loadSession(storage, NOW), { token, user: USER });
  clearSession(storage);
  assert.equal(loadSession(storage, NOW), null);
});

test('sessão vencida, corrompida ou de outra conta é descartada', () => {
  const expired = fakeToken({ sub: USER.id, username: 'ana', exp: Math.floor(NOW / 1000) - 5 });
  const other = fakeToken({ sub: 'outra-conta', username: 'bia', exp: inOneHour });
  const good = fakeToken({ sub: USER.id, username: 'ana', exp: inOneHour });
  assert.equal(loadSession(memoryStorage({ [SESSION_KEY]: JSON.stringify({ token: expired, user: USER }) }), NOW), null);
  assert.equal(loadSession(memoryStorage({ [SESSION_KEY]: JSON.stringify({ token: other, user: USER }) }), NOW), null);
  assert.equal(loadSession(memoryStorage({ [SESSION_KEY]: '{nao é json' }), NOW), null);
  assert.equal(loadSession(memoryStorage({ [SESSION_KEY]: JSON.stringify({ token: good }) }), NOW), null);
  assert.equal(loadSession(memoryStorage({ [SESSION_KEY]: 'null' }), NOW), null);
  assert.equal(loadSession(null, NOW), null);
});

test('armazenamento que lança não derruba o app', () => {
  const broken: StorageLike = {
    getItem: () => {
      throw new Error('bloqueado');
    },
    setItem: () => {
      throw new Error('cota');
    },
    removeItem: () => {
      throw new Error('bloqueado');
    },
  };
  const token = fakeToken({ sub: USER.id, username: 'ana', exp: inOneHour });
  assert.equal(loadSession(broken, NOW), null);
  assert.doesNotThrow(() => saveSession(broken, { token, user: USER }));
  assert.doesNotThrow(() => clearSession(broken));
});

test('a URL do WebSocket leva o token e o log esconde o valor', () => {
  const token = fakeToken({ sub: USER.id, username: 'ana', exp: inOneHour });
  const url = buildSignalingUrl('wss://signal.example.com', 'canal-1', USER.id, 'ana', '', token);
  assert.equal(new URL(url).searchParams.get('token'), token);
  assert.equal(new URL(url).searchParams.has('password'), false);

  const redacted = redactSignalingUrl(buildSignalingUrl('wss://signal.example.com', 'canal-1', USER.id, 'ana', 'segredo', token));
  assert.equal(redacted.includes(token), false);
  assert.equal(redacted.includes('segredo'), false);
  assert.equal(new URL(redacted).searchParams.get('token'), '***');
  assert.equal(new URL(redacted).searchParams.get('room'), 'canal-1');

  // Sem token, a URL continua igual à do modo anônimo.
  assert.equal(new URL(buildSignalingUrl('wss://signal.example.com', 'r', 'u', 'n')).searchParams.has('token'), false);
});

test('validação do usuário, e-mail e senha acompanha o servidor', () => {
  assert.equal(validateUsername('ana_01'), null);
  assert.notEqual(validateUsername('ab'), null);
  assert.notEqual(validateUsername('a'.repeat(33)), null);
  assert.notEqual(validateUsername('com espaço'), null);

  assert.equal(validateEmail('ana@example.com'), null);
  assert.notEqual(validateEmail('ana@'), null);
  assert.notEqual(validateEmail('ana example@x.com'), null);

  assert.equal(validatePassword('12345678'), null);
  assert.notEqual(validatePassword('1234567'), null);
  assert.equal(validatePassword('a'.repeat(72)), null);
  assert.notEqual(validatePassword('a'.repeat(73)), null);
  // Acento conta 2 bytes: 37 "é" são 74 bytes, acima do limite do bcrypt.
  assert.notEqual(validatePassword('é'.repeat(37)), null);

  assert.equal(validateServerName('  Squad  '), null);
  assert.notEqual(validateServerName('   '), null);
  assert.notEqual(validateServerName('x'.repeat(65)), null);
});

test('depois do login só volta para caminhos internos do app', () => {
  assert.equal(redirectTarget(undefined), '/app');
  assert.equal(redirectTarget({ from: '/app/abc/def' }), '/app/abc/def');
  assert.equal(redirectTarget({ from: 'https://evil.example.com' }), '/app');
  assert.equal(redirectTarget({ from: '//evil.example.com' }), '/app');
  assert.equal(redirectTarget({ from: 42 }), '/app');
});
