// Testes dos tokens de design v4 (lógica pura, sem DOM).
// Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extendTailwindMerge } from 'tailwind-merge';

import { WCAG_AA, contrastRatio, parseHex, relativeLuminance } from '../src/lib/contrast.ts';
import {
  veltAvatarBackgrounds,
  veltColors,
  veltFontFamily,
  veltFontSize,
  veltSizes,
  veltTwMergeConfig,
} from '../src/styles/tokens.ts';
import tailwindConfig from '../tailwind.config.ts';

test('tailwind.config.ts e tokens.ts não divergem', () => {
  const ext = tailwindConfig.theme?.extend as Record<string, Record<string, unknown>>;
  assert.deepEqual(ext.colors.velt, veltColors);
  assert.deepEqual(ext.fontFamily, veltFontFamily);
  assert.deepEqual(ext.fontSize, veltFontSize);
  assert.deepEqual(ext.spacing, veltSizes);
});

const bg = veltColors['bg-primary'];
const card = veltColors['bg-secondary'];

test('parseHex aceita #RGB e #RRGGBB e recusa lixo', () => {
  assert.deepEqual(parseHex('#fff'), [255, 255, 255]);
  assert.deepEqual(parseHex('#00E5FF'), [0, 229, 255]);
  assert.throws(() => parseHex('rgba(0,0,0,1)'));
  assert.throws(() => parseHex('#12345'));
});

test('contrastRatio bate com os valores de referência da WCAG', () => {
  assert.equal(relativeLuminance('#000000'), 0);
  assert.equal(relativeLuminance('#ffffff'), 1);
  assert.equal(contrastRatio('#000', '#fff'), 21);
  assert.equal(contrastRatio('#fff', '#000'), 21, 'ordem dos argumentos não importa');
  assert.equal(contrastRatio('#777', '#777'), 1);
  // #767676 sobre branco é o cinza clássico no limite do AA (≈ 4,54).
  assert.ok(Math.abs(contrastRatio('#767676', '#fff') - 4.54) < 0.01);
});

test('textos da paleta passam AA sobre o fundo e sobre o cartão', () => {
  const textColors = ['text-primary', 'text-secondary', 'accent', 'live', 'error', 'success', 'warning'] as const;
  const surfaces = [['bg-primary', bg], ['bg-secondary', card]] as const;
  for (const name of textColors) {
    for (const [surfaceName, surface] of surfaces) {
      const ratio = contrastRatio(veltColors[name], surface);
      assert.ok(ratio >= WCAG_AA.text, `${name} sobre ${surfaceName}: ${ratio.toFixed(2)} < 4.5`);
    }
  }
});

test('botão primário: texto escuro sobre ciano passa AA', () => {
  assert.ok(contrastRatio(veltColors['bg-primary'], veltColors.accent) >= WCAG_AA.text);
});

test('borda de controle (#6B7280) passa 3:1 como não texto, mas não serve para texto normal', () => {
  const ratio = contrastRatio(veltColors['text-muted'], bg);
  assert.ok(ratio >= WCAG_AA.nonText, `borda: ${ratio.toFixed(2)}`);
  // Trava o aviso da estratégia v4 (4,0:1): text-muted só para texto grande ou desabilitado.
  assert.ok(ratio < WCAG_AA.text);
});

test('velt-border (#1F2937) é só divisória: não basta como borda única de controle', () => {
  assert.ok(contrastRatio(veltColors.border, bg) < WCAG_AA.nonText);
});

test('iniciais claras passam AA em todos os fundos de avatar', () => {
  for (const avatarBg of veltAvatarBackgrounds) {
    const ratio = contrastRatio(veltColors['text-primary'], avatarBg);
    assert.ok(ratio >= WCAG_AA.text, `${avatarBg}: ${ratio.toFixed(2)}`);
  }
});

test('tailwind-merge estendido mantém cor e tamanho velt juntos', () => {
  const merge = extendTailwindMerge(veltTwMergeConfig);
  assert.equal(merge('text-velt-accent text-velt-card'), 'text-velt-accent text-velt-card');
  assert.equal(merge('text-sm text-velt-body'), 'text-velt-body', 'tamanho substitui tamanho');
  assert.equal(merge('text-velt-text-primary text-velt-error'), 'text-velt-error', 'cor substitui cor');
  assert.equal(merge('h-10 h-control'), 'h-control');
  assert.equal(merge('min-h-10 min-h-control-sm'), 'min-h-control-sm');
});
