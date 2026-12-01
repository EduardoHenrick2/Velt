// Senha da sala no cliente: URL de conexão, logs e validação (protocol.md, "Senha da sala").
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildSignalingUrl,
  MAX_PASSWORD_BYTES,
  passwordByteLength,
  redactSignalingUrl,
  validateRoomPassword,
} from '../src/services/signalingUrl.ts';

const BASE = 'wss://signal.example.com';

test('sem senha, a URL é idêntica à do cliente anterior (sala aberta)', () => {
  const url = new URL(buildSignalingUrl(BASE, 'sala', 'id-1', 'Ana'));
  assert.equal(url.pathname, '/ws');
  assert.deepEqual([...url.searchParams.keys()], ['room', 'userId', 'nickname']);
  assert.equal(url.searchParams.has('password'), false);
  // Senha vazia explícita também não vira parâmetro.
  assert.equal(new URL(buildSignalingUrl(BASE, 'sala', 'id-1', 'Ana', '')).searchParams.has('password'), false);
});

test('a senha vai no parâmetro password, com escape e sem aparar espaços', () => {
  const password = ' s3nha &x=1#ção ';
  const url = new URL(buildSignalingUrl(BASE, 'sala', 'id-1', 'Ana', password));
  assert.equal(url.searchParams.get('password'), password);
  assert.equal(url.searchParams.get('room'), 'sala'); // o & da senha não quebra os outros parâmetros
  assert.equal(url.searchParams.get('x'), null);
  assert.equal(url.hash, '');
});

test('o log mostra *** no lugar da senha e preserva o resto', () => {
  const url = buildSignalingUrl(BASE, 'sala', 'id-1', 'Ana', 'segredo-unico');
  const redacted = redactSignalingUrl(url);
  assert.equal(redacted.includes('segredo-unico'), false);
  const parsed = new URL(redacted);
  assert.equal(parsed.searchParams.get('password'), '***');
  assert.equal(parsed.searchParams.get('room'), 'sala');
  // Sem senha, nada muda.
  const open = buildSignalingUrl(BASE, 'sala', 'id-1', 'Ana');
  assert.equal(redactSignalingUrl(open), open);
});

test('o limite é medido em bytes UTF-8, como no servidor', () => {
  assert.equal(passwordByteLength('abc'), 3);
  assert.equal(passwordByteLength('ção'), 5);
  assert.equal(passwordByteLength('🔒'), 4);

  assert.equal(validateRoomPassword(''), null); // sala aberta
  assert.equal(validateRoomPassword('a'.repeat(MAX_PASSWORD_BYTES)), null);
  assert.match(validateRoomPassword('a'.repeat(MAX_PASSWORD_BYTES + 1)) ?? '', /64 bytes/);
  // 40 caracteres, 80 bytes: passa no maxLength do input, mas o servidor recusaria com 4003.
  assert.notEqual(validateRoomPassword('ç'.repeat(40)), null);
});
