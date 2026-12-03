// Barra da chamada (T17) e badge MUTADO (T18).
// Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { CallControlsContext } from '../src/lib/callControls.ts';

// callControls importa copy/labels sem extensão (padrão do Vite): o Node precisa do `.ts`.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.includes('/client/src/') &&
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !specifier.endsWith('.ts')
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const { layoutCallControls, menuKeyAction, micBadgeText, MUTED_BADGE, triggerKeyOpensAt } = await import(
  '../src/lib/callControls.ts'
);
import { contrastRatio, WCAG_AA } from '../src/lib/contrast.ts';

const desktop: CallControlsContext = {
  canShareScreen: true,
  isScreenSharing: false,
  hasPtt: true,
  pttOn: false,
  canHideToTray: true,
  hasChat: true,
};

test('desktop: visíveis mic, câmera, tela, chat, ⋯ e Sair; o resto no menu', () => {
  const { primary, overflow } = layoutCallControls(desktop);
  assert.deepEqual(primary, ['mic', 'camera', 'screen', 'chat', 'more', 'leave']);
  assert.deepEqual(overflow, ['pttMode', 'devices', 'tray']);
});

test('nenhuma função some: cada controle aparece em exatamente um lugar', () => {
  const ctx = { ...desktop, isScreenSharing: true, pttOn: true };
  const { primary, overflow } = layoutCallControls(ctx);
  const all = [...primary, ...overflow];
  assert.equal(new Set(all).size, all.length);
  for (const id of ['mic', 'pttTalk', 'camera', 'screen', 'chat', 'leave', 'pttMode', 'screenSwitch', 'devices', 'tray']) {
    assert.ok(all.includes(id as never), `faltou ${id}`);
  }
});

test('no máximo 4 botões de ação + chat + ⋯ + Sair na barra', () => {
  const { primary } = layoutCallControls({ ...desktop, isScreenSharing: true });
  assert.ok(primary.length <= 6, primary.join(','));
});

test('Sair é sempre o último visível', () => {
  for (const ctx of [desktop, { ...desktop, canShareScreen: false, hasPtt: false, canHideToTray: false, hasChat: false }]) {
    const { primary } = layoutCallControls(ctx);
    assert.equal(primary.at(-1), 'leave');
  }
});

test('PTT ligado: botão "Falar" visível logo depois do mic; o modo continua no menu', () => {
  const { primary, overflow } = layoutCallControls({ ...desktop, pttOn: true });
  assert.equal(primary[1], 'pttTalk');
  assert.ok(overflow.includes('pttMode'));
});

test('"Trocar fonte" só existe compartilhando, e vai para o menu', () => {
  assert.ok(!layoutCallControls(desktop).overflow.includes('screenSwitch'));
  assert.ok(layoutCallControls({ ...desktop, isScreenSharing: true }).overflow.includes('screenSwitch'));
});

test('celular: sem tela e sem bandeja; dispositivos ainda no menu', () => {
  const { primary, overflow } = layoutCallControls({
    ...desktop,
    canShareScreen: false,
    canHideToTray: false,
    hasPtt: false,
  });
  assert.deepEqual(primary, ['mic', 'camera', 'chat', 'more', 'leave']);
  assert.deepEqual(overflow, ['devices']);
});

// --- Teclado do menu ----------------------------------------------------------

const none = [false, false, false];

test('↓ e ↑ andam em ciclo', () => {
  assert.deepEqual(menuKeyAction('ArrowDown', 0, none), { type: 'focus', index: 1 });
  assert.deepEqual(menuKeyAction('ArrowDown', 2, none), { type: 'focus', index: 0 });
  assert.deepEqual(menuKeyAction('ArrowUp', 0, none), { type: 'focus', index: 2 });
});

test('setas pulam item desativado', () => {
  assert.deepEqual(menuKeyAction('ArrowDown', 0, [false, true, false]), { type: 'focus', index: 2 });
  assert.deepEqual(menuKeyAction('ArrowUp', 2, [false, true, false]), { type: 'focus', index: 0 });
});

test('Home/End vão ao primeiro/último ativo', () => {
  assert.deepEqual(menuKeyAction('Home', 2, [true, false, false]), { type: 'focus', index: 1 });
  assert.deepEqual(menuKeyAction('End', 0, [false, false, true]), { type: 'focus', index: 1 });
});

