// Testes do envio de foto de perfil no client (T4): api.uploadAvatar e api.deleteAvatar.
// Rodar: npm run test:unit
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const testsDir = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(testsDir, '../src');

// api.ts importa webrtcConfig.ts (import.meta.env do Vite) e módulos sem extensão.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const target = path.resolve(srcRoot, `${specifier.slice(2)}.ts`);
      return { url: pathToFileURL(target).href, shortCircuit: true };
    }
    if (
      context.parentURL?.includes('/client/src/') &&
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !specifier.endsWith('.ts')
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    // Tudo de src/ é transpilado (enums e afins não passam no type stripping do Node).
    if (/[/\\]client[/\\]src[/\\].*\.ts$/.test(url)) {
      const raw = readFileSync(fileURLToPath(url), 'utf8').replaceAll(
        'import.meta.env',
        '({ DEV: false, VITE_SIGNALING_URL: "ws://localhost:8080" })',
      );
      const transpiled = ts.transpileModule(raw, {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      });
      return { format: 'module', source: transpiled.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { api, ApiError } = await import('../src/services/api.ts');

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

interface Captured {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function mockFetch(status: number, body: unknown): Captured[] {
  const calls: Captured[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
    });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return calls;
}

const USER = {
  id: 'u1',
  username: 'ana',
  email: 'ana@example.com',
  avatarUrl: '/api/users/u1/avatar?v=0123456789abcdef',
  createdAt: '2026-01-01T00:00:00Z',
};

test('uploadAvatar: PUT multipart com o arquivo no campo avatar', async () => {
  const calls = mockFetch(200, { user: USER });
  const file = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
  const result = await api.uploadAvatar('tok', file);

  assert.equal(result.user.avatarUrl, USER.avatarUrl);
  assert.equal(calls[0]?.method, 'PUT');
  assert.equal(calls[0]?.url, 'http://localhost:8080/api/me/avatar');
  assert.equal(calls[0]?.headers['Authorization'], 'Bearer tok');
  // Sem Content-Type manual: o navegador põe multipart/form-data com o boundary.
  assert.equal(calls[0]?.headers['Content-Type'], undefined);
  const form = calls[0]?.body;
  assert.ok(form instanceof FormData);
  const sent = form.get('avatar');
  assert.ok(sent instanceof Blob);
  assert.equal(sent.size, 4);
});

test('uploadAvatar: 415 e 413 viram ApiError com a mensagem do servidor', async () => {
  for (const [status, message] of [
    [415, 'formato não suportado, use PNG, JPG ou GIF'],
    [413, 'imagem maior que 5 MB'],
  ] as const) {
    mockFetch(status, { error: message });
    await assert.rejects(api.uploadAvatar('tok', new Blob(['x'])), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, status);
      assert.equal(error.message, message);
      return true;
    });
  }
});

test('deleteAvatar: DELETE e devolve o usuário', async () => {
  const calls = mockFetch(200, { user: { ...USER, avatarUrl: null } });
  const result = await api.deleteAvatar('tok');
  assert.equal(calls[0]?.method, 'DELETE');
  assert.equal(calls[0]?.url, 'http://localhost:8080/api/me/avatar');
  assert.equal(calls[0]?.body, undefined);
  assert.equal(result.user.avatarUrl, null);
});

test('chamadas JSON continuam com Content-Type application/json', async () => {
  const calls = mockFetch(200, { server: { id: 's', name: 'X' } });
  await api.updateServer('tok', 's', { name: 'X' });
  assert.equal(calls[0]?.headers['Content-Type'], 'application/json');
  assert.equal(calls[0]?.body, JSON.stringify({ name: 'X' }));
});
