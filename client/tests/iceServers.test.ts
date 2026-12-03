// Testes de GET /ice-servers com novas tentativas (T9).
// Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const testsDir = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(testsDir, '../src');

// webrtcConfig.ts usa o alias @/ e import.meta.env (Vite): resolvidos aqui.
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
    if (/[/\\]src[/\\](lib[/\\]debugLog|services[/\\]webrtcConfig)\.ts$/.test(url)) {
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

const mod = await import('../src/services/webrtcConfig.ts');
const {
  DEFAULT_ICE_SERVERS,
  ICE_FETCH_ATTEMPTS,
  ICE_FETCH_TIMEOUT_MS,
  ICE_RETRY_AFTER_FAILURE_S,
  fetchIceServers,
  getIceServers,
  iceLoadOptions,
  iceRetryDelay,
  loadIceServers,
} = mod;
type IceFetch = import('../src/services/webrtcConfig.ts').IceFetch;
type IceFetchResponse = import('../src/services/webrtcConfig.ts').IceFetchResponse;

const TURN_BODY = {
  iceServers: [
    { urls: ['stun:stun.example.com:3478'] },
    { urls: ['turn:turn.example.com:3478?transport=udp'], username: '1733043600:velt-x', credential: 'segredo-turn' },
  ],
  ttl: 43200,
};

function okResponse(body: unknown): IceFetchResponse {
  return { ok: true, status: 200, json: async () => body };
}

function statusResponse(status: number): IceFetchResponse {
  return { ok: false, status, json: async () => ({}) };
}

/** fetch falso que responde na ordem dada; conta as chamadas. */
function scripted(steps: Array<() => Promise<IceFetchResponse>>): { fetchImpl: IceFetch; calls: () => number } {
  let n = 0;
  const fetchImpl: IceFetch = () => {
    const step = steps[Math.min(n, steps.length - 1)];
    n += 1;
    return step();
  };
  return { fetchImpl, calls: () => n };
}

/** Captura console.warn durante fn. */
async function captureWarnings<T>(fn: () => Promise<T>): Promise<{ result: T; warnings: string[] }> {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
  };
  try {
    return { result: await fn(), warnings };
  } finally {
    console.warn = original;
  }
}

const fast = { retryBaseMs: 1, timeoutMs: 1_000, random: () => 0, url: 'http://test/ice-servers' };

test('padrões: 3 tentativas, 10 s por tentativa, nova busca em 60 s após falha', () => {
  assert.equal(ICE_FETCH_ATTEMPTS, 3);
  assert.equal(ICE_FETCH_TIMEOUT_MS, 10_000);
  assert.equal(ICE_RETRY_AFTER_FAILURE_S, 60);
  assert.deepEqual(DEFAULT_ICE_SERVERS, [{ urls: 'stun:stun.l.google.com:19302' }]);
});

test('iceRetryDelay: 2 s, 4 s, com até 25% de variação', () => {
  assert.equal(iceRetryDelay(2, 2_000, () => 0), 2_000);
  assert.equal(iceRetryDelay(3, 2_000, () => 0), 4_000);
  assert.equal(iceRetryDelay(3, 2_000, () => 1), 5_000);
});

test('sucesso de primeira: uma chamada, servidores e ttl', async () => {
  const { fetchImpl, calls } = scripted([async () => okResponse(TURN_BODY)]);
  const result = await fetchIceServers(undefined, { ...fast, fetchImpl });
  assert.equal(calls(), 1);
  assert.equal(result?.ttl, 43200);
  assert.equal(result?.servers.length, 2);
});

test('falha de rede e 503 são tentadas de novo até dar certo', async () => {
  const { fetchImpl, calls } = scripted([
    async () => {
      throw new TypeError('Failed to fetch');
    },
    async () => statusResponse(503),
    async () => okResponse(TURN_BODY),
  ]);
  const { result, warnings } = await captureWarnings(() => fetchIceServers(undefined, { ...fast, fetchImpl }));
  assert.equal(calls(), 3);
  assert.equal(result?.ttl, 43200);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /tentativa 1\/3: falha de rede/);
  assert.match(warnings[1], /tentativa 2\/3: HTTP 503/);
});

test('para depois de 3 tentativas e devolve null', async () => {
  const { fetchImpl, calls } = scripted([async () => statusResponse(500)]);
  const { result } = await captureWarnings(() => fetchIceServers(undefined, { ...fast, fetchImpl }));
  assert.equal(result, null);
  assert.equal(calls(), 3);
});

