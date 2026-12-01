// Recuperação da mídia (ICE restart com backoff): lógica pura com relógio falso.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
// Isto testa a máquina de estados. A recuperação com WebRTC real está em
// tests/e2e/mediaRecovery.e2e.mjs; um não substitui o outro.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  backoffFor,
  candidateUfrag,
  createRecovery,
  DEFAULT_RECOVERY_CONFIG,
  iceUfragOf,
  isStaleCandidate,
  type MediaStatus,
  type RecoveryController,
} from '../src/services/mediaRecovery.ts';

const C = DEFAULT_RECOVERY_CONFIG;

/** Relógio falso + host instrumentado. */
function harness(opts: { leader?: boolean; online?: boolean } = {}) {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const restarts: number[] = [];
  const statuses: Array<{ at: number; status: MediaStatus; attempt: number }> = [];
  const net = { online: opts.online ?? true };

  const ctl: RecoveryController = createRecovery(
    {
      setTimer: (fn, ms) => {
        const id = ++seq;
        timers.set(id, { at: now + ms, fn });
        return id;
      },
      clearTimer: (h) => {
        timers.delete(h as number);
      },
      canSignal: () => net.online,
      restartIce: () => restarts.push(now),
      onStatus: (status, attempt) => statuses.push({ at: now, status, attempt }),
    },
    { leader: opts.leader ?? true },
  );

  /** Avança o relógio executando os timers na ordem. */
  const advance = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | undefined;
      for (const entry of timers) if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry;
      if (!next) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].fn();
    }
    now = end;
  };

  return { ctl, advance, restarts, statuses, net, pending: () => timers.size, time: () => now };
}

test('backoff: tabela por tentativa, última se repete, seguidor espera mais', () => {
  assert.equal(backoffFor(C, 1, true), 0);
  assert.equal(backoffFor(C, 2, true), 2_000);
  assert.equal(backoffFor(C, 5, true), 15_000);
  assert.equal(backoffFor(C, 9, true), 15_000);
  assert.equal(backoffFor(C, 1, false), C.followerDelayMs);
});

test('queda curta de ICE: "instável" e volta sozinha, sem restart', () => {
  const h = harness();
  h.ctl.onConnectionState('connected');
  h.ctl.onConnectionState('disconnected');
  assert.equal(h.ctl.status, 'unstable');
  h.advance(C.disconnectGraceMs - 1);
  h.ctl.onConnectionState('connected');
  h.advance(60_000);
  assert.equal(h.restarts.length, 0);
  assert.equal(h.ctl.status, 'connected');
  assert.equal(h.pending(), 0, 'nenhum timer sobrando');
});

test('disconnected persistente: restart após a carência, e conectado zera tudo', () => {
  const h = harness();
  h.ctl.onConnectionState('connected');
  h.ctl.onConnectionState('disconnected');
  h.advance(C.disconnectGraceMs);
  assert.deepEqual(h.restarts, [C.disconnectGraceMs]);
  assert.equal(h.ctl.status, 'recovering');
  assert.equal(h.ctl.attempt, 1);
  h.ctl.onConnectionState('connected');
  assert.equal(h.ctl.attempt, 0);
  h.advance(120_000);
  assert.equal(h.restarts.length, 1, 'sem restart depois de reconectar');
});

test('ICE failed: recupera na hora (sem esperar a carência)', () => {
  const h = harness();
  h.ctl.onConnectionState('connected');
  h.ctl.onConnectionState('disconnected');
  h.advance(500);
  h.ctl.onConnectionState('failed');
  h.advance(0);
  assert.deepEqual(h.restarts, [500]);
});

