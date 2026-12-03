// 401 numa chamada autenticada: renova UMA vez e repete (T33).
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
const { api, setTokenRefresher, setUnauthorizedHandler } = await import('../src/services/api.ts');

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  setTokenRefresher(null);
  setUnauthorizedHandler(null);
});

/** fetch falso: 401 para tokens em `rejected`, 200 para o resto. Guarda os tokens usados. */
function fakeFetch(rejected: Set<string>): string[] {
  const seen: string[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const auth = (init?.headers as Record<string, string>)['Authorization'] ?? '';
    const token = auth.replace('Bearer ', '');
    seen.push(token);
    if (rejected.has(token)) return new Response(JSON.stringify({ error: 'não autenticado' }), { status: 401 });
    return new Response(JSON.stringify({ servers: [] }), { status: 200 });
  }) as typeof fetch;
  return seen;
}

test('401: renova uma vez e repete com o token novo', async () => {
  const seen = fakeFetch(new Set(['velho']));
  let refreshes = 0;
  let loggedOut = false;
  setTokenRefresher(async (stale) => {
    refreshes++;
    assert.equal(stale, 'velho');
    return 'novo';
  });
  setUnauthorizedHandler(() => {
    loggedOut = true;
  });
  assert.deepEqual(await api.listServers('velho'), []);
  assert.deepEqual(seen, ['velho', 'novo']);
  assert.equal(refreshes, 1);
  assert.equal(loggedOut, false);
});

test('sessão acabou (renovação devolve null): volta ao login e propaga o 401', async () => {
  fakeFetch(new Set(['velho']));
  let loggedOut = false;
  setTokenRefresher(async () => null);
  setUnauthorizedHandler(() => {
    loggedOut = true;
  });
  await assert.rejects(api.listServers('velho'), (e: unknown) => (e as { status?: number }).status === 401);
  assert.equal(loggedOut, true);
});

test('token novo também recusado: não renova de novo (sem laço) e sai', async () => {
  const seen = fakeFetch(new Set(['velho', 'novo']));
  let refreshes = 0;
  let loggedOut = false;
  setTokenRefresher(async () => {
    refreshes++;
    return 'novo';
  });
  setUnauthorizedHandler(() => {
    loggedOut = true;
  });
  await assert.rejects(api.listServers('velho'));
  assert.equal(refreshes, 1);
  assert.deepEqual(seen, ['velho', 'novo']);
  assert.equal(loggedOut, true);
});

test('401 sem token (login com senha errada) não tenta renovar', async () => {
  let refreshes = 0;
  setTokenRefresher(async () => {
    refreshes++;
    return 'x';
  });
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'credenciais inválidas' }), { status: 401 })) as typeof fetch;
  await assert.rejects(api.login('a@b.c', 'errada'));
  assert.equal(refreshes, 0);
});
