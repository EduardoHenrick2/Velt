// Lobby pré-chamada: preferências salvas e acesso a dispositivos
// (lógica pura, sem DOM). Rodar: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_LOBBY_PREFS,
  LOBBY_PREFS_KEY,
  loadLobbyPrefs,
  saveLobbyPrefs,
  type StorageLike,
} from '../src/services/lobbyPrefs.ts';
import {
  acquireTrack,
  classifyMediaError,
  issueMessage,
  MediaAccessError,
  type GetUserMedia,
} from '../src/services/mediaAccess.ts';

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

// --- preferências -------------------------------------------------------------

test('prefs: padrão sem nada salvo (câmera desligada, microfone ligado)', () => {
  const prefs = loadLobbyPrefs(memoryStorage());
  assert.deepEqual(prefs, DEFAULT_LOBBY_PREFS);
  assert.equal(prefs.camOn, false, 'a câmera nunca liga sozinha na primeira vez');
  assert.equal(prefs.micOn, true);
});

test('prefs: sem storage (modo privado / bloqueado) usa o padrão', () => {
  assert.deepEqual(loadLobbyPrefs(null), DEFAULT_LOBBY_PREFS);
  const throwing: StorageLike = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceeded');
    },
  };
  assert.deepEqual(loadLobbyPrefs(throwing), DEFAULT_LOBBY_PREFS);
  assert.doesNotThrow(() => saveLobbyPrefs(throwing, DEFAULT_LOBBY_PREFS));
});

test('prefs: ida e volta preserva as escolhas', () => {
  const storage = memoryStorage();
  const prefs = {
    micOn: false,
    camOn: true,
    audioInputId: 'mic-2',
    videoInputId: 'cam-1',
    audioOutputId: 'spk-3',
    nickname: 'Ana',
    room: 'squad',
  };
  saveLobbyPrefs(storage, prefs);
  assert.deepEqual(loadLobbyPrefs(storage), prefs);
});

test('prefs: a senha da sala nunca é salva', () => {
  const storage = memoryStorage();
  saveLobbyPrefs(storage, { ...DEFAULT_LOBBY_PREFS, password: 'segredo' } as never);
  assert.equal(storage.data[LOBBY_PREFS_KEY].includes('segredo'), false);
  assert.equal('password' in JSON.parse(storage.data[LOBBY_PREFS_KEY]), false);
});

test('prefs: valores corrompidos caem no padrão campo a campo', () => {
  const storage = memoryStorage({
    [LOBBY_PREFS_KEY]: JSON.stringify({
      micOn: 'sim',
      camOn: true,
      audioInputId: 42,
      videoInputId: 'x'.repeat(1000),
      audioOutputId: '',
      nickname: 'n'.repeat(200),
      room: 7,
    }),
  });
  const prefs = loadLobbyPrefs(storage);
  assert.equal(prefs.micOn, DEFAULT_LOBBY_PREFS.micOn);
  assert.equal(prefs.camOn, true);
  assert.equal(prefs.audioInputId, null);
  assert.equal(prefs.videoInputId, null, 'deviceId absurdo é descartado');
  assert.equal(prefs.audioOutputId, null, "'' = padrão do sistema");
  assert.equal(prefs.nickname.length, 64, 'apelido limitado ao máximo do protocolo');
  assert.equal(prefs.room, DEFAULT_LOBBY_PREFS.room);
});

test('prefs: JSON inválido não quebra', () => {
  assert.deepEqual(loadLobbyPrefs(memoryStorage({ [LOBBY_PREFS_KEY]: '{oops' })), DEFAULT_LOBBY_PREFS);
  assert.deepEqual(loadLobbyPrefs(memoryStorage({ [LOBBY_PREFS_KEY]: 'null' })), DEFAULT_LOBBY_PREFS);
});

// --- classificação de erros ---------------------------------------------------

const domError = (name: string): Error => Object.assign(new Error(name), { name });

test('erros: classificação por nome do DOMException', () => {
  assert.equal(classifyMediaError(domError('NotAllowedError')), 'denied');
  assert.equal(classifyMediaError(domError('SecurityError')), 'denied');
  assert.equal(classifyMediaError(domError('NotFoundError')), 'notfound');
  assert.equal(classifyMediaError(domError('OverconstrainedError')), 'notfound');
  assert.equal(classifyMediaError(domError('NotReadableError')), 'busy');
  assert.equal(classifyMediaError(domError('AbortError')), 'busy');
  assert.equal(classifyMediaError(new Error('?')), 'error');
  assert.equal(classifyMediaError('string'), 'error');
});

test('erros: mensagens dizem qual dispositivo e o que fazer', () => {
  assert.match(issueMessage('videoinput', 'denied'), /câmera/i);
  assert.match(issueMessage('audioinput', 'denied'), /microfone/i);
  assert.match(issueMessage('audioinput', 'denied'), /permiss/i);
  assert.match(issueMessage('videoinput', 'disconnected'), /desconectad/i);
  assert.match(issueMessage('videoinput', 'busy'), /outro aplicativo/i);
  assert.match(issueMessage('audioinput', 'notfound'), /nenhum microfone/i);
  assert.match(issueMessage('videoinput', 'insecure'), /HTTPS/);
});

