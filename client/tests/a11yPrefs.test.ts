// Testes das preferências de acessibilidade v4 (sem DOM).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_A11Y_PREFS, loadA11yPrefs, saveA11yPrefs } from '../src/services/a11yPrefs.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

test('carrega padrões quando armazenamento está vazio ou inválido', () => {
  assert.deepEqual(loadA11yPrefs(null), DEFAULT_A11Y_PREFS);
  const store = memoryStorage();
  assert.deepEqual(loadA11yPrefs(store), DEFAULT_A11Y_PREFS);
  store.setItem('velt:a11y-prefs:v1', '{json quebrado');
  assert.deepEqual(loadA11yPrefs(store), DEFAULT_A11Y_PREFS);
});

test('salva e recarrega preferências válidas e ignora escala desconhecida', () => {
  const store = memoryStorage();
  const custom = {
    textScale: 125 as const,
    highContrast: true,
    reducedMotion: true,
    systemFont: false,
    largeTargets: true,
    focusMode: true,
  };
  saveA11yPrefs(store, custom);
  assert.deepEqual(loadA11yPrefs(store), custom);

  store.setItem('velt:a11y-prefs:v1', JSON.stringify({ textScale: 999, highContrast: true }));
  const loaded = loadA11yPrefs(store);
  assert.equal(loaded.textScale, 100);
  assert.equal(loaded.highContrast, true);
});
