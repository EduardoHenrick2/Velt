// Testes de editar/excluir servidor no client (T11): api.ts e o evento server_update.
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
const { parseServerUpdateEvent, removeServerFromList, renameServerInList } = await import('../src/services/presence.ts');
const { CloseCode, isFatalCloseCode } = await import('../src/types/protocol.ts');

interface Captured {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Troca o fetch global por um que responde `status`/`body` e guarda o pedido. */
function mockFetch(status: number, body: unknown): Captured[] {
  const calls: Captured[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
    });
    const text = body === undefined ? '' : JSON.stringify(body);
    return new Response(status === 204 ? null : text, { status });
  }) as typeof fetch;
  return calls;
}

const SERVER = {
  id: '11111111-1111-1111-1111-111111111111',
  name: 'Novo',
  ownerId: 'u1',
  iconUrl: null,
  role: 'owner',
  createdAt: '2026-01-01T00:00:00Z',
};

test('updateServer: PATCH com o nome e devolve o servidor', async () => {
  const calls = mockFetch(200, { server: SERVER });
  const server = await api.updateServer('tok', SERVER.id, { name: 'Novo' });
  assert.equal(server.name, 'Novo');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, 'PATCH');
  assert.equal(calls[0]?.url, `http://localhost:8080/api/servers/${SERVER.id}`);
  assert.equal(calls[0]?.headers['Authorization'], 'Bearer tok');
  assert.deepEqual(calls[0]?.body, { name: 'Novo' });
});

test('deleteServer: DELETE e aceita 204 sem corpo', async () => {
  const calls = mockFetch(204, undefined);
  await api.deleteServer('tok', SERVER.id);
  assert.equal(calls[0]?.method, 'DELETE');
  assert.equal(calls[0]?.url, `http://localhost:8080/api/servers/${SERVER.id}`);
  assert.equal(calls[0]?.body, undefined);
});

test('o id vai codificado na URL', async () => {
  const calls = mockFetch(204, undefined);
  await api.deleteServer('tok', 'a/b?c');
  assert.equal(calls[0]?.url, 'http://localhost:8080/api/servers/a%2Fb%3Fc');
});

test('403 vira ApiError com a mensagem do servidor', async () => {
  mockFetch(403, { error: 'só o dono pode excluir o servidor' });
  await assert.rejects(api.deleteServer('tok', SERVER.id), (error: unknown) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.status, 403);
    assert.equal(error.message, 'só o dono pode excluir o servidor');
    return true;
  });
});

test('parseServerUpdateEvent: updated e deleted', () => {
  assert.deepEqual(
    parseServerUpdateEvent(JSON.stringify({ type: 'server_update', serverId: 's1', action: 'updated', name: 'X' })),
    { type: 'server_update', serverId: 's1', action: 'updated', name: 'X' },
  );
  assert.deepEqual(parseServerUpdateEvent(JSON.stringify({ type: 'server_update', serverId: 's1', action: 'deleted' })), {
    type: 'server_update',
    serverId: 's1',
    action: 'deleted',
  });
});

test('parseServerUpdateEvent: recusa malformados', () => {
  for (const raw of [
    'x',
    JSON.stringify({ type: 'server_update', serverId: '', action: 'deleted' }),
    JSON.stringify({ type: 'server_update', serverId: 's1', action: 'updated' }),
    JSON.stringify({ type: 'server_update', serverId: 's1', action: 'apagado' }),
    JSON.stringify({ type: 'member_update', serverId: 's1', action: 'deleted' }),
  ]) {
    assert.equal(parseServerUpdateEvent(raw), null, raw);
  }
});

test('renameServerInList / removeServerFromList: não alteram a lista recebida', () => {
  const list = [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
  ];
  const renamed = renameServerInList(list, 'b', 'Bê');
  assert.deepEqual(renamed, [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'Bê' },
  ]);
  assert.equal(list[1]?.name, 'B');
  assert.equal(renameServerInList(list, 'zz', 'x'), list, 'sem mudança devolve a mesma lista');
  assert.equal(renameServerInList(list, 'a', 'A'), list);

  assert.deepEqual(removeServerFromList(list, 'a'), [{ id: 'b', name: 'B' }]);
  assert.equal(removeServerFromList(list, 'zz'), list);
  assert.equal(list.length, 2);
});

test('4007 (servidor excluído) é fatal: não reconecta', () => {
  assert.equal(CloseCode.ChannelRemoved, 4007);
  assert.equal(isFatalCloseCode(4007), true);
});
