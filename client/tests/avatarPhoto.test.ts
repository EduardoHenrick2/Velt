// Foto do avatar: URLs aceitas e validação do arquivo antes do upload.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AVATAR_MAX_BYTES, resolveAvatarSrc, validateAvatarFile } from '../src/lib/avatar.ts';

const API = 'https://api.velt.test/';

test('aceita https, http, data:image e blob', () => {
  assert.equal(resolveAvatarSrc('https://lh3.googleusercontent.com/a/x', API), 'https://lh3.googleusercontent.com/a/x');
  assert.equal(resolveAvatarSrc('http://localhost:8080/media/a.png', API), 'http://localhost:8080/media/a.png');
  assert.equal(resolveAvatarSrc('data:image/png;base64,iVBORw0KGgo=', API), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(resolveAvatarSrc('blob:https://app.velt.test/123', API), 'blob:https://app.velt.test/123');
});

test('resolve /media/x.png contra a base da API', () => {
  assert.equal(resolveAvatarSrc('/media/avatars/u1.webp', API), 'https://api.velt.test/media/avatars/u1.webp');
});

test('recusa javascript:, data:text/html, //host e vazio', () => {
  assert.equal(resolveAvatarSrc('javascript:alert(1)', API), null);
  assert.equal(resolveAvatarSrc('data:text/html;base64,PHNjcmlwdD4=', API), null);
  assert.equal(resolveAvatarSrc('data:image/svg+xml;base64,PHN2Zz4=', API), null);
  assert.equal(resolveAvatarSrc('//evil.test/a.png', API), null);
  assert.equal(resolveAvatarSrc('', API), null);
  assert.equal(resolveAvatarSrc(null, API), null);
  assert.equal(resolveAvatarSrc(undefined, API), null);
});

test('arquivo de 5MB passa, 5MB+1 recusa', () => {
  assert.equal(AVATAR_MAX_BYTES, 5 * 1024 * 1024);
  assert.deepEqual(validateAvatarFile({ type: 'image/png', size: AVATAR_MAX_BYTES }), { ok: true });
  assert.deepEqual(validateAvatarFile({ type: 'image/png', size: AVATAR_MAX_BYTES + 1 }), { ok: false, reason: 'size' });
  assert.deepEqual(validateAvatarFile({ type: 'image/jpeg', size: 0 }), { ok: false, reason: 'empty' });
});

test('aceita PNG, JPEG e GIF; recusa WebP, SVG e PDF', () => {
  for (const type of ['image/png', 'image/jpeg', 'image/gif', 'IMAGE/PNG']) {
    assert.deepEqual(validateAvatarFile({ type, size: 1_000 }), { ok: true }, type);
  }
  for (const type of ['image/webp', 'image/svg+xml', 'application/pdf', '']) {
    assert.deepEqual(validateAvatarFile({ type, size: 1_000 }), { ok: false, reason: 'type' }, type);
  }
});