test('timeout aborta a tentativa e conta como falha temporária', async () => {
  const hang: () => Promise<IceFetchResponse> = () => new Promise(() => {});
  let n = 0;
  const fetchImpl: IceFetch = (_url, init) => {
    n += 1;
    if (n === 1) {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    return n === 2 ? Promise.resolve(okResponse(TURN_BODY)) : hang();
  };
  const { result, warnings } = await captureWarnings(() =>
    fetchIceServers(undefined, { ...fast, timeoutMs: 20, fetchImpl }),
  );
  assert.equal(n, 2);
  assert.equal(result?.ttl, 43200);
  assert.match(warnings[0], /tentativa 1\/3: timeout/);
});

test('403 e resposta malformada não são tentados de novo', async () => {
  for (const step of [async () => statusResponse(403), async () => okResponse({ nada: true })]) {
    const { fetchImpl, calls } = scripted([step]);
    const { result } = await captureWarnings(() => fetchIceServers(undefined, { ...fast, fetchImpl }));
    assert.equal(result, null);
    assert.equal(calls(), 1);
  }
});

test('abortar durante a espera para sem nova chamada', async () => {
  const controller = new AbortController();
  const { fetchImpl, calls } = scripted([
    async () => {
      setTimeout(() => controller.abort(), 0);
      return statusResponse(503);
    },
  ]);
  const { result } = await captureWarnings(() =>
    fetchIceServers(controller.signal, { ...fast, retryBaseMs: 5_000, fetchImpl }),
  );
  assert.equal(result, null);
  assert.equal(calls(), 1);
});

test('o log nunca inclui a credencial TURN nem a URL', async () => {
  const leaky: IceFetch = async () => {
    throw new Error('credential=segredo-turn at http://test/ice-servers');
  };
  const { warnings } = await captureWarnings(() => loadIceServers(undefined, { ...fast, fetchImpl: leaky }));
  assert.ok(warnings.length > 0);
  for (const line of warnings) {
    assert.doesNotMatch(line, /segredo-turn|http:\/\/test/);
  }
});

test('loadIceServers: falha mantém o STUN público e pede nova busca', async () => {
  const { fetchImpl } = scripted([async () => statusResponse(502)]);
  const { result } = await captureWarnings(() => loadIceServers(undefined, { ...fast, fetchImpl }));
  assert.equal(result, ICE_RETRY_AFTER_FAILURE_S);
  assert.deepEqual(getIceServers(), [{ urls: 'stun:stun.l.google.com:19302' }]);
});

test('loadIceServers: sucesso troca os servidores e devolve o ttl; falha depois mantém os anteriores', async () => {
  const ok = scripted([async () => okResponse(TURN_BODY)]);
  assert.equal(await loadIceServers(undefined, { ...fast, fetchImpl: ok.fetchImpl }), 43200);
  assert.equal(getIceServers().length, 2);

  const bad = scripted([async () => statusResponse(503)]);
  const { result } = await captureWarnings(() => loadIceServers(undefined, { ...fast, fetchImpl: bad.fetchImpl }));
  assert.equal(result, ICE_RETRY_AFTER_FAILURE_S);
  assert.equal(getIceServers().length, 2, 'a credencial anterior continua valendo');
});

test('loadIceServers: servidor sem TURN (ttl 0) não pede nova busca', async () => {
  const { fetchImpl } = scripted([async () => okResponse({ iceServers: [{ urls: 'stun:x:3478' }], ttl: 0 })]);
  assert.equal(await loadIceServers(undefined, { ...fast, fetchImpl }), 0);
});

test('loadIceServers: busca cancelada devolve 0', async () => {
  const controller = new AbortController();
  controller.abort();
  const { fetchImpl, calls } = scripted([async () => okResponse(TURN_BODY)]);
  assert.equal(await loadIceServers(controller.signal, { ...fast, fetchImpl }), 0);
  assert.equal(calls(), 0);
});

test('iceLoadOptions: primeira carga com 1 tentativa, renovação com o padrão', () => {
  assert.deepEqual(iceLoadOptions(true), { attempts: 1 });
  assert.equal(iceLoadOptions(false), undefined);
  assert.ok(ICE_FETCH_ATTEMPTS > 1);
});

test('loadIceServers com iceLoadOptions(true): falha rápida, uma busca só, e pede nova busca', async () => {
  const { fetchImpl, calls } = scripted([async () => { throw new TypeError('rede'); }, async () => okResponse(TURN_BODY)]);
  const ttl = await loadIceServers(undefined, { ...fast, ...iceLoadOptions(true), fetchImpl });
  assert.equal(calls(), 1);
  assert.equal(ttl, ICE_RETRY_AFTER_FAILURE_S);
});
