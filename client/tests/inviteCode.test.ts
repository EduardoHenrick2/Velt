// Leitura do convite colado no app desktop (código puro ou link /invite/<código>).
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  INVITE_ALPHABET,
  INVITE_CODE_LENGTH,
  isInviteCode,
  parseInviteInput,
} from '../src/services/inviteCode.ts';

test('alfabeto e tamanho iguais aos do servidor', () => {
  const go = readFileSync(new URL('../../server/internal/api/invite_handlers.go', import.meta.url), 'utf8');
  assert.equal(/inviteAlphabet\s*=\s*"([^"]+)"/.exec(go)?.[1], INVITE_ALPHABET);
  assert.equal(Number(/inviteCodeLen\s*=\s*(\d+)/.exec(go)?.[1]), INVITE_CODE_LENGTH);
  // O padrão aceita exatamente o alfabeto.
  for (const c of INVITE_ALPHABET) assert.equal(isInviteCode(c.repeat(6)), true, c);
  for (const c of '01OIL') assert.equal(isInviteCode(c.repeat(6)), false, c);
});

test('código puro, em qualquer caixa e com espaços em volta', () => {
  assert.equal(parseInviteInput('ABC234'), 'ABC234');
  assert.equal(parseInviteInput('abc234'), 'ABC234');
  assert.equal(parseInviteInput('  aBc234\n'), 'ABC234');
});

test('link do convite, como o servidor gera (APP_URL + /invite/ + código)', () => {
  assert.equal(parseInviteInput('https://velt.example.com/invite/ABC234'), 'ABC234');
  assert.equal(parseInviteInput('http://localhost:5173/invite/abc234'), 'ABC234');
  assert.equal(parseInviteInput('  https://velt.example.com/invite/ABC234  '), 'ABC234');
});

test('link com barra final, query, fragmento, subcaminho ou sem esquema', () => {
  assert.equal(parseInviteInput('https://velt.example.com/invite/ABC234/'), 'ABC234');
  assert.equal(parseInviteInput('https://velt.example.com/invite/ABC234?utm=x'), 'ABC234');
  assert.equal(parseInviteInput('https://velt.example.com/invite/ABC234#topo'), 'ABC234');
  assert.equal(parseInviteInput('https://exemplo.com/app/velt/invite/ABC234'), 'ABC234');
  assert.equal(parseInviteInput('velt.example.com/invite/ABC234'), 'ABC234');
  assert.equal(parseInviteInput('HTTPS://VELT.EXAMPLE.COM/INVITE/abc234'), 'ABC234');
});

test('texto que não é convite devolve null', () => {
  const bad = [
    '',
    '   ',
    'abc',
    'ABCDEFG', // 7 caracteres
    'A0O1IL', // caracteres ambíguos fora do alfabeto
    'ABC 234',
    'https://velt.example.com/invite/',
    'https://velt.example.com/invite/ABC',
    'https://velt.example.com/invite/ABC234/extra',
    'https://velt.example.com/app/ABC234',
    'https://velt.example.com/?invite=ABC234',
    'https://velt.example.com/invite/%E0%A4%A', // escape quebrado
    'ftp://velt.example.com/invite/ABC234',
    'javascript:alert(1)//invite/ABC234',
    'entra aí: https://velt.example.com/invite/ABC234',
    `https://velt.example.com/invite/ABC234?${'x'.repeat(3000)}`,
  ];
  for (const input of bad) assert.equal(parseInviteInput(input), null, JSON.stringify(input));
});
