// Tour de boas-vindas (T26): máquina de passos, persistência e posicionamento.
// Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFERRED_STEP_IDS,
  initialTourState,
  placeBubble,
  STEP_ANCHORS,
  stepPresentation,
  storageValue,
  tourReducer,
} from '../src/components/onboarding/tourMachine.ts';
import { ONBOARDING_STEPS } from '../src/copy/onboarding.ts';

const TOTAL = ONBOARDING_STEPS.length;

test('primeira visita (nada salvo) começa no passo 0', () => {
  assert.deepEqual(initialTourState(null, TOTAL), { status: 'active', index: 0 });
});

test('"done" e valores legados não mostram o tour de novo', () => {
  for (const v of ['done', '1', 'true', 'lixo', 'step:99']) {
    assert.equal(initialTourState(v, TOTAL).status, 'done', v);
  }
});

test('tour em andamento retoma no passo salvo', () => {
  assert.deepEqual(initialTourState('step:2', TOTAL), { status: 'active', index: 2 });
});

test('Próximo avança e conclui no último', () => {
  let s = initialTourState(null, TOTAL);
  s = tourReducer(s, { type: 'next' }, TOTAL);
  assert.equal(s.index, 1);
  s = tourReducer(s, { type: 'next' }, TOTAL);
  assert.equal(s.index, 2);
  s = tourReducer(s, { type: 'next' }, TOTAL);
  assert.equal(s.status, 'done');
});

test('Voltar não passa do primeiro', () => {
  const s = tourReducer({ status: 'active', index: 0 }, { type: 'back' }, TOTAL);
  assert.deepEqual(s, { status: 'active', index: 0 });
  assert.equal(tourReducer({ status: 'active', index: 2 }, { type: 'back' }, TOTAL).index, 1);
});

test('Pular (e Esc) conclui de qualquer passo', () => {
  assert.equal(tourReducer({ status: 'active', index: 1 }, { type: 'skip' }, TOTAL).status, 'done');
});

test('"Ver o tour de novo" recomeça do 0 mesmo concluído', () => {
  assert.deepEqual(tourReducer({ status: 'done', index: 2 }, { type: 'replay' }, TOTAL), { status: 'active', index: 0 });
});

test('Próximo/Voltar não fazem nada com o tour concluído', () => {
  const done = { status: 'done' as const, index: 1 };
  assert.deepEqual(tourReducer(done, { type: 'next' }, TOTAL), done);
  assert.deepEqual(tourReducer(done, { type: 'back' }, TOTAL), done);
});

test('valor salvo ida e volta', () => {
  for (const s of [{ status: 'active' as const, index: 1 }, { status: 'done' as const, index: 0 }]) {
    const back = initialTourState(storageValue(s), TOTAL);
    assert.equal(back.status, s.status);
    if (s.status === 'active') assert.equal(back.index, s.index);
  }
});

test('passo com âncora visível aponta para ela', () => {
  assert.equal(stepPresentation({ status: 'active', index: 0 }, true, false), 'anchored');
});

test('sem âncora: passos 1 e 2 vão para o centro; o 3 espera a chamada', () => {
  const [welcome, join, controls] = ONBOARDING_STEPS;
  assert.equal(stepPresentation({ status: 'active', index: 0 }, false, DEFERRED_STEP_IDS.has(welcome.id)), 'centered');
  assert.equal(stepPresentation({ status: 'active', index: 1 }, false, DEFERRED_STEP_IDS.has(join.id)), 'centered');
  assert.equal(stepPresentation({ status: 'active', index: 2 }, false, DEFERRED_STEP_IDS.has(controls.id)), 'deferred');
});

test('concluído nunca aparece', () => {
  assert.equal(stepPresentation({ status: 'done', index: 0 }, true, false), 'hidden');
});

test('todo passo do copy tem seletor de âncora', () => {
  for (const step of ONBOARDING_STEPS) assert.ok(STEP_ANCHORS[step.id], step.id);
});

// --- posicionamento ---------------------------------------------------------------

const vp = { width: 1280, height: 800 };
const bubble = { width: 300, height: 160 };

test('cabe embaixo: balão abaixo da âncora, centralizado', () => {
  const p = placeBubble({ top: 100, left: 500, width: 100, height: 40 }, bubble, vp);
  assert.equal(p.side, 'bottom');
  assert.equal(p.top, 152);
  assert.equal(p.left, 400);
  assert.equal(p.arrowLeft, 150);
});

test('perto do rodapé (barra da chamada): balão em cima', () => {
  const p = placeBubble({ top: 740, left: 400, width: 480, height: 56 }, bubble, vp);
  assert.equal(p.side, 'top');
  assert.equal(p.top, 740 - 12 - 160);
});

test('âncora no canto esquerdo: balão preso à margem e seta sobre a âncora', () => {
  const p = placeBubble({ top: 60, left: 10, width: 24, height: 24 }, bubble, vp);
  assert.equal(p.left, 8);
  assert.equal(p.arrowLeft, 16);
});

test('tela de 320 px: balão nunca sai da janela', () => {
  const small = { width: 320, height: 640 };
  const p = placeBubble({ top: 300, left: 280, width: 32, height: 32 }, { width: 304, height: 180 }, small);
  assert.ok(p.left >= 8 && p.left + 304 <= 320 - 8 + 0.0001, String(p.left));
});
