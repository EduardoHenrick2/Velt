// Push-to-Talk: regras de transmissão, mute, teclas e preferência (lógica pura, sem DOM).
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createAudioControl,
  DEFAULT_PTT_CODE,
  DEFAULT_PTT_PREFERENCE,
  isAllowedPttCode,
  isGateOpen,
  isTransmitting,
  loadPttPreference,
  matchesPttKey,
  NO_SOURCES,
  press,
  PTT_STORAGE_KEY,
  pttKeyLabel,
  pttVisualState,
  release,
  savePttPreference,
  type AudioTrackLike,
  type StorageLike,
  type TransmitInput,
} from '../src/services/pushToTalk.ts';

/** Simula o hook: portão = isGateOpen(modo, fontes), aplicado na track como o useVeltMedia faz. */
function rig(mode: 'normal' | 'ptt') {
  const audio = createAudioControl();
  const track: AudioTrackLike = { enabled: true }; // getUserMedia entrega a track ligada
  let held = NO_SOURCES;
  const sync = (): void => {
    audio.setGate(isGateOpen(mode, held));
    audio.apply([track]);
  };
  sync(); // montagem do hook, antes da entrada na sala
  return {
    track,
    audio,
    press(source: 'key' | 'pointer' | 'button-key') {
      held = press(held, source);
      sync();
    },
    release(source: 'key' | 'pointer' | 'button-key') {
      held = release(held, source);
      sync();
    },
    releaseAll() {
      held = NO_SOURCES;
      sync();
    },
    toggleMic() {
      audio.toggleMic();
      audio.apply([track]);
    },
  };
}

test('modo normal: microfone aberto até mutar', () => {
  const r = rig('normal');
  assert.equal(r.track.enabled, true);
  r.toggleMic();
  assert.equal(r.track.enabled, false);
  r.toggleMic();
  assert.equal(r.track.enabled, true);
});

test('PTT inativo não transmite; ativa ao pressionar e desativa na hora ao soltar', () => {
  const r = rig('ptt');
  assert.equal(r.track.enabled, false, 'a track nasce fechada no modo PTT');
  r.press('key');
  assert.equal(r.track.enabled, true);
  r.release('key');
  assert.equal(r.track.enabled, false);
});

test('mute manual tem prioridade: segurar o PTT mutado não transmite', () => {
  const r = rig('ptt');
  r.toggleMic(); // muta
  r.press('pointer');
  assert.equal(r.track.enabled, false);
  r.toggleMic(); // desmuta ainda segurando: agora transmite
  assert.equal(r.track.enabled, true);
  r.release('pointer');
  assert.equal(r.track.enabled, false);
});

test('regressão: mutar/desmutar com o PTT solto NÃO abre o microfone', () => {
  // O toggleMic antigo lia track.enabled (false com o PTT solto) e religava a track.
  const r = rig('ptt');
  r.toggleMic(); // muta
  r.toggleMic(); // desmuta
  assert.equal(r.track.enabled, false, 'com o PTT solto, desmutar não pode transmitir');
  assert.equal(r.audio.micOn, true);
});

test('várias fontes: soltar uma mantém aberto enquanto outra segura', () => {
  const r = rig('ptt');
  r.press('key');
  r.press('pointer');
  r.release('key');
  assert.equal(r.track.enabled, true);
  r.release('pointer');
  assert.equal(r.track.enabled, false);
});

test('tecla presa / perda de foco: releaseAll fecha tudo', () => {
  const r = rig('ptt');
  r.press('key');
  r.press('button-key');
  r.releaseAll(); // blur da janela, aba oculta, saída da sala
  assert.equal(r.track.enabled, false);
});

test('pressionar a mesma fonte duas vezes não exige duas solturas (auto-repeat)', () => {
  let held = press(NO_SOURCES, 'key');
  held = press(held, 'key');
  held = release(held, 'key');
  assert.equal(held.size, 0);
});

test('troca de dispositivo: a nova track herda micOn && portão', () => {
  const audio = createAudioControl();
  audio.setGate(false); // PTT solto
  const fresh: AudioTrackLike = { enabled: true };
  audio.apply([fresh]);
  assert.equal(fresh.enabled, false, 'nova track não pode transmitir com o PTT solto');
  audio.setGate(true);
  const another: AudioTrackLike = { enabled: false };
  audio.apply([another]);
  assert.equal(another.enabled, true);
});

test('setGate informa se mudou (evita reaplicar à toa)', () => {
  const audio = createAudioControl();
  assert.equal(audio.setGate(true), false);
  assert.equal(audio.setGate(false), true);
  assert.equal(audio.setGate(false), false);
});

