// Renovação silenciosa da sessão (T33): coordenação entre abas, trava e agendamento.
// Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SESSION_KEY,
  SessionEndedError,
  createLeaseLock,
  createSessionRefresher,
  loadSession,
  refreshDelayMs,
  resolveSessionExpiration,
  saveSession,
  type LockFn,
  type RefreshResult,
  type Session,
  type StorageLike,
} from '../src/services/authSession.ts';

/** JWT não assinado só com as claims (o client não verifica assinatura). */
function jwt(claims: Record<string, unknown>): string {
  const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.sig`;
}

const USER = { id: 'acct', username: 'ana', email: 'ana@example.com', avatarUrl: null, createdAt: '2026-01-01T00:00:00Z' };

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

/** Trava compartilhada entre "abas" do mesmo teste (simula navigator.locks). */
function sharedLock(): LockFn {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(_name: string, fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn);
    tail = run.catch(() => undefined);
    return run;
  };
}

function sessionWith(refreshToken: string, nowSec: number): Session {
  return { token: jwt({ sub: 'acct', username: 'ana', iat: nowSec, exp: nowSec + 900 }), user: USER, refreshToken };
}

test('duas abas renovando ao mesmo tempo chamam o servidor UMA vez (sem reuso)', async () => {
  const storage = memoryStorage();
  const now = Math.floor(Date.now() / 1000);
  saveSession(storage, sessionWith('r1', now));
  const lock = sharedLock();
  const calls: string[] = [];
  const call = async (refreshToken: string): Promise<RefreshResult> => {
    calls.push(refreshToken);
    await new Promise((r) => setTimeout(r, 5));
    return { token: jwt({ sub: 'acct', username: 'ana', iat: now, exp: now + 900 }), refreshToken: `r${calls.length + 1}`, user: USER };
  };
  const tab = () =>
    createSessionRefresher({
      lock,
      read: () => loadSession(storage),
      write: (s) => saveSession(storage, s),
      clear: () => storage.removeItem(SESSION_KEY),
      call,
    });
  const known = loadSession(storage)!;
  const [a, b] = await Promise.all([tab()(known), tab()(known)]);
  assert.deepEqual(calls, ['r1'], 'o refresh token r1 só pode ser apresentado uma vez');
  assert.equal(a?.refreshToken, 'r2');
  assert.equal(b?.refreshToken, 'r2', 'a segunda aba relê o storage e usa o par novo');
});

test('outra aba já renovou antes: usa o par salvo sem chamar o servidor', async () => {
  const storage = memoryStorage();
  const now = Math.floor(Date.now() / 1000);
  const stale = sessionWith('r1', now);
  saveSession(storage, sessionWith('r2', now));
  let called = false;
  const refresh = createSessionRefresher({
    lock: sharedLock(),
    read: () => loadSession(storage),
    write: (s) => saveSession(storage, s),
    clear: () => storage.removeItem(SESSION_KEY),
    call: async () => {
      called = true;
      throw new Error('não deveria chamar');
    },
  });
  const got = await refresh(stale);
  assert.equal(called, false);
  assert.equal(got?.refreshToken, 'r2');
});

test('servidor recusou (sessão acabou): limpa e devolve null', async () => {
  const storage = memoryStorage();
  const now = Math.floor(Date.now() / 1000);
  saveSession(storage, sessionWith('r1', now));
  const refresh = createSessionRefresher({
    lock: sharedLock(),
    read: () => loadSession(storage),
    write: (s) => saveSession(storage, s),
    clear: () => storage.removeItem(SESSION_KEY),
    call: async () => {
      throw new SessionEndedError();
    },
  });
  assert.equal(await refresh(loadSession(storage)!), null);
  assert.equal(storage.data.has(SESSION_KEY), false);
});

test('falha de rede mantém a sessão (tenta de novo depois)', async () => {
  const storage = memoryStorage();
  const now = Math.floor(Date.now() / 1000);
  saveSession(storage, sessionWith('r1', now));
  const refresh = createSessionRefresher({
    lock: sharedLock(),
    read: () => loadSession(storage),
    write: (s) => saveSession(storage, s),
    clear: () => storage.removeItem(SESSION_KEY),
    call: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  await assert.rejects(refresh(loadSession(storage)!), TypeError);
  assert.equal(loadSession(storage)?.refreshToken, 'r1');
});

test('trava de reserva (sem Web Locks): exclusão mútua entre abas pelo storage', async () => {
  const storage = memoryStorage();
  const fast = { sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 2))) };
  const tabA = createLeaseLock({ storage, owner: 'A', ...fast });
  const tabB = createLeaseLock({ storage, owner: 'B', ...fast });
  let inside = 0;
  let maxInside = 0;
  const work = async (): Promise<void> => {
    inside++;
    maxInside = Math.max(maxInside, inside);
    await new Promise((r) => setTimeout(r, 10));
    inside--;
  };
  await Promise.all([tabA('x', work), tabB('x', work), tabA('x', work), tabB('x', work)]);
  assert.equal(maxInside, 1, 'nunca duas abas dentro da trava');
  assert.equal(storage.data.has('velt.refresh.lock'), false, 'a trava é liberada no fim');
});

test('trava de reserva: aluguel vencido de uma aba que morreu não trava as outras', async () => {
  const storage = memoryStorage();
  let clock = 1_000;
  storage.setItem('velt.refresh.lock', JSON.stringify({ owner: 'morta', until: 500 }));
  const lock = createLeaseLock({ storage, owner: 'viva', now: () => clock, sleep: async () => void (clock += 30) });
  assert.equal(await lock('x', async () => 'ok'), 'ok');
});

test('refreshDelayMs: ~80% da validade, nunca depois do vencimento', () => {
  const iat = 1_000_000;
  const token = jwt({ sub: 'a', username: 'a', iat, exp: iat + 900 });
  const at = iat * 1000;
  assert.equal(refreshDelayMs(token, at, () => 0), 720_000); // 12 min de 15
  assert.equal(refreshDelayMs(token, at, () => 1), 630_000); // até 10% antes
  assert.equal(refreshDelayMs(token, (iat + 900) * 1000, () => 0), 0); // vencido: agora
  assert.equal(refreshDelayMs('lixo', at), 0);
});

test('token de 1 minuto renova antes de vencer', () => {
  const iat = 2_000_000;
  const token = jwt({ sub: 'a', username: 'a', iat, exp: iat + 60 });
  const delay = refreshDelayMs(token, iat * 1000, () => 0);
  assert.ok(delay > 0 && delay <= 30_000, `delay ${delay}`); // 48 s menos a margem de 30 s
});

test('loadSession: access vencido com refresh token é mantido (renova ao abrir); sem refresh, descarta', () => {
  const storage = memoryStorage();
  const old = Math.floor(Date.now() / 1000) - 3600;
  saveSession(storage, sessionWith('r1', old)); // token venceu há 45 min
  assert.equal(loadSession(storage)?.refreshToken, 'r1');
  saveSession(storage, { token: sessionWith('x', old).token, user: USER }); // login antigo
  assert.equal(loadSession(storage), null);
});

test('resolveSessionExpiration: em chamada ativa preserva sessão e sinaliza modal; fora dela descarta', () => {
  assert.deepEqual(resolveSessionExpiration(true), {
    sessionExpired: true,
    shouldDropLocal: false,
  });
  assert.deepEqual(resolveSessionExpiration(false), {
    sessionExpired: false,
    shouldDropLocal: true,
  });
});

test('silent refresh com SessionEndedError durante chamada ativa marca sessionExpired sem chamar dropLocal', async () => {
  const storage = memoryStorage();
  const now = Math.floor(Date.now() / 1000);
  const activeSession = sessionWith('r1', now);
  saveSession(storage, activeSession);

  let inMemorySession: Session | null = activeSession;
  let sessionExpired = false;
  let dropLocalCalls = 0;

  const dropLocal = () => {
    dropLocalCalls++;
    inMemorySession = null;
    sessionExpired = false;
  };

  const refresh = createSessionRefresher({
    lock: sharedLock(),
    read: () => loadSession(storage),
    write: (s) => saveSession(storage, s),
    clear: () => storage.removeItem(SESSION_KEY),
    call: async () => {
      throw new SessionEndedError();
    },
  });

  // Em chamada ativa: não chama dropLocal, preserva inMemorySession e marca sessionExpired.
  const nextInCall = await refresh(activeSession);
  assert.equal(nextInCall, null);
  const inCallDecision = resolveSessionExpiration(true);
  if (inCallDecision.shouldDropLocal) dropLocal();
  else if (inCallDecision.sessionExpired) sessionExpired = true;

  assert.equal(dropLocalCalls, 0);
  assert.equal(sessionExpired, true);
  assert.notEqual(inMemorySession, null, 'sessão em memória deve continuar ativa para manter RoomView/WebRTC');

  // Fora de chamada ativa: dropLocal limpa a sessão imediatamente.
  saveSession(storage, activeSession);
  const nextOutsideCall = await refresh(activeSession);
  assert.equal(nextOutsideCall, null);
  const outsideDecision = resolveSessionExpiration(false);
  if (outsideDecision.shouldDropLocal) dropLocal();
  else if (outsideDecision.sessionExpired) sessionExpired = true;

  assert.equal(dropLocalCalls, 1);
  assert.equal(sessionExpired, false);
  assert.equal(inMemorySession, null);
});
