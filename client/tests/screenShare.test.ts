// Compartilhamento de tela: máquina de estados, regras de plataforma e o campo
// `screen` do contrato. Rodar: npm run test:unit (node --test).
// Isto NÃO testa captura real nem transmissão: ver tests/e2e/screenShare.e2e.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { registerHooks } from 'node:module';

import type { CaptureStream, CaptureTrack, ScreenShareState } from '../src/services/screenShare.ts';
import { MAX_SCREEN_STREAM_ID, parseScreenInfo, sdpPayload } from '../src/types/screenInfo.ts';

// screenShare.ts importa copy/screenShareText sem extensão (padrão do Vite): o Node precisa do `.ts`.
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

const {
  audioCapability,
  audioHint,
  classifyDisplayError,
  contentHintFor,
  createScreenShare,
  displayMediaOptions,
  isScreenShareSupported,
  shareBanner,
  shareNoticeAfterStart,
  surfaceLabel,
} = await import('../src/services/screenShare.ts');

class FakeTrack implements CaptureTrack {
  readyState: MediaStreamTrackState = 'live';
  contentHint = '';
  stops = 0;
  private listeners = new Set<() => void>();
  readonly kind: string;
  private surface: string | undefined;
  constructor(kind: string, surface?: string) {
    this.kind = kind;
    this.surface = surface;
  }
  stop(): void {
    this.stops++;
    this.readyState = 'ended'; // como no navegador: stop() não dispara 'ended'
  }
  getSettings() {
    return { displaySurface: this.surface };
  }
  addEventListener(_type: 'ended', fn: () => void): void {
    this.listeners.add(fn);
  }
  removeEventListener(_type: 'ended', fn: () => void): void {
    this.listeners.delete(fn);
  }
  /** Fim vindo do sistema/navegador. */
  end(): void {
    this.readyState = 'ended';
    for (const fn of [...this.listeners]) fn();
  }
  get listenerCount(): number {
    return this.listeners.size;
  }
}

