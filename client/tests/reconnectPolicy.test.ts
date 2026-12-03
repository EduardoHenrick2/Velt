// Regra de reconexão (backoff com jitter, piso de 2 s, conexão estável, limite).
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CALL_MAX_ATTEMPTS,
  MIN_ATTEMPT_GAP_MS,
  RECONNECT_MAX_MS,
  ReconnectTracker,
  STABLE_MS,
  backoffStep,
  jitteredDelay,
  reconnectDelayMs,
} from '../src/services/reconnectPolicy.ts';

/** Relógio e timers falsos. */
class FakeTime {
  t = 0;
  private seq = 0;
  private timers = new Map<number, { at: number; cb: () => void }>();
  now = (): number => this.t;
  timersApi = {
    set: (cb: () => void, ms: number): unknown => {
      this.seq += 1;
      this.timers.set(this.seq, { at: this.t + ms, cb });
      return this.seq;
    },
    clear: (h: unknown): void => {
      this.timers.delete(h as number);
    },
  };
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      const due = [...this.timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.timers.delete(due[0]);
      this.t = due[1].at;
      due[1].cb();
    }
    this.t = end;
  }
}

const FATAL = new Set([4001, 4002, 4003, 4004, 4005, 4006]);

function tracker(time: FakeTime, maxAttempts: number | null = CALL_MAX_ATTEMPTS) {
  return new ReconnectTracker({
    now: time.now,
    timers: time.timersApi,
    random: () => 0.5, // sem jitter: fator 1
    maxAttempts,
    isFatal: (code) => FATAL.has(code),
  });
}

/** Conexão que durou `aliveMs` e caiu com `code`. Devolve a decisão. */
function cycle(t: ReconnectTracker, time: FakeTime, aliveMs: number, code = 1006) {
  t.markAttemptStart();
  t.markOpen();
  time.advance(aliveMs);
  return t.markClose(code);
}

test('degraus sem jitter: 1s, 2s, 4s, 8s, 16s, 30s, 30s', () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((a) => backoffStep(a)),
    [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000],
  );
  assert.equal(jitteredDelay(3, () => 0.5), 8_000);
});

test('jitter fica entre 80% e 120% do degrau e nunca passa de 30s', () => {
  assert.equal(jitteredDelay(2, () => 0), 3_200);
  assert.equal(jitteredDelay(2, () => 0.999999), 4_800);
  assert.equal(jitteredDelay(10, () => 0.999999), RECONNECT_MAX_MS);
  for (let i = 0; i < 200; i++) {
    const d = jitteredDelay(1);
    assert.ok(d >= 1_600 && d <= 2_400, `fora da faixa: ${d}`);
  }
});

test('piso de 2s entre inícios quando o servidor fecha logo após abrir', () => {
  // Tentativa começou há 100 ms e já caiu: 1 s de backoff não basta, espera 1,9 s.
  assert.equal(reconnectDelayMs({ attempt: 0, now: 100, lastAttemptStartedAt: 0, random: () => 0.5 }), 1_900);
  // Conexão que durou 5 s: só o backoff (1 s).
  assert.equal(reconnectDelayMs({ attempt: 0, now: 5_000, lastAttemptStartedAt: 0, random: () => 0.5 }), 1_000);
  assert.equal(MIN_ATTEMPT_GAP_MS, 2_000);
});

test('abrir e fechar em menos de 10s não zera a contagem (regressão do loop de 1s)', () => {
  const time = new FakeTime();
  const t = tracker(time);
  const delays: number[] = [];
  for (let i = 0; i < 3; i++) {
    const d = cycle(t, time, 100);
    assert.equal(d.kind, 'retry');
    if (d.kind === 'retry') {
      delays.push(d.delayMs);
      time.advance(d.delayMs);
    }
  }
  assert.deepEqual(delays, [1_900, 2_000, 4_000]);
  assert.equal(t.attempt, 3);
});

test('conexão estável por 10s zera a contagem', () => {
  const time = new FakeTime();
  const t = tracker(time);
  cycle(t, time, 100);
  cycle(t, time, 100);
  assert.equal(t.attempt, 2);
  const d = cycle(t, time, STABLE_MS);
  assert.deepEqual(d, { kind: 'retry', delayMs: 1_000, attempt: 1 });
});

test('fechamento 1013 começa em ~4s', () => {
  const time = new FakeTime();
  const t = tracker(time);
  const d = cycle(t, time, 5_000, 1013);
  assert.equal(d.kind === 'retry' && d.delayMs, 4_000);
});

test('5 falhas seguidas → failed; reset recomeça da tentativa 1', () => {
  const time = new FakeTime();
  const t = tracker(time);
  for (let i = 1; i <= CALL_MAX_ATTEMPTS; i++) {
    const d = cycle(t, time, 50);
    assert.equal(d.kind, 'retry');
    assert.equal(d.kind === 'retry' && d.attempt, i, `Tentativa ${i} de ${CALL_MAX_ATTEMPTS}`);
    if (d.kind === 'retry') time.advance(d.delayMs);
  }
  assert.deepEqual(cycle(t, time, 50), { kind: 'failed', attempt: CALL_MAX_ATTEMPTS });

  t.reset();
  const again = cycle(t, time, 5_000);
  assert.deepEqual(again, { kind: 'retry', delayMs: 1_000, attempt: 1 });
});

test('sem limite (presença, chat de texto): continua tentando com teto de 30s', () => {
  const time = new FakeTime();
  const t = tracker(time, null);
  let last = 0;
  for (let i = 0; i < 12; i++) {
    const d = cycle(t, time, 50);
    assert.equal(d.kind, 'retry');
    if (d.kind === 'retry') {
      last = d.delayMs;
      time.advance(d.delayMs);
    }
  }
  assert.equal(last, RECONNECT_MAX_MS);
});

test('tentativa imediata (rede voltou) respeita o piso de 2s', () => {
  const time = new FakeTime();
  const t = tracker(time);
  t.markAttemptStart();
  time.advance(500);
  assert.equal(t.immediateDelay(), 1_500);
  time.advance(5_000);
  assert.equal(t.immediateDelay(), 0);
});

test('código fatal (4001-4006) não agenda', () => {
  const time = new FakeTime();
  const t = tracker(time);
  for (const code of FATAL) assert.deepEqual(cycle(t, time, 50, code), { kind: 'fatal' });
  assert.equal(t.attempt, 0);
});

test('fechar cancela o reset pendente: a contagem não zera depois', () => {
  const time = new FakeTime();
  const t = tracker(time);
  cycle(t, time, 100);
  cycle(t, time, 100); // o reset agendado no markOpen foi cancelado no close
  time.advance(STABLE_MS * 2);
  assert.equal(t.attempt, 2);
});