test('falhas consecutivas: 5 tentativas com backoff crescente e depois para (sem loop infinito)', () => {
  const h = harness();
  h.ctl.onConnectionState('connected');
  h.ctl.onConnectionState('failed');
  h.advance(30 * 60_000); // meia hora sem a rede voltar
  // t=0, +10s timeout +2s backoff, +10s +4s, +10s +8s, +10s +15s
  assert.deepEqual(h.restarts, [0, 12_000, 26_000, 44_000, 69_000]);
  assert.equal(h.ctl.status, 'failed');
  assert.equal(h.pending(), 0, 'nada agendado depois de desistir');
  // Mais eventos de falha não reiniciam nada.
  h.ctl.onConnectionState('failed');
  h.advance(60_000);
  assert.equal(h.restarts.length, 5);
  assert.deepEqual(
    h.statuses.filter((s) => s.status === 'recovering').map((s) => s.attempt).filter((a, i, all) => all.indexOf(a) === i),
    [0, 1, 2, 3, 4, 5],
  );
});

test('failed durante uma tentativa passa para a próxima sem esperar o prazo inteiro', () => {
  const h = harness();
  h.ctl.onConnectionState('connected');
  h.ctl.onConnectionState('failed'); // tentativa 1 em t=0
  h.advance(3_000);
  h.ctl.onConnectionState('failed'); // a tentativa 1 falhou em 3s
  h.advance(2_000); // backoff da tentativa 2
  assert.deepEqual(h.restarts, [0, 5_000]);
});

test('tentativa manual depois da falha definitiva recomeça do zero', () => {
  const h = harness();
  h.ctl.onConnectionState('connected');
  h.ctl.onConnectionState('failed');
  h.advance(10 * 60_000);
  assert.equal(h.ctl.status, 'failed');
  h.ctl.retry();
  assert.equal(h.restarts.length, 6, 'retry reinicia na hora');
  assert.equal(h.ctl.attempt, 1);
  h.ctl.onConnectionState('connected');
  assert.equal(h.ctl.status, 'connected');
});

test('sinalização fora do ar: a tentativa espera sem gastar o contador', () => {
  const h = harness({ online: false });
  h.ctl.onConnectionState('connected');
  h.ctl.onConnectionState('failed');
  h.advance(60_000);
  assert.equal(h.restarts.length, 0, 'nenhuma offer de restart sem sinalização');
  assert.equal(h.ctl.status, 'recovering');
  assert.equal(h.ctl.attempt, 0);
  h.net.online = true;
  h.advance(C.signalingPollMs);
  assert.equal(h.restarts.length, 1);
  assert.equal(h.ctl.attempt, 1, 'a primeira tentativa real é a 1');
});

test('participante sai durante a recuperação: dispose cancela tudo', () => {
  const h = harness();
  h.ctl.onConnectionState('connected');
  h.ctl.onConnectionState('failed');
  h.advance(1);
  h.ctl.onConnectionState('failed'); // agenda a tentativa 2
  h.ctl.dispose();
  assert.equal(h.pending(), 0);
  h.advance(10 * 60_000);
  h.ctl.onConnectionState('failed');
  h.ctl.retry();
  assert.equal(h.restarts.length, 1, 'nada acontece depois do dispose');
});

test('closed (pc fechada) equivale a dispose', () => {
  const h = harness();
  h.ctl.onConnectionState('disconnected');
  h.ctl.onConnectionState('closed');
  h.advance(60_000);
  assert.equal(h.restarts.length, 0);
});

test('seguidor espera mais que o líder', () => {
  const h = harness({ leader: false });
  h.ctl.onConnectionState('connected');
  h.ctl.onConnectionState('failed');
  h.advance(C.followerDelayMs - 1);
  assert.equal(h.restarts.length, 0);
  h.advance(1);
  assert.equal(h.restarts.length, 1);
});