class FakeStream implements CaptureStream {
  readonly tracks: FakeTrack[];
  constructor(tracks: FakeTrack[]) {
    this.tracks = tracks;
  }
  getTracks() {
    return this.tracks;
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video');
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
}

const screen = (surface = 'monitor', withAudio = false) =>
  new FakeStream([new FakeTrack('video', surface), ...(withAudio ? [new FakeTrack('audio')] : [])]);

const domError = (name: string, message = '') => Object.assign(new Error(message), { name });

/** Seletor controlável: cada capture() fica pendente até resolve/reject. */
function harness() {
  const picks: Array<{ withAudio: boolean; resolve: (s: FakeStream) => void; reject: (e: unknown) => void }> = [];
  const states: Array<ScreenShareState<FakeStream>> = [];
  const ctl = createScreenShare<FakeStream>({
    capture: (withAudio) =>
      new Promise((resolve, reject) => {
        picks.push({ withAudio, resolve, reject });
      }),
    onChange: (s) => states.push(s),
  });
  const last = () => picks[picks.length - 1];
  return { ctl, picks, states, last };
}

test('iniciar: seletor aberto -> ativo com superfície, áudio e contentHint', async () => {
  const { ctl, last } = harness();
  const p = ctl.start(true);
  assert.equal(ctl.getState().status, 'picking');
  assert.equal(last().withAudio, true);
  const s = screen('browser', true);
  last().resolve(s);
  assert.equal(await p, 'started');
  const st = ctl.getState();
  assert.equal(st.status, 'active');
  assert.equal(st.stream, s);
  assert.equal(st.surface, 'browser');
  assert.equal(st.hasAudio, true);
  assert.equal(s.tracks[0].contentHint, 'detail');
});

test('cancelar o seletor (NotAllowedError) não é erro e volta para idle', async () => {
  const { ctl, last } = harness();
  const p = ctl.start(false);
  last().reject(domError('NotAllowedError', 'Permission denied'));
  assert.equal(await p, 'cancelled');
  assert.equal(ctl.getState().status, 'idle');
  assert.equal(ctl.getState().error, null);
});

test('bloqueio do sistema (NotAllowedError "by system") vira erro legível', async () => {
  const { ctl, last } = harness();
  const p = ctl.start(false);
  last().reject(domError('NotAllowedError', 'Permission denied by system'));
  assert.equal(await p, 'failed');
  assert.match(ctl.getState().error ?? '', /sistema bloqueou/);
});

test('parar pelo usuário encerra as tracks e marca endedBy=user', async () => {
  const { ctl, last } = harness();
  const p = ctl.start(true);
  const s = screen('monitor', true);
  last().resolve(s);
  await p;
  ctl.stop();
  assert.equal(ctl.getState().status, 'idle');
  assert.equal(ctl.getState().stream, null);
  assert.equal(ctl.getState().endedBy, 'user');
  assert.ok(s.tracks.every((t) => t.stops === 1));
  assert.equal(s.tracks[0].listenerCount, 0);
});

test('fim pelo sistema/navegador (track ended) encerra o compartilhamento', async () => {
  const { ctl, last } = harness();
  const p = ctl.start(true);
  const s = screen('window', true);
  last().resolve(s);
  await p;
  s.tracks[0].end();
  assert.equal(ctl.getState().status, 'idle');
  assert.equal(ctl.getState().endedBy, 'ended');
  assert.equal(s.tracks[1].stops, 1, 'o áudio da captura também é encerrado');
});

test('trocar a fonte: a antiga só sai quando a nova chega', async () => {
  const { ctl, last } = harness();
  let p = ctl.start(false);
  const a = screen('monitor');
  last().resolve(a);
  await p;

  p = ctl.start(false);
  assert.equal(ctl.getState().status, 'picking');
  assert.equal(ctl.getState().stream, a, 'continua no ar com o seletor aberto');
  assert.equal(a.tracks[0].stops, 0);

  const b = screen('browser');
  last().resolve(b);
  assert.equal(await p, 'replaced');
  assert.equal(ctl.getState().stream, b);
  assert.equal(ctl.getState().surface, 'browser');
  assert.equal(a.tracks[0].stops, 1);
  assert.equal(a.tracks[0].listenerCount, 0);
  // O fim da fonte antiga não derruba a nova.
  a.tracks[0].end();
  assert.equal(ctl.getState().status, 'active');
});

test('cancelar a troca mantém a fonte atual', async () => {
  const { ctl, last } = harness();
  let p = ctl.start(false);
  const a = screen();
  last().resolve(a);
  await p;
  p = ctl.start(false);
  last().reject(domError('NotAllowedError'));
  assert.equal(await p, 'cancelled');
  assert.equal(ctl.getState().status, 'active');
  assert.equal(ctl.getState().stream, a);
  assert.equal(a.tracks[0].stops, 0);
});

test('fonte atual termina com o seletor de troca aberto: fica sem stream e aceita a nova', async () => {
  const { ctl, last } = harness();
  let p = ctl.start(false);
  const a = screen();
  last().resolve(a);
  await p;
  p = ctl.start(false);
  a.tracks[0].end();
  assert.equal(ctl.getState().status, 'picking');
  assert.equal(ctl.getState().stream, null);
  const b = screen();
  last().resolve(b);
  assert.equal(await p, 'started');
  assert.equal(ctl.getState().stream, b);
});

test('fonte termina com o seletor aberto e a troca é cancelada: idle', async () => {
  const { ctl, last } = harness();
  let p = ctl.start(false);
  const a = screen();
  last().resolve(a);
  await p;
  p = ctl.start(false);
  a.tracks[0].end();
  last().reject(domError('NotAllowedError'));
  await p;
  assert.equal(ctl.getState().status, 'idle');
});

test('sair da sala com o seletor aberto: a captura que chegar depois é encerrada', async () => {
  const { ctl, last, states } = harness();
  const p = ctl.start(true);
  ctl.dispose();
  const late = screen('monitor', true);
  const before = states.length;
  last().resolve(late);
  assert.equal(await p, 'aborted');
  assert.ok(late.tracks.every((t) => t.stops === 1), 'nada continua capturando');
  assert.equal(states.length, before, 'sem notificação depois do descarte');
  assert.equal(await ctl.start(false), 'aborted');
});

test('sair da sala compartilhando encerra as tracks', async () => {
  const { ctl, last } = harness();
  const p = ctl.start(true);
  const s = screen('monitor', true);
  last().resolve(s);
  await p;
  ctl.dispose();
  assert.ok(s.tracks.every((t) => t.stops === 1));
  assert.equal(ctl.getState().endedBy, 'left');
});

test('parar com o seletor aberto (sem compartilhamento) descarta a captura', async () => {
  const { ctl, last } = harness();
  const p = ctl.start(false);
  ctl.stop();
  assert.equal(ctl.getState().status, 'idle');
  const late = screen();
  last().resolve(late);
  assert.equal(await p, 'aborted');
  assert.equal(late.tracks[0].stops, 1);
});

test('segundo start com o seletor aberto: busy', async () => {
  const { ctl, picks } = harness();
  void ctl.start(false);
  assert.equal(await ctl.start(false), 'busy');
  assert.equal(picks.length, 1);
});

test('captura sem vídeo é recusada e encerrada', async () => {
  const { ctl, last } = harness();
  const p = ctl.start(true);
  const onlyAudio = new FakeStream([new FakeTrack('audio')]);
  last().resolve(onlyAudio);
  assert.equal(await p, 'failed');
  assert.equal(onlyAudio.tracks[0].stops, 1);
  assert.equal(ctl.getState().status, 'idle');
});

test('erros do seletor', () => {
  assert.deepEqual(classifyDisplayError(domError('NotAllowedError', 'Permission denied by user')), { kind: 'cancelled' });
  for (const name of ['AbortError', 'NotReadableError', 'NotFoundError', 'InvalidStateError', 'NotSupportedError', 'TypeError', 'X']) {
    const f = classifyDisplayError(domError(name));
    assert.equal(f.kind, 'error', name);
  }
  assert.equal(classifyDisplayError('string').kind, 'error');
});

const UA = {
  chromeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  edgeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
  chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  chromeLinux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0',
  safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
};

test('áudio por plataforma: não promete onde não existe', () => {
  assert.equal(audioCapability(UA.chromeWin), 'system');
  assert.equal(audioCapability(UA.edgeWin), 'system'); // WebView2 do Tauri tem UA de Edge
  assert.equal(audioCapability(UA.chromeMac), 'tab');
  assert.equal(audioCapability(UA.chromeLinux), 'tab');
  assert.equal(audioCapability(UA.firefox), 'none');
  assert.equal(audioCapability(UA.safari), 'none');
  assert.equal(audioCapability(UA.android), 'none');
  assert.equal(audioCapability(UA.chromeWin.replace('Chrome/', 'HeadlessChrome/')), 'system');
});

test('suporte: precisa de getDisplayMedia e não é celular', () => {
  const md = { getDisplayMedia: () => undefined };
  assert.equal(isScreenShareSupported(md, UA.chromeWin), true);
  assert.equal(isScreenShareSupported(md, UA.firefox), true);
  assert.equal(isScreenShareSupported({}, UA.chromeWin), false);
  assert.equal(isScreenShareSupported(undefined, UA.chromeWin), false);
  assert.equal(isScreenShareSupported(md, UA.android), false);
  assert.equal(isScreenShareSupported(md, UA.iphone), false);
});

test('opções do getDisplayMedia: áudio só quando pedido', () => {
  const withAudio = displayMediaOptions(true) as Record<string, unknown>;
  const without = displayMediaOptions(false) as Record<string, unknown>;
  assert.equal(without.audio, false);
  assert.equal(without.systemAudio, 'exclude');
  assert.equal(typeof withAudio.audio, 'object');
  assert.equal(withAudio.systemAudio, 'include');
  assert.equal(withAudio.selfBrowserSurface, 'exclude');
});

test('rótulos e dicas de conteúdo', () => {
  assert.equal(surfaceLabel('monitor'), 'Tela inteira');
  assert.equal(surfaceLabel('window'), 'Janela');
  assert.equal(surfaceLabel('browser'), 'Aba do navegador');
  assert.equal(surfaceLabel(null), 'Tela');
  assert.equal(contentHintFor('browser'), 'detail');
  assert.equal(contentHintFor('monitor'), 'motion');
  assert.equal(contentHintFor('window'), 'motion');
});

// --- Contrato: campo `screen` em offer/answer (protocol.md) ---
// protocol.ts (toSignalMessage) monta o payload de offer/answer com sdpPayload.

test('offer/answer preservam screen válido', () => {
  assert.deepEqual(sdpPayload('v=0', { streamId: 'abc' }), { sdp: 'v=0', screen: { streamId: 'abc' } });
});

test('sem screen ou com screen inválido = não está compartilhando (mensagem segue válida)', () => {
  assert.deepEqual(sdpPayload('v=0', undefined), { sdp: 'v=0' });
  for (const bad of [null, 'x', 1, [], {}, { streamId: '' }, { streamId: 3 }, { streamId: 'a'.repeat(MAX_SCREEN_STREAM_ID + 1) }]) {
    assert.deepEqual(sdpPayload('v=0', bad), { sdp: 'v=0' }, JSON.stringify(bad));
  }
  assert.equal(parseScreenInfo({ streamId: 'a'.repeat(MAX_SCREEN_STREAM_ID) })?.streamId.length, MAX_SCREEN_STREAM_ID);
});

test('campos extras dentro de screen não passam adiante', () => {
  assert.deepEqual(sdpPayload('v=0', { streamId: 's', extra: 1 }), { sdp: 'v=0', screen: { streamId: 's' } });
});

// --- Avisos (T37) -------------------------------------------------------------

test('aviso depois de compartilhar: cancelar, navegador sem áudio, áudio não marcado', () => {
  assert.equal(shareNoticeAfterStart('cancelled', 'system', false), 'cancelled');
  assert.equal(shareNoticeAfterStart('started', 'none', false), 'audio-unsupported', 'Firefox/Safari');
  assert.equal(shareNoticeAfterStart('started', 'system', false), 'audio-not-captured', 'não marcou o áudio');
  assert.equal(shareNoticeAfterStart('replaced', 'tab', false), 'audio-not-captured', 'janela no Mac/Linux');
  assert.equal(shareNoticeAfterStart('started', 'system', true), null);
  assert.equal(shareNoticeAfterStart('failed', 'system', false), null, 'erro tem aviso próprio');
  assert.equal(shareNoticeAfterStart('busy', 'none', false), null);
});

test('faixa do cabeçalho: você compartilhando tem prioridade; senão quem compartilha', () => {
  assert.deepEqual(shareBanner(true, ['Ana']), { kind: 'self' });
  assert.deepEqual(shareBanner(false, ['Ana', 'Bia']), { kind: 'remote', names: ['Ana', 'Bia'] });
  assert.equal(shareBanner(false, []), null);
});

test('dica de áudio vem de copy/ e fala a língua do usuário', () => {
  assert.equal(audioHint('none'), 'Este navegador não envia o som da tela, só a imagem.');
  assert.match(audioHint('system'), /marque a opção de áudio/);
  assert.match(audioHint('tab'), /aba/);
});
