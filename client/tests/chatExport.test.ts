// Exportar conversa (T38): api.exportChannelMessages e o nome do arquivo.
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
const { ApiError, api, filenameFromDisposition, setTokenRefresher } = await import('../src/services/api.ts');

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  setTokenRefresher(null);
});

test('baixa o JSON com o nome dado pelo servidor', async () => {
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input));
    assert.equal((init?.headers as Record<string, string>)['Authorization'], 'Bearer tok');
    return new Response('{"messages":[]}', {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="velt-geral-2026-12-03.json"; filename*=UTF-8''velt-geral-2026-12-03.json`,
      },
    });
  }) as typeof fetch;
  const file = await api.exportChannelMessages('tok', 'c/1');
  assert.equal(file.filename, 'velt-geral-2026-12-03.json');
  assert.equal(await file.blob.text(), '{"messages":[]}');
  assert.equal(urls[0], 'http://localhost:8080/api/channels/c%2F1/messages/export?format=json');
});

test('404 e 429 viram ApiError com a mensagem do servidor', async () => {
  for (const [status, message] of [
    [404, 'canal não encontrado'],
    [429, 'exportações demais, aguarde um pouco'],
  ] as const) {
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: message }), { status })) as typeof fetch;
    await assert.rejects(api.exportChannelMessages('tok', 'c'), (e: unknown) => {
      assert.ok(e instanceof ApiError);
      assert.equal(e.status, status);
      assert.equal(e.message, message);
      return true;
    });
  }
});

test('401: renova uma vez e repete', async () => {
  const seen: string[] = [];
  globalThis.fetch = (async (_i: RequestInfo | URL, init?: RequestInit) => {
    const auth = (init?.headers as Record<string, string>)['Authorization'];
    seen.push(auth);
    return auth === 'Bearer velho'
      ? new Response('{"error":"x"}', { status: 401 })
      : new Response('{}', { status: 200, headers: { 'Content-Disposition': 'attachment; filename="a.json"' } });
  }) as typeof fetch;
  setTokenRefresher(async () => 'novo');
  const file = await api.exportChannelMessages('velho', 'c');
  assert.equal(file.filename, 'a.json');
  assert.deepEqual(seen, ['Bearer velho', 'Bearer novo']);
});

test('nome do arquivo: só aceita nomes seguros, senão usa o padrão', () => {
  const fallback = 'velt-conversa.json';
  assert.equal(filenameFromDisposition('attachment; filename="velt-x.json"', fallback), 'velt-x.json');
  for (const header of [
    null,
    'attachment',
    'attachment; filename="../../etc/passwd"',
    'attachment; filename="a/b.json"',
    'attachment; filename="..json"',
    'attachment; filename="evil.exe\r\nX: y"',
    'attachment; filename="com espaço.json"',
  ]) {
    assert.equal(filenameFromDisposition(header, fallback), fallback, String(header));
  }
});