test('isTransmitting e estado visual', () => {
  const base: TransmitInput = { mode: 'ptt', held: NO_SOURCES, manualMuted: false, micAvailable: true };
  assert.equal(isTransmitting(base), false);
  assert.equal(pttVisualState(base), 'idle');
  const holding = { ...base, held: press(NO_SOURCES, 'pointer') };
  assert.equal(isTransmitting(holding), true);
  assert.equal(pttVisualState(holding), 'transmitting');
  assert.equal(pttVisualState({ ...holding, manualMuted: true }), 'blocked');
  assert.equal(isTransmitting({ ...holding, manualMuted: true }), false);
  // Microfone desconectado vence tudo.
  assert.equal(pttVisualState({ ...holding, micAvailable: false }), 'unavailable');
  assert.equal(isTransmitting({ ...holding, micAvailable: false }), false);
  // Modo normal ignora as fontes.
  assert.equal(isTransmitting({ ...base, mode: 'normal' }), true);
});

test('tecla do PTT: combinação com Ctrl/Alt/Meta é de outro atalho', () => {
  const ev = (code: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({
    code,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    ...mods,
  });
  assert.equal(matchesPttKey(ev('KeyV'), 'KeyV'), true);
  assert.equal(matchesPttKey(ev('KeyB'), 'KeyV'), false);
  assert.equal(matchesPttKey(ev('KeyV', { ctrlKey: true }), 'KeyV'), false);
  assert.equal(matchesPttKey(ev('KeyV', { altKey: true }), 'KeyV'), false);
  assert.equal(matchesPttKey(ev('KeyV', { metaKey: true }), 'KeyV'), false);
  // A própria tecla modificadora como PTT.
  assert.equal(matchesPttKey(ev('ControlLeft', { ctrlKey: true }), 'ControlLeft'), true);
  assert.equal(matchesPttKey(ev('AltRight', { altKey: true }), 'AltRight'), true);
});

test('teclas reservadas e rótulos', () => {
  for (const code of ['Space', 'Tab', 'Enter', 'Escape', 'KeyM', 'KeyC', 'MetaLeft', '', 'Unidentified']) {
    assert.equal(isAllowedPttCode(code), false, code);
  }
  for (const code of ['KeyV', 'KeyT', 'CapsLock', 'Backquote', 'F13', 'ControlLeft', 'Numpad0', 'Digit4']) {
    assert.equal(isAllowedPttCode(code), true, code);
  }
  assert.equal(pttKeyLabel('KeyV'), 'V');
  assert.equal(pttKeyLabel('Digit4'), '4');
  assert.equal(pttKeyLabel('Numpad0'), 'Num 0');
  assert.equal(pttKeyLabel('Backquote'), '`');
  assert.equal(pttKeyLabel('F13'), 'F13');
  assert.equal(pttKeyLabel('Space'), 'Espaço'); // usado na mensagem de tecla reservada
  assert.equal(DEFAULT_PTT_CODE, 'KeyV');
});

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

test('preferência persiste e volta igual', () => {
  const storage = memoryStorage();
  assert.deepEqual(loadPttPreference(storage), DEFAULT_PTT_PREFERENCE);
  assert.equal(savePttPreference(storage, { mode: 'ptt', code: 'KeyT' }), true);
  assert.deepEqual(loadPttPreference(storage), { mode: 'ptt', code: 'KeyT' });
});

test('preferência inválida ou storage bloqueado volta ao padrão sem quebrar', () => {
  assert.deepEqual(loadPttPreference(memoryStorage({ [PTT_STORAGE_KEY]: '{nao e json' })), DEFAULT_PTT_PREFERENCE);
  assert.deepEqual(loadPttPreference(memoryStorage({ [PTT_STORAGE_KEY]: '"ptt"' })), DEFAULT_PTT_PREFERENCE);
  assert.deepEqual(
    loadPttPreference(memoryStorage({ [PTT_STORAGE_KEY]: JSON.stringify({ mode: 'ptt', code: 'Space' }) })),
    { mode: 'ptt', code: DEFAULT_PTT_CODE },
    'tecla reservada salva por versão antiga volta para V',
  );
  assert.deepEqual(
    loadPttPreference(memoryStorage({ [PTT_STORAGE_KEY]: JSON.stringify({ mode: 'outro', code: 'KeyT' }) })),
    { mode: 'normal', code: 'KeyT' },
  );
  const throwing: StorageLike = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  assert.deepEqual(loadPttPreference(throwing), DEFAULT_PTT_PREFERENCE);
  assert.equal(savePttPreference(throwing, { mode: 'ptt', code: 'KeyV' }), false);
  assert.equal(savePttPreference(null, { mode: 'ptt', code: 'KeyV' }), false);
  assert.deepEqual(loadPttPreference(null), DEFAULT_PTT_PREFERENCE);
});