test('dois lados recuperando ao mesmo tempo: só o líder reinicia; o seguidor acompanha', () => {
  const leader = harness({ leader: true });
  const follower = harness({ leader: false });
  for (const side of [leader, follower]) {
    side.ctl.onConnectionState('connected');
    side.ctl.onConnectionState('failed');
  }
  // O líder reinicia em t=0; a offer chega ao seguidor (que vê um restart remoto).
  leader.advance(0);
  assert.equal(leader.restarts.length, 1);
  follower.ctl.onRemoteRestart();
  follower.advance(C.attemptTimeoutMs - 1);
  assert.equal(follower.restarts.length, 0, 'o seguidor não compete com o restart do líder');
  // A renegociação do líder deu certo nos dois lados.
  leader.ctl.onConnectionState('connected');
  follower.ctl.onConnectionState('connected');
  leader.advance(120_000);
  follower.advance(120_000);
  assert.equal(leader.restarts.length, 1);
  assert.equal(follower.restarts.length, 0);
});

test('orçamento compartilhado: restarts do outro lado contam como tentativas', () => {
  // Seguidor numa queda longa: o líder envia uma offer de restart a cada tentativa.
  const h = harness({ leader: false });
  h.ctl.onConnectionState('connected');
  h.ctl.onConnectionState('failed');
  for (let i = 1; i <= C.maxAttempts; i++) {
    h.ctl.onRemoteRestart();
    assert.equal(h.ctl.attempt, i, `restart remoto ${i} conta`);
    h.advance(C.attemptTimeoutMs - 1); // a próxima offer do líder chega antes do nosso prazo
  }
  h.advance(C.attemptTimeoutMs);
  assert.equal(h.ctl.status, 'failed', 'desiste junto com o líder, sem recomeçar do zero');
  assert.equal(h.restarts.length, 0, 'o seguidor não enviou restarts próprios');
});

test('restart remoto conectado não muda nada; restart remoto após desistir dá mais um prazo e volta a desistir', () => {
  const h = harness();
  h.ctl.onConnectionState('connected');
  h.ctl.onRemoteRestart(); // renegociação comum (ex.: troca de faixa)
  assert.equal(h.ctl.status, 'connected');
  h.ctl.onConnectionState('failed');
  h.advance(10 * 60_000);
  assert.equal(h.ctl.status, 'failed');
  h.ctl.onRemoteRestart();
  assert.equal(h.ctl.status, 'recovering');
  h.advance(C.attemptTimeoutMs);
  assert.equal(h.ctl.status, 'failed');
  assert.equal(h.restarts.length, 5, 'o restart remoto não dispara restarts nossos além do limite');
});

test('várias quedas seguidas: cada uma recomeça da tentativa 1', () => {
  const h = harness();
  h.ctl.onConnectionState('connected');
  for (let i = 0; i < 3; i++) {
    h.ctl.onConnectionState('failed');
    h.advance(0);
    h.ctl.onConnectionState('failed'); // a primeira tentativa falhou
    h.advance(backoffFor(C, 2, true));
    assert.equal(h.ctl.attempt, 2);
    h.ctl.onConnectionState('connected');
    assert.equal(h.ctl.attempt, 0);
  }
  assert.equal(h.restarts.length, 6);
});

test('candidatos de geração ICE antiga', () => {
  const sdp = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\na=ice-ufrag:NEWu\r\na=ice-pwd:x\r\n';
  assert.equal(iceUfragOf(sdp), 'NEWu');
  assert.equal(iceUfragOf(undefined), null);
  const old = 'candidate:1 1 udp 2122260223 192.168.0.2 50000 typ host generation 0 ufrag OLDu network-id 1';
  const fresh = 'candidate:1 1 udp 2122260223 192.168.0.2 50002 typ host generation 0 ufrag NEWu network-id 1';
  const noUfrag = 'candidate:1 1 udp 2122260223 192.168.0.2 50004 typ host';
  assert.equal(candidateUfrag(old), 'OLDu');
  assert.equal(isStaleCandidate(old, sdp), true);
  assert.equal(isStaleCandidate(fresh, sdp), false);
  assert.equal(isStaleCandidate(noUfrag, sdp), false, 'sem ufrag: aceito');
  assert.equal(isStaleCandidate(old, null), false, 'sem descrição remota: aceito (vai para a fila)');
});