// --- aquisição de uma track ---------------------------------------------------

interface FakeTrack {
  kind: string;
  deviceId: string;
  stopped: boolean;
  stop(): void;
}

function fakeStream(kind: 'audio' | 'video', deviceId: string) {
  const track: FakeTrack = {
    kind,
    deviceId,
    stopped: false,
    stop() {
      this.stopped = true;
    },
  };
  return {
    track,
    stream: {
      getAudioTracks: () => (kind === 'audio' ? [track] : []),
      getVideoTracks: () => (kind === 'video' ? [track] : []),
      getTracks: () => [track],
    },
  };
}

/** getUserMedia falso: `devices` existentes; `deny` = permissão negada. */
function fakeGum(devices: string[], options: { deny?: boolean; busy?: boolean } = {}) {
  const calls: MediaStreamConstraints[] = [];
  const gum = async (constraints: MediaStreamConstraints) => {
    calls.push(constraints);
    if (options.deny) throw domError('NotAllowedError');
    if (options.busy) throw domError('NotReadableError');
    const kind = constraints.audio ? 'audio' : 'video';
    const spec = (constraints.audio || constraints.video) as MediaTrackConstraints | boolean;
    const exact = typeof spec === 'object' ? (spec.deviceId as { exact?: string } | undefined)?.exact : undefined;
    if (exact !== undefined && !devices.includes(exact)) throw domError('OverconstrainedError');
    if (devices.length === 0) throw domError('NotFoundError');
    return fakeStream(kind, exact ?? devices[0]).stream;
  };
  return { gum: gum as unknown as GetUserMedia, calls };
}

test('aquisição: pede só o tipo pedido (câmera não pede microfone e vice-versa)', async () => {
  const { gum, calls } = fakeGum(['cam-1']);
  await acquireTrack(gum, 'videoinput', null, {});
  assert.equal(calls.length, 1);
  assert.ok(calls[0].video);
  assert.equal(calls[0].audio, undefined, 'nada de permissão de microfone');

  const mic = fakeGum(['mic-1']);
  await acquireTrack(mic.gum, 'audioinput', null, {});
  assert.equal(mic.calls[0].video, undefined, 'nada de permissão de câmera');
});

test('aquisição: dispositivo preferido presente é usado com exact', async () => {
  const { gum, calls } = fakeGum(['cam-1', 'cam-2']);
  const result = await acquireTrack(gum, 'videoinput', 'cam-2', { frameRate: { ideal: 60 } });
  assert.equal((result.track as unknown as FakeTrack).deviceId, 'cam-2');
  assert.equal(result.fellBack, false);
  assert.deepEqual((calls[0].video as MediaTrackConstraints).deviceId, { exact: 'cam-2' });
  assert.deepEqual((calls[0].video as MediaTrackConstraints).frameRate, { ideal: 60 }, 'mantém a qualidade');
});

test('aquisição: preferido desconectado cai no padrão e avisa (fellBack)', async () => {
  const { gum, calls } = fakeGum(['cam-1']);
  const result = await acquireTrack(gum, 'videoinput', 'cam-sumiu', {});
  assert.equal((result.track as unknown as FakeTrack).deviceId, 'cam-1');
  assert.equal(result.fellBack, true);
  assert.equal(calls.length, 2);
  assert.equal((calls[1].video as MediaTrackConstraints).deviceId, undefined);
});

test('aquisição: permissão negada não tenta de novo e vira MediaAccessError', async () => {
  const { gum, calls } = fakeGum(['cam-1'], { deny: true });
  await assert.rejects(acquireTrack(gum, 'videoinput', 'cam-1', {}), (error: unknown) => {
    assert.ok(error instanceof MediaAccessError);
    assert.equal(error.reason, 'denied');
    assert.equal(error.kind, 'videoinput');
    assert.match(error.message, /câmera/i);
    return true;
  });
  assert.equal(calls.length, 1, 'negado com exact não pede de novo sem exact');
});

test('aquisição: sem nenhum dispositivo = notfound', async () => {
  const { gum } = fakeGum([]);
  await assert.rejects(acquireTrack(gum, 'audioinput', null, {}), (error: unknown) => {
    assert.ok(error instanceof MediaAccessError);
    assert.equal(error.reason, 'notfound');
    return true;
  });
});

test('aquisição: em uso por outro app = busy', async () => {
  const { gum } = fakeGum(['cam-1'], { busy: true });
  await assert.rejects(acquireTrack(gum, 'videoinput', null, {}), { reason: 'busy' });
});

test('aquisição: sem getUserMedia (HTTP sem TLS) = insecure', async () => {
  await assert.rejects(acquireTrack(undefined, 'videoinput', null, {}), { reason: 'insecure' });
});