test('Esc fecha e devolve o foco; Tab fecha sem devolver', () => {
  assert.deepEqual(menuKeyAction('Escape', 1, none), { type: 'close', returnFocus: true });
  assert.deepEqual(menuKeyAction('Tab', 1, none), { type: 'close', returnFocus: false });
});

test('outras teclas não fazem nada (Enter/Espaço ficam com o botão do item)', () => {
  assert.deepEqual(menuKeyAction('Enter', 1, none), { type: 'none' });
  assert.deepEqual(menuKeyAction('a', 1, none), { type: 'none' });
});

test('sem foco ainda: ↓ vai ao primeiro, ↑ ao último', () => {
  assert.deepEqual(menuKeyAction('ArrowDown', -1, none), { type: 'focus', index: 0 });
  assert.deepEqual(menuKeyAction('ArrowUp', -1, none), { type: 'focus', index: 2 });
});

test('botão ⋯: Enter, Espaço e ↓ abrem no primeiro; ↑ no último; letra não abre', () => {
  assert.equal(triggerKeyOpensAt('Enter', none), 0);
  assert.equal(triggerKeyOpensAt(' ', none), 0);
  assert.equal(triggerKeyOpensAt('ArrowDown', [true, false, false]), 1);
  assert.equal(triggerKeyOpensAt('ArrowUp', none), 2);
  assert.equal(triggerKeyOpensAt('x', none), null);
});

// --- Badge MUTADO ---------------------------------------------------------------

test('badge MUTADO passa no WCAG AA para texto normal (≥ 4,5:1)', () => {
  const ratio = contrastRatio(MUTED_BADGE.text, MUTED_BADGE.background);
  assert.ok(ratio >= WCAG_AA.text, `contraste ${ratio.toFixed(2)}`);
  // valor citado no código e no relatório
  assert.equal(ratio.toFixed(2), '6.47');
});

test('badge MUTADO tem no mínimo 12 px', () => {
  assert.ok(MUTED_BADGE.fontSizePx >= 12);
});

test('texto do badge: sem mic tem prioridade; desmutado = sem badge', () => {
  assert.equal(micBadgeText(true, true), 'SEM MIC');
  assert.equal(micBadgeText(true, false), 'MUTADO');
  assert.equal(micBadgeText(false, false), null);
});

// --- 320 px (T28) -------------------------------------------------------------------

const { dockFits, dockRowWidth, menuLeft } = await import('../src/lib/callControls.ts');

const phone: CallControlsContext = {
  canShareScreen: false,
  isScreenSharing: false,
  hasPtt: true,
  pttOn: false,
  canHideToTray: false,
  hasChat: true,
};

test('celular (sem tela): Mic, Câmera, Chat, ⋯, Sair cabem em 320 px', () => {
  const { primary } = layoutCallControls(phone);
  assert.equal(dockRowWidth(primary), 256);
  assert.ok(dockFits(primary, 320));
});

test('celular com PTT ligado (botão Falar visível) ainda cabe em 320 px', () => {
  assert.ok(dockFits(layoutCallControls({ ...phone, pttOn: true }).primary, 320));
});

test('navegador de desktop estreito (com Tela) cabe em 320 px', () => {
  const { primary } = layoutCallControls({ ...phone, canShareScreen: true });
  assert.equal(dockRowWidth(primary), 298);
  assert.ok(dockFits(primary, 320));
});

test('Tela + PTT ligado em 320 px quebra em 2 linhas (flex-wrap), mas cabe em 360 px', () => {
  const { primary } = layoutCallControls({ ...phone, canShareScreen: true, pttOn: true });
  assert.equal(dockFits(primary, 320), false);
  assert.ok(dockFits(primary, 360));
});

test('menu ⋯ alinha pela direita do botão quando cabe', () => {
  assert.equal(menuLeft(900, 256, 1280), 644);
});

test('menu ⋯ em 320 px não sai pela esquerda', () => {
  assert.equal(menuLeft(195, 256, 320), 8);
});

test('menu ⋯ nunca passa da borda direita e encolhe em tela minúscula', () => {
  assert.equal(menuLeft(320, 256, 320), 320 - 256 - 8);
  assert.equal(menuLeft(200, 256, 240), 8);
});
