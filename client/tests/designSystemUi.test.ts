import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Resolve extensionless relative imports and transpile .tsx inside client/src/
// for Node ESM test execution without altering tsconfig.json or Vite resolution.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.includes('/client/src/') &&
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.(ts|tsx|js|jsx|mjs|cjs|json)$/.test(specifier)
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      for (const ext of ['.tsx', '.ts']) {
        if (fs.existsSync(path.resolve(parentDir, `${specifier}${ext}`))) {
          return nextResolve(`${specifier}${ext}`, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.tsx')) {
      const source = fs.readFileSync(fileURLToPath(url), 'utf-8');
      const { outputText } = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
        fileName: fileURLToPath(url),
      });
      return { format: 'module', shortCircuit: true, source: outputText };
    }
    return nextLoad(url, context);
  },
});

const { WCAG_AA, contrastRatio, parseHex } = await import('../src/lib/contrast.ts');

function compositeRgbaOverHex(rgba: string, bgHex: string): string {
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(rgba.trim());
  if (!m) throw new Error(`RGBA inválido: ${rgba}`);
  const [fgR, fgG, fgB] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const alpha = m[4] !== undefined ? Number(m[4]) : 1;
  const [bgR, bgG, bgB] = parseHex(bgHex);
  const blend = (fg: number, bg: number) => Math.round(fg * alpha + bg * (1 - alpha));
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toHex(blend(fgR, bgR))}${toHex(blend(fgG, bgG))}${toHex(blend(fgB, bgB))}`;
}
const {
  dsBreakpoints,
  dsColors,
  dsRadii,
  dsSpacing,
  dsTypography,
  tokens,
  veltColors,
} = await import('../src/tokens.ts');
const {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Tooltip,
  uiBadgeVariants,
  uiButtonVariants,
} = await import('../src/ui/index.ts');

test('tokens.ts expõe paleta, escala tipográfica, espaçamento, raios e mantém compatibilidade v4', () => {
  assert.equal(dsColors.primary, '#06B6D4');
  assert.equal(dsColors.bg, '#0F172A');
  assert.equal(dsColors.text, '#F1F5F9');

  for (const semantic of ['success', 'warning', 'danger', 'info'] as const) {
    assert.ok(semantic in dsColors, `semântica ausente: ${semantic}`);
  }

  assert.deepEqual(Object.keys(dsTypography), ['xs', 'sm', 'base', 'lg', 'xl', '2xl']);
  assert.deepEqual(Object.keys(dsSpacing).map(Number), [2, 4, 6, 8, 12, 16, 20, 24]);
  assert.deepEqual(dsRadii, { sm: '4px', md: '8px', lg: '12px' });
  assert.equal(dsBreakpoints.minWidth, '320px');

  assert.equal(tokens.colors, dsColors);
  assert.ok(veltColors.accent, 're-export de styles/tokens preservado');
});

test('dsColors atende contraste WCAG AA (>= 4.5:1) em bg e surface', () => {
  const foregrounds = ['text', 'textMuted', 'primary', 'success', 'warning', 'danger', 'info'] as const;
  const surfaces = [
    ['bg', dsColors.bg],
    ['surface', dsColors.surface],
  ] as const;

  for (const fg of foregrounds) {
    for (const [surfaceName, surfaceHex] of surfaces) {
      const ratio = contrastRatio(dsColors[fg], surfaceHex);
      assert.ok(
        ratio >= WCAG_AA.text,
        `${fg} (${dsColors[fg]}) sobre ${surfaceName} (${surfaceHex}): ${ratio.toFixed(2)} < ${WCAG_AA.text}`,
      );
    }
  }

  for (const fill of ['primary', 'danger', 'success', 'warning', 'info'] as const) {
    const ratio = contrastRatio(dsColors.bg, dsColors[fill]);
    assert.ok(ratio >= WCAG_AA.text, `texto escuro sobre ${fill}: ${ratio.toFixed(2)} < ${WCAG_AA.text}`);
  }
});

test('globals.css declara CSS variables --ds-*, suporte a 320px e env(safe-area-inset-top)', () => {
  const cssPath = path.resolve(import.meta.dirname, '../src/styles/globals.css');
  const css = fs.readFileSync(cssPath, 'utf-8');

  assert.match(css, /--ds-primary:\s*#06B6D4/);
  assert.match(css, /--ds-bg:\s*#0F172A/);
  assert.match(css, /--ds-text:\s*#F1F5F9/);
  assert.match(css, /--ds-danger:\s*#F87171/);
  assert.match(css, /--ds-radius-sm:\s*4px/);
  assert.match(css, /--ds-radius-md:\s*8px/);
  assert.match(css, /--ds-radius-lg:\s*12px/);
  assert.match(css, /min-width:\s*320px/);
  assert.match(css, /env\(safe-area-inset-top/);
});

test('Button (Sair) e Badge (MUTADO) compartilham o token --ds-danger e estados padronizados', () => {
  const dangerBtn = uiButtonVariants({ variant: 'danger' });
  const dangerBadge = uiBadgeVariants({ variant: 'danger' });

  assert.match(dangerBtn, /var\(--ds-danger\)/);
  assert.match(dangerBadge, /var\(--ds-danger\)/);
  assert.match(dangerBadge, /var\(--ds-danger-hover\)/);

  const badgeSurfaceBg = compositeRgbaOverHex(dsColors.dangerSoft, dsColors.surface);
  const badgeContrast = contrastRatio(dsColors.dangerHover, badgeSurfaceBg);
  assert.ok(
    badgeContrast >= WCAG_AA.text,
    `Badge danger (${dsColors.dangerHover}) sobre dangerSoft em Card (${badgeSurfaceBg}): ${badgeContrast.toFixed(2)} < ${WCAG_AA.text}`,
  );

  for (const variant of ['primary', 'secondary', 'ghost', 'danger'] as const) {
    const classes = uiButtonVariants({ variant });
    assert.match(classes, /hover:/, `${variant} deve ter estado hover`);
    assert.match(classes, /focus-visible:/, `${variant} deve ter estado focus-visible`);
    assert.match(classes, /disabled:/, `${variant} deve ter estado disabled`);
    assert.match(classes, /active:/, `${variant} deve ter estado active`);
  }
});

test('componentes client/src/ui renderizam em SSR com estados de loading, erro e acessibilidade', () => {
  const sairHtml = renderToStaticMarkup(createElement(Button, { variant: 'danger', loading: true }, 'Sair'));
  assert.match(sairHtml, /aria-busy="true"/);
  assert.match(sairHtml, /disabled=""/);
  assert.match(sairHtml, /Sair/);

  const mutadoHtml = renderToStaticMarkup(createElement(Badge, { variant: 'danger' }, 'MUTADO'));
  assert.match(mutadoHtml, /MUTADO/);

  const cardHtml = renderToStaticMarkup(
    createElement(
      Card,
      { interactive: true },
      createElement(CardHeader, null, createElement(CardTitle, null, 'Sala')),
      createElement(CardContent, null, 'Conteúdo'),
    ),
  );
  assert.match(cardHtml, /Sala/);
  assert.match(cardHtml, /Conteúdo/);

  const inputHtml = renderToStaticMarkup(
    createElement(Input, { label: 'Nome', error: 'Obrigatório', loading: true }),
  );
  assert.match(inputHtml, /aria-invalid="true"/);
  assert.match(inputHtml, /aria-busy="true"/);
  assert.match(inputHtml, /Obrigatório/);

  assert.equal(typeof Tooltip, 'function');
});
