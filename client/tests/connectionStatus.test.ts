// Indicador de conexão da chamada (T15).
// Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONNECTION_TONE_COLORS, connectionView, type ConnectionTexts } from '../src/lib/connectionStatus.ts';
import { contrastRatio, WCAG_AA } from '../src/lib/contrast.ts';
import { LABELS } from '../src/copy/labels.ts';
import { ERRORS, reconnectAttempt } from '../src/copy/errors.ts';

const texts: ConnectionTexts = {
  connected: LABELS.status.connected,
  connecting: LABELS.status.connecting,
  reconnecting: LABELS.status.reconnecting,
  rejected: LABELS.status.rejected,
  failed: ERRORS.reconnectFailed.title,
  attempt: reconnectAttempt,
};

test('conectado e mídia pronta: verde, "Conectado", discreto', () => {
  const v = connectionView({ status: 'connected', attempt: 0, maxAttempts: 5 }, texts);
  assert.equal(v.tone, 'ok');
  assert.equal(v.label, 'Conectado');
  assert.equal(v.prominent, false);
  assert.equal(v.showReconnect, false);
});

test('conectado mas ICE ainda carregando: amarelo "Conectando…"', () => {
  const v = connectionView({ status: 'connected', attempt: 0, maxAttempts: 5 }, texts, false);
  assert.equal(v.tone, 'pending');
  assert.equal(v.label, LABELS.status.connecting);
});

test('idle (antes do 1º aviso do useSignaling) conta como conectando', () => {
  assert.equal(connectionView({ status: 'idle', attempt: 0, maxAttempts: 0 }, texts).label, LABELS.status.connecting);
});

test('reconectando: amarelo, "Tentativa X de N", em destaque', () => {
  const v = connectionView({ status: 'reconnecting', attempt: 2, maxAttempts: 5 }, texts);
  assert.equal(v.tone, 'pending');
  assert.equal(v.label, 'Reconectando…');
  assert.equal(v.detail, 'Tentativa 2 de 5');
  assert.equal(v.prominent, true);
  assert.equal(v.showReconnect, false);
});

test('reconectando sem tentativa ainda: sem detalhe', () => {
  assert.equal(connectionView({ status: 'reconnecting', attempt: 0, maxAttempts: 5 }, texts).detail, null);
});

test('falhou: vermelho e botão Reconectar', () => {
  const v = connectionView({ status: 'failed', attempt: 5, maxAttempts: 5 }, texts);
  assert.equal(v.tone, 'error');
  assert.equal(v.label, ERRORS.reconnectFailed.title);
  assert.equal(v.showReconnect, true);
});

test('recusado: vermelho sem Reconectar (o banner de recusa já tem "Voltar")', () => {
  const v = connectionView({ status: 'rejected', attempt: 0, maxAttempts: 5 }, texts);
  assert.equal(v.tone, 'error');
  assert.equal(v.showReconnect, false);
});

test('texto de cada tom passa no AA sobre o fundo do cabeçalho (#0a1017)', () => {
  for (const [tone, c] of Object.entries(CONNECTION_TONE_COLORS)) {
    const ratio = contrastRatio(c.text, '#0a1017');
    assert.ok(ratio >= WCAG_AA.text, `${tone}: ${ratio.toFixed(2)}`);
  }
});

test('ponto de cada tom passa no mínimo de componente não textual (3:1)', () => {
  for (const [tone, c] of Object.entries(CONNECTION_TONE_COLORS)) {
    const ratio = contrastRatio(c.dot, '#0a1017');
    assert.ok(ratio >= WCAG_AA.nonText, `${tone}: ${ratio.toFixed(2)}`);
  }
});
