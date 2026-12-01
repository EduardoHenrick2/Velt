// client/tests/e2e/screenShare.e2e.mjs
//
// Compartilhamento de tela com WebRTC REAL: um Chrome headless, um contexto
// isolado por usuário (= um usuário), câmera/microfone falsos do Chrome e
// CAPTURA DE ABA REAL (getDisplayMedia escolhe sozinho a aba com o título
// VELT-SHARE-TARGET, que toca um tom e anima um canvas: vídeo e áudio de
// verdade). Não roda no `npm run test:unit`.
//
// O que é real: captura, envio pela rede local (candidatos host), recepção e
// exibição no outro usuário, fim da captura ao fechar a aba capturada (o
// navegador encerra a track, como o "Parar compartilhamento" do Chrome).
// O que é simulado (registrado no relatório): o cancelamento do seletor nativo
// (getDisplayMedia substituído por um que rejeita com NotAllowedError, o que o
// Chrome devolve ao cancelar) e a demora do seletor no teste "sair com o
// seletor aberto" (atraso antes da captura real).
//
// O servidor de sinalização daqui é um substituto de TESTE do servidor Go
// (que não roda nesta máquina): segue o .kiro/specs/protocol.md e repassa o
// payload de offer/answer sem tocar nele, como o Go.
//
// Uso (na pasta client/):
//   VITE_SIGNALING_URL=ws://127.0.0.1:47131 npx vite build --outDir <build>
//   node tests/e2e/screenShare.e2e.mjs <build> [pasta de saída]
// CHROME_PATH aponta outro Chrome/Edge. Duração: ~3 minutos.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

if (!process.argv[2]) {
  console.error('uso: node tests/e2e/screenShare.e2e.mjs <pasta do build> [pasta de saída]');
  process.exit(2);
}
const SITE = path.resolve(process.argv[2]);
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : fs.mkdtempSync(path.join(os.tmpdir(), 'velt-screen-e2e-'));
fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
// Precisa bater com o VITE_SIGNALING_URL do build (SIGNAL_PORT muda a porta).
const SIGNAL_PORT = Number(process.env.SIGNAL_PORT ?? 47131);
const TARGET_TITLE = 'VELT-SHARE-TARGET';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const ts = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

// ============================================================================
// Resultado
// ============================================================================
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${ts()}] ${name}${detail ? ` — ${detail}` : ''}`);
}

// ============================================================================
// Servidor de sinalização de TESTE (protocol.md) + estáticos + /ice-servers
// ============================================================================
const signal = {
  refuse: false,
  rooms: new Map(), // room -> { password, clients: Map<userId, client> }
  sockets: new Set(),
  log: [], // { at, type, from, to, screen }
  names: new Map(), // userId -> nickname
};

function wsSend(socket, text) {
  const data = Buffer.from(text);
  let header;
  if (data.length < 126) header = Buffer.from([0x81, data.length]);
  else if (data.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(data.length), 2);
  }
  if (!socket.destroyed) socket.write(Buffer.concat([header, data]));
}

function wsClose(socket, code, reason) {
  const body = Buffer.alloc(2 + Buffer.byteLength(reason));
  body.writeUInt16BE(code, 0);
  body.write(reason, 2);
  if (!socket.destroyed) socket.end(Buffer.concat([Buffer.from([0x88, body.length]), body]));
}

function leave(client) {
  const room = signal.rooms.get(client.room);
  if (!room || room.clients.get(client.id) !== client) return;
  room.clients.delete(client.id);
  if (room.clients.size === 0) signal.rooms.delete(client.room);
  const msg = JSON.stringify({ type: 'user-left', room: client.room, sender: client.id, payload: { userId: client.id } });
  for (const peer of room.clients.values()) wsSend(peer.socket, msg);
}

function onClientMessage(client, text) {
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    return wsClose(client.socket, 4003, 'invalid message');
  }
  const room = signal.rooms.get(client.room);
  if (!room) return;
  msg.room = client.room;
  msg.sender = client.id;
  if (msg.type === 'offer' || msg.type === 'answer') {
    signal.log.push({
      at: Date.now(),
      type: msg.type,
      from: signal.names.get(client.id),
      to: signal.names.get(msg.target),
      screen: msg.payload?.screen?.streamId ?? null,
      bytes: text.length,
    });
  }
  // Payload repassado sem alteração (como o servidor Go).
  const data = JSON.stringify(msg);
  if (msg.target) {
    const peer = room.clients.get(msg.target);
    if (peer) wsSend(peer.socket, data);
  } else {
    for (const peer of room.clients.values()) if (peer !== client) wsSend(peer.socket, data);
  }
}

function acceptWebSocket(req, socket) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/ws' || signal.refuse) {
    socket.end('HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n');
    return;
  }
  const accept = createHash('sha1')
    .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  signal.sockets.add(socket);
  socket.setNoDelay(true);

  const roomName = (url.searchParams.get('room') ?? '').trim();
  const id = (url.searchParams.get('userId') ?? '').trim();
  const nickname = (url.searchParams.get('nickname') ?? '').trim();
  const password = url.searchParams.get('password') ?? '';
  const client = { socket, room: roomName, id, nickname };

  if (!roomName || !id || !nickname) return wsClose(socket, 4003, 'invalid connection parameters');
  let room = signal.rooms.get(roomName);
  if (room && room.password !== password) return wsClose(socket, 4004, 'wrong password');
  if (!room) {
    room = { password, clients: new Map() };
    signal.rooms.set(roomName, room);
  }
  if (room.clients.has(id)) return wsClose(socket, 4002, 'duplicate user');
  if (room.clients.size >= 6) return wsClose(socket, 4001, 'room full');

  for (const [peerId, peer] of room.clients) {
    wsSend(socket, JSON.stringify({ type: 'user-joined', room: roomName, sender: peerId, payload: { userId: peerId, nickname: peer.nickname } }));
  }
  const joined = JSON.stringify({ type: 'user-joined', room: roomName, sender: id, payload: { userId: id, nickname } });
  for (const peer of room.clients.values()) wsSend(peer.socket, joined);
  room.clients.set(id, client);
  signal.names.set(id, nickname);

  let buf = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const opcode = buf[0] & 0x0f;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        off = 10;
      }
      const masked = (buf[1] & 0x80) !== 0;
      const maskOff = off;
      if (masked) off += 4;
      if (buf.length < off + len) return;
      const payload = Buffer.from(buf.subarray(off, off + len));
      if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= buf[maskOff + (i % 4)];
      buf = buf.subarray(off + len);
      if (opcode === 0x1) onClientMessage(client, payload.toString('utf8'));
      else if (opcode === 0x8) socket.end(Buffer.from([0x88, 0]));
      else if (opcode === 0x9) socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload]));
    }
  });
  const cleanup = () => {
    signal.sockets.delete(socket);
    leave(client);
  };
  socket.on('close', cleanup);
  socket.on('error', cleanup);
}

// Página-alvo da captura: tom contínuo (áudio da aba) + canvas animado (vídeo).
const TARGET_HTML = `<!doctype html><title>${TARGET_TITLE}</title>
<body style="margin:0;background:#111">
<canvas id="c" width="1280" height="720" style="width:100vw;height:100vh"></canvas>
<script>
  const ctx = document.getElementById('c').getContext('2d');
  let n = 0;
  (function draw() {
    n++;
    ctx.fillStyle = 'hsl(' + (n % 360) + ',70%,40%)';
    ctx.fillRect(0, 0, 1280, 720);
    ctx.fillStyle = '#fff';
    ctx.font = '96px sans-serif';
    ctx.fillText('TELA ' + n, 80, 380);
    requestAnimationFrame(draw);
  })();
  window.startTone = () => {
    const ac = new AudioContext();
    const osc = ac.createOscillator();
    osc.frequency.value = 440;
    osc.connect(ac.destination);
    osc.start();
    window.__ac = ac;
    return ac.state;
  };
</script>`;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const site = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/target') {
    res.setHeader('content-type', 'text/html');
    return res.end(TARGET_HTML);
  }
  if (p === '/') p = '/index.html';
  const file = path.join(SITE, p);
  if (!file.startsWith(SITE)) return res.writeHead(403).end();
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end();
    res.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
    res.end(data);
  });
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const APP = `http://127.0.0.1:${site.address().port}/`;

const signalHttp = http.createServer((req, res) => {
  if (new URL(req.url, 'http://x').pathname === '/ice-servers') {
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ iceServers: [], ttl: 0 }));
  }
  res.writeHead(404).end();
});
signalHttp.on('upgrade', acceptWebSocket);
await new Promise((resolve, reject) => {
  signalHttp.once('error', reject);
  signalHttp.listen(SIGNAL_PORT, '127.0.0.1', resolve);
});

// ============================================================================
// Chrome + CDP
// ============================================================================
// Sem --use-fake-ui-for-media-stream: com ele o getDisplayMedia devolve uma
// "tela" sintética. Câmera/microfone são liberados por Browser.grantPermissions.
const profile = fs.mkdtempSync(path.join(OUT, 'chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
  '--use-fake-device-for-media-stream',
  `--auto-select-tab-capture-source-by-title=${TARGET_TITLE}`,
  '--disable-features=WebRtcHideLocalIpsWithMdns',
  '--autoplay-policy=no-user-gesture-required',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  'about:blank',
]);
let devPort;
for (let i = 0; i < 100 && !devPort; i++) {
  await sleep(100);
  try {
    devPort = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  } catch {}
}
if (!devPort) throw new Error('Chrome did not start');
const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${devPort}/json/version`)).json();
const ws = new WebSocket(webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let nextId = 0;
const pending = new Map();
const exceptions = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id !== undefined) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
    else p.resolve(msg.result);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    exceptions.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.sessionId) {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    if (!text.startsWith('[Velt]')) return;
    const list = consoleLogs.get(msg.sessionId) ?? [];
    list.push(`${ts()} ${text}`);
    consoleLogs.set(msg.sessionId, list);
  }
});
const consoleLogs = new Map(); // sessionId -> linhas [Velt]
/** Últimas linhas de log [Velt] de uma página que contêm `filter`. */
const logsOf = (page, filter = '', n = 12) =>
  (consoleLogs.get(page.sessionId) ?? []).filter((l) => l.includes(filter)).slice(-n);
const cdp = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

// Instrumentação da página: capturas de tela, peer connections e utilitários.
const INIT = `(() => {
  const md = navigator.mediaDevices;
  const gdm = md.getDisplayMedia.bind(md);
  window.__displays = [];
  window.__realGdm = async (o) => { const s = await gdm(o); window.__displays.push(s); return s; };
  md.getDisplayMedia = (o) => (window.__gdmOverride ? window.__gdmOverride(o) : window.__realGdm(o));
  const Orig = window.RTCPeerConnection;
  window.__pcs = [];
  window.RTCPeerConnection = class extends Orig {
    constructor(...args) { super(...args); window.__pcs.push(this); }
  };
  // Fonte substituta sintética (canvas + oscilador) para a troca de fonte: o
  // seletor automático do Chrome headless às vezes trava ao recapturar a mesma aba.
  window.__synthSource = () => {
    const c = document.createElement('canvas');
    c.width = 640; c.height = 360;
    // No DOM: canvas solto em janela de fundo quase não gera quadros no headless.
    c.style.cssText = 'position:fixed;left:0;top:0;width:64px;height:36px;opacity:0.01;pointer-events:none';
    document.body.appendChild(c);
    const g = c.getContext('2d');
    let n = 0;
    setInterval(() => { n++; g.fillStyle = 'hsl(' + (n * 7 % 360) + ',60%,40%)'; g.fillRect(0, 0, 640, 360); }, 33);
    const ac = new AudioContext();
    const osc = ac.createOscillator();
    const dest = ac.createMediaStreamDestination();
    osc.connect(dest); osc.start();
    const s = new MediaStream([...dest.stream.getAudioTracks(), ...c.captureStream(30).getVideoTracks()]);
    window.__displays.push(s);
    return s;
  };
  window.__t = {
    video(sel) {
      const v = document.querySelector(sel);
      if (!v) return null;
      const s = v.srcObject;
      return {
        w: v.videoWidth,
        frames: v.getVideoPlaybackQuality().totalVideoFrames,
        muted: v.muted,
        id: s ? s.id : null,
        audio: s ? s.getAudioTracks().map((t) => t.readyState) : [],
        audioIds: s ? s.getAudioTracks().map((t) => t.id) : [],
        video: s ? s.getVideoTracks().map((t) => t.readyState) : [],
      };
    },
    click(label) {
      const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === label);
      if (!b) return false;
      b.click();
      return true;
    },
    clickText(text) {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === text);
      if (!b) return false;
      b.click();
      return true;
    },
    live() { return window.__pcs.filter((p) => p.connectionState !== 'closed'); },
    async audioBytes(trackIds) {
      let total = 0;
      for (const pc of window.__t.live()) {
        (await pc.getStats()).forEach((s) => {
          if (s.type === 'inbound-rtp' && s.kind === 'audio' && trackIds.includes(s.trackIdentifier)) total += s.bytesReceived || 0;
        });
      }
      return total;
    },
  };
})();`;

const contexts = new Map();
async function contextFor(name) {
  if (!contexts.has(name)) {
    const { browserContextId } = await cdp('Target.createBrowserContext');
    const origin = new URL(APP).origin;
    await cdp('Browser.grantPermissions', { origin, browserContextId, permissions: ['videoCapture', 'audioCapture'] });
    contexts.set(name, browserContextId);
  }
  return contexts.get(name);
}

async function openPage(browserContextId, url, init) {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true });
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p) => cdp(m, p, sessionId);
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  if (init) await send('Page.addScriptToEvaluateOnNewDocument', { source: init });
  await send('Page.navigate', { url });
  return { targetId, sessionId, send, evaluate };
}

/** Abre a aba-alvo da captura no contexto do usuário e liga o tom. */
async function openTarget(name) {
  const ctx = await contextFor(name);
  const page = await openPage(ctx, new URL('/target', APP).href);
  await sleep(600);
  await page.evaluate('window.startTone()');
  return page;
}

async function waitUntil(page, expression, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await page.evaluate(expression)) return true;
    } catch {}
    await sleep(150);
  }
  return false;
}

const ROOM = 'tela-e2e';
async function openUser(name) {
  const ctx = await contextFor(name);
  const page = await openPage(ctx, APP, INIT);
  page.name = name;
  const formReady = `[...document.querySelectorAll('label')].some((l) => l.textContent.trim().startsWith('Sala'))`;
  if (!(await waitUntil(page, formReady, 20_000))) {
    // Página às vezes fica em branco no headless com várias janelas abertas:
    // registra o estado e tenta UMA vez com reload (contado no relatório).
    const diag = await page.evaluate(`JSON.stringify({ ready: document.readyState, scripts: document.scripts.length, root: document.getElementById('root')?.childElementCount ?? null })`);
    await shot(page, `login-missing-${name}`);
    await page.send('Page.reload', { ignoreCache: true });
    const retried = await waitUntil(page, formReady, 20_000);
    check(`(harness) ${name}: página em branco recarregada uma vez`, retried, diag);
    if (!retried) throw new Error(`${name}: tela de entrada não apareceu (${diag})`);
  }
  await page.evaluate(`(() => {
    const set = (labelText, value) => {
      const label = [...document.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith(labelText));
      const input = document.getElementById(label.htmlFor);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set('Sala', ${JSON.stringify(ROOM)});
    set('Apelido', ${JSON.stringify(name)});
    [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Entrar na sala')).click();
    return true;
  })()`);
  if (!(await waitUntil(page, `!!document.querySelector('[role=toolbar]')`, 15_000))) throw new Error(`${name} não entrou na sala`);
  return page;
}

const screenSel = (owner) => `[aria-label="Tela compartilhada por ${owner}"] video`;
const camSel = (owner) => `[aria-label="Vídeo de ${owner}"] video`;
const video = (page, sel) => page.evaluate(`window.__t.video(${JSON.stringify(sel)})`);

/** Vídeo do seletor com dimensão e quadros avançando. */
async function playing(page, sel, ms = 1500) {
  const a = await video(page, sel);
  if (!a) return { ok: false, why: 'sem elemento' };
  await sleep(ms);
  const b = await video(page, sel);
  if (!b) return { ok: false, why: 'sumiu' };
  return { ok: b.w > 0 && b.frames > a.frames, w: b.w, df: b.frames - a.frames, info: b };
}

async function waitPlaying(page, sel, ms = 20_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await playing(page, sel, 800);
    if (last.ok) return last;
    await sleep(200);
  }
  return last ?? { ok: false };
}

async function waitGone(page, sel, ms = 15_000) {
  return waitUntil(page, `!document.querySelector(${JSON.stringify(sel)})`, ms);
}

async function shot(page, name) {
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
}

const offersFrom = (name, since) => signal.log.filter((m) => m.at >= since && m.from === name);

// ============================================================================
// Cenários
// ============================================================================
try {
  const targetAna = await openTarget('Ana');
  const ana = await openUser('Ana');
  const bruno = await openUser('Bruno');
  const caio = await openUser('Caio');
  const everyone = [ana, bruno, caio];

  // 0. Câmeras antes de compartilhar.
  for (const viewer of everyone) {
    for (const owner of ['Ana', 'Bruno', 'Caio'].filter((n) => n !== viewer.name)) {
      const r = await waitPlaying(viewer, camSel(owner));
      if (!r.ok) check(`câmera de ${owner} em ${viewer.name} antes do compartilhamento`, false, JSON.stringify(r));
    }
  }
  check('3 participantes com câmeras recebidas antes de compartilhar', true);

  // 1. Início.
  let since = Date.now();
  check('Ana: botão "Compartilhar tela" visível no desktop', await ana.evaluate(`window.__t.click('Compartilhar tela')`));
  const localOk = await waitUntil(ana, `!!document.querySelector('[aria-label="Sua tela compartilhada"] video')`, 15_000);
  const anaLocal = await ana.evaluate(`(() => {
    const s = window.__displays.at(-1);
    const v = s?.getVideoTracks()[0];
    return s && { surface: v.getSettings().displaySurface, label: v.label, audio: s.getAudioTracks().map((t) => t.label), hint: v.contentHint };
  })()`);
  check('Ana: captura local de aba real iniciada', localOk && anaLocal?.surface === 'browser', JSON.stringify(anaLocal));
  check('Ana: áudio da aba capturado (Chromium + aba)', anaLocal?.audio?.length === 1, JSON.stringify(anaLocal?.audio));

  for (const viewer of [bruno, caio]) {
    const r = await waitPlaying(viewer, screenSel('Ana'));
    check(`REMOTO: ${viewer.name} recebe e exibe a tela da Ana (quadros avançando)`, r.ok, `w=${r.w} +${r.df} quadros`);
    const cam = await playing(viewer, camSel('Ana'));
    check(`${viewer.name}: câmera da Ana continua ao lado da tela`, cam.ok && cam.info.id !== r.info?.id, `cam=${cam.info?.id} tela=${r.info?.id}`);
    const tiles = await viewer.evaluate(`document.querySelectorAll('[data-user-id]').length`);
    check(`${viewer.name}: as 3 câmeras seguem visíveis no layout de palco`, tiles === 3, `tiles=${tiles}`);
    const badge = await viewer.evaluate(`!!document.querySelector('[aria-label="Vídeo de Ana"] [aria-label="Compartilhando a tela"]')`);
    check(`${viewer.name}: tile da Ana identifica quem compartilha`, badge);
    const ids = r.info?.audioIds ?? [];
    const b0 = await viewer.evaluate(`window.__t.audioBytes(${JSON.stringify(ids)})`);
    await sleep(1500);
    const b1 = await viewer.evaluate(`window.__t.audioBytes(${JSON.stringify(ids)})`);
    check(`REMOTO: ${viewer.name} recebe o áudio da aba no stream da tela`, ids.length === 1 && b1 > b0, `bytes ${b0}->${b1}`);
  }
  const withScreen = offersFrom('Ana', since).filter((m) => m.screen);
  check('Ana anuncia screen.streamId nas offers/answers (protocol.md)', withScreen.length >= 2, `${withScreen.length} mensagens`);
  await shot(bruno, '01-desktop-stage-bruno');

  // 2. Indicador de voz e mute: o tom da aba não acende "falando" e o mute não corta a tela.
  await ana.evaluate(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }))`);
  await sleep(1500);
  let lit = false;
  for (let i = 0; i < 12; i++) {
    lit ||= await bruno.evaluate(`!!document.querySelector('[aria-label="Vídeo de Ana"][data-speaking]')`);
    await sleep(250);
  }
  check('Ana mutada + tom contínuo na tela: Bruno NÃO vê "falando" (áudio da tela fora do VAD)', !lit);
  const screenAudioIds = (await video(bruno, screenSel('Ana')))?.audioIds ?? [];
  const m0 = await bruno.evaluate(`window.__t.audioBytes(${JSON.stringify(screenAudioIds)})`);
  await sleep(1500);
  const m1 = await bruno.evaluate(`window.__t.audioBytes(${JSON.stringify(screenAudioIds)})`);
  check('Mute do microfone não afeta o áudio da tela', m1 > m0, `bytes ${m0}->${m1}`);
  const micEnabled = await ana.evaluate(`window.__t.live()[0].getSenders().filter((s) => s.track?.kind === 'audio').map((s) => s.track.enabled)`);
  check('Mute continua desligando a track do microfone (e só ela)', micEnabled.filter((e) => e === false).length === 1 && micEnabled.includes(true), JSON.stringify(micEnabled));
  await ana.evaluate(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }))`);

  // 3. Volume individual: silenciar a Ana silencia câmera e tela dela no Bruno.
  await bruno.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '').startsWith('Volume de Ana:')); b.click(); return !!b; })()`);
  await sleep(400);
  await bruno.evaluate(`window.__t.clickText('Silenciar')`);
  await sleep(400);
  const mutedNow = { cam: (await video(bruno, camSel('Ana')))?.muted, screen: (await video(bruno, screenSel('Ana')))?.muted };
  check('Volume individual: silenciar a Ana silencia câmera e tela dela', mutedNow.cam === true && mutedNow.screen === true, JSON.stringify(mutedNow));
  await bruno.evaluate(`window.__t.clickText('Silenciado')`);
  await sleep(300);
  const unmuted = (await video(bruno, screenSel('Ana')))?.muted;
  check('Volume individual: restaurar devolve o áudio da tela', unmuted === false);
  await bruno.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

  // 4. Entrada tardia: quem chega vê a tela já em andamento.
  const duda = await openUser('Duda');
  everyone.push(duda);
  const late = await waitPlaying(duda, screenSel('Ana'));
  check(
    'REMOTO: Duda (entrou depois) recebe a tela da Ana',
    late.ok,
    late.ok ? `w=${late.w}` : `${JSON.stringify(late)}\n  Duda: ${logsOf(duda, 'WebRTC').join('\n  Duda: ')}\n  Ana: ${logsOf(ana, 'Duda').concat(logsOf(ana, 'screen')).join('\n  Ana: ')}`,
  );
  const dudaCams = await duda.evaluate(`document.querySelectorAll('[data-user-id]').length`);
  check('Duda vê as 4 câmeras + a tela', dudaCams === 4, `tiles=${dudaCams}`);

  // 5. Troca de fonte: replaceTrack, sem renegociar, mesmo stream remoto.
  // A fonte nova é SINTÉTICA (canvas + áudio): ver __synthSource no INIT.
  const before = await video(bruno, screenSel('Ana'));
  const displaysBefore = await ana.evaluate(`window.__displays.length`);
  await ana.evaluate(`window.__gdmOverride = async () => { window.__gdmOverride = null; return window.__synthSource(); }; true`);
  since = Date.now();
  check('Ana: botão "Trocar fonte" presente', await ana.evaluate(`window.__t.click('Trocar fonte compartilhada')`));
  const swapped = await waitUntil(ana, `window.__displays.length === ${displaysBefore + 1} && window.__displays.at(-2).getTracks().every((t) => t.readyState === 'ended')`, 10_000);
  check(
    'Troca de fonte: nova captura e a anterior encerrada',
    swapped,
    swapped ? '' : `${JSON.stringify(await ana.evaluate(`window.__displays.map((s) => s.getTracks().map((t) => t.kind + ':' + t.readyState).join(','))`))} ${logsOf(ana, 'Screen').join(' | ')}`,
  );
  await sleep(2500);
  const after = await playing(bruno, screenSel('Ana'));
  check('REMOTO: Bruno continua vendo a tela após a troca (mesmo stream)', after.ok && after.info.id === before?.id, `antes=${before?.id} depois=${after.info?.id}`);
  check('Troca de fonte sem renegociação (nenhuma offer da Ana)', offersFrom('Ana', since).filter((m) => m.type === 'offer').length === 0, `${offersFrom('Ana', since).length} msgs`);

  // 6. Cancelamento no seletor (SIMULADO: rejeição NotAllowedError, a mesma do Chrome ao cancelar).
  await ana.evaluate(`window.__gdmOverride = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')); true`);
  await ana.evaluate(`window.__t.click('Trocar fonte compartilhada')`);
  await sleep(1500);
  const afterCancel = await ana.evaluate(`({ alert: !!document.querySelector('[role=alert]'), sharing: !!document.querySelector('[aria-label="Sua tela compartilhada"]'), live: window.__displays.at(-1).getVideoTracks()[0].readyState })`);
  check('Cancelar a troca mantém a tela no ar e não mostra erro (simulado)', !afterCancel.alert && afterCancel.sharing && afterCancel.live === 'live', JSON.stringify(afterCancel));
  await ana.evaluate(`window.__gdmOverride = null; true`);
  await bruno.evaluate(`window.__gdmOverride = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')); true`);
  await bruno.evaluate(`window.__t.click('Compartilhar tela')`);
  await sleep(1000);
  const brunoCancel = await bruno.evaluate(`({ alert: !!document.querySelector('[role=alert]'), pressed: [...document.querySelectorAll('button')].some((b) => b.getAttribute('aria-label') === 'Parar compartilhamento') })`);
  check('Cancelar o início: nada compartilhado, sem erro (simulado)', !brunoCancel.alert && !brunoCancel.pressed, JSON.stringify(brunoCancel));
  await bruno.evaluate(`window.__gdmOverride = null; true`);

  // 7. Reconexão da sinalização: sessões novas, peers novos, a tela volta para todos.
  signal.refuse = true;
  for (const s of [...signal.sockets]) s.destroy();
  await sleep(2500);
  signal.refuse = false;
  for (const viewer of [bruno, caio, duda]) {
    const r = await waitPlaying(viewer, screenSel('Ana'), 40_000);
    check(`REMOTO após reconexão: ${viewer.name} volta a ver a tela da Ana`, r.ok, `w=${r.w}`);
  }
  const camsAfterReconnect = await caio.evaluate(`document.querySelectorAll('[data-user-id]').length`);
  check('Após reconexão: câmeras de todos de volta', camsAfterReconnect === 4, `tiles=${camsAfterReconnect}`);

  // 8. Dois compartilhando ao mesmo tempo; destaque escolhido pelo usuário.
  // Fonte do Bruno SINTÉTICA: duas abas com o mesmo título em contextos
  // diferentes deixam o seletor automático do headless instável. A captura
  // real já foi coberta acima (Ana).
  const synthOnce = `window.__gdmOverride = async () => { window.__gdmOverride = null; return window.__synthSource(); }; true`;
  await bruno.evaluate(synthOnce);
  await bruno.evaluate(`window.__t.click('Compartilhar tela')`);
  const both = await waitPlaying(caio, screenSel('Bruno'));
  const anaStill = await playing(caio, screenSel('Ana'));
  const brunoState = await bruno.evaluate(`({
    displays: window.__displays.map((s) => s.getTracks().map((t) => t.kind + ':' + t.readyState).join(',')),
    sharing: !!document.querySelector('[aria-label="Sua tela compartilhada"]'),
    alert: document.querySelector('[role=alert]')?.textContent ?? null,
  })`);
  const bothOk = both.ok && anaStill.ok;
  check(
    'REMOTO: Caio vê as duas telas (Ana e Bruno) ao mesmo tempo',
    bothOk,
    bothOk
      ? ''
      : `bruno=${JSON.stringify(both)} ana=${JSON.stringify(anaStill)} estado do Bruno=${JSON.stringify(brunoState)}\n  sinal Bruno: ${JSON.stringify(signal.log.filter((m) => m.from === 'Bruno' || m.to === 'Bruno').slice(-8).map((m) => [m.type, m.from, m.to, m.screen]))}\n  Bruno: ${logsOf(bruno, 'WebRTC', 20).join('\n  Bruno: ')}\n  Caio: ${logsOf(caio, 'WebRTC', 20).join('\n  Caio: ')}`,
  );
  const featuredBefore = await caio.evaluate(`document.querySelector('section[aria-label="Compartilhamento em destaque"] [data-screen-owner]')?.getAttribute('aria-label')`);
  await caio.evaluate(`(() => { const b = [...document.querySelectorAll('aside button')].find((x) => (x.getAttribute('aria-label') || '').startsWith('Destacar')); b.click(); return true; })()`);
  await sleep(800);
  const featuredAfter = await caio.evaluate(`document.querySelector('section[aria-label="Compartilhamento em destaque"] [data-screen-owner]')?.getAttribute('aria-label')`);
  check('Caio troca a tela em destaque', featuredBefore && featuredAfter && featuredBefore !== featuredAfter, `${featuredBefore} -> ${featuredAfter}`);
  await shot(caio, '02-desktop-two-screens-caio');

  // 9. Celular: layout em coluna, faixa com rolagem horizontal, nada vazando.
  await caio.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(1200);
  const mobile = await caio.evaluate(`(() => {
    const stage = document.querySelector('section[aria-label="Compartilhamento em destaque"] [data-screen-owner]').getBoundingClientRect();
    const strip = document.querySelector('aside[aria-label="Participantes"]');
    const r = strip.getBoundingClientRect();
    return {
      pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
      stageW: Math.round(stage.width), stageTop: Math.round(stage.top), stageBottom: Math.round(stage.bottom),
      stripTop: Math.round(r.top), stripBottom: Math.round(r.bottom), stripScroll: strip.scrollWidth > strip.clientWidth,
      vh: window.innerHeight,
    };
  })()`);
  check(
    'Celular: tela em destaque no topo, faixa de participantes abaixo e sem vazar a página',
    !mobile.pageOverflow && mobile.stageW >= 300 && mobile.stripTop >= mobile.stageBottom - 1 && mobile.stripBottom <= mobile.vh,
    JSON.stringify(mobile),
  );
  await shot(caio, '03-mobile-stage-caio');
  await caio.send('Emulation.clearDeviceMetricsOverride');

  // 10. Encerrar pelo usuário (Bruno) e sair da sala compartilhando (Duda não compartilha; Bruno sai depois).
  // Com 4 usuários num só Chrome headless a renegociação pode levar >10 s
  // (CPU saturada): espera até 30 s e registra o tempo.
  const stopAt = Date.now();
  await bruno.evaluate(`window.__t.click('Parar compartilhamento')`);
  const brunoGone = await waitGone(caio, screenSel('Bruno'), 30_000);
  console.log(`      tela do Bruno sumiu no Caio em ${((Date.now() - stopAt) / 1000).toFixed(1)} s`);
  const brunoEnded = await bruno.evaluate(`window.__displays.at(-1).getTracks().every((t) => t.readyState === 'ended')`);
  check(
    'Parar: tela do Bruno some para os outros e a captura é encerrada',
    brunoGone && brunoEnded,
    brunoGone && brunoEnded
      ? ''
      : `gone=${brunoGone} ended=${brunoEnded}\n  sinal: ${JSON.stringify(signal.log.filter((m) => m.from === 'Bruno' || m.to === 'Bruno').slice(-6).map((m) => [m.type, m.from, m.to, m.screen]))}\n  Bruno: ${logsOf(bruno, 'WebRTC', 10).join('\n  Bruno: ')}\n  Caio: ${logsOf(caio, 'WebRTC', 14).join('\n  Caio: ')}`,
  );

  await bruno.evaluate(synthOnce);
  await bruno.evaluate(`window.__t.click('Compartilhar tela')`);
  await waitPlaying(caio, screenSel('Bruno'));
  await bruno.evaluate(`window.__t.click('Sair da sala')`);
  await sleep(1500);
  const leftEnded = await bruno.evaluate(`window.__displays.at(-1).getTracks().every((t) => t.readyState === 'ended')`);
  const leftGone = await waitGone(caio, screenSel('Bruno'));
  const brunoCamGone = await waitGone(caio, camSel('Bruno'));
  check('Sair da sala compartilhando: captura encerrada e tela/câmera somem para os outros', leftEnded && leftGone && brunoCamGone);

  // 11. Sair da sala com o seletor aberto: SIMULADO (a "captura" é a fonte
  // sintética entregue 1,5 s depois do clique, como um seletor que demora).
  // Só existe uma aba-alvo (a da Ana) para não confundir o seletor automático.
  const bruno2 = await openUser('Bruno');
  await bruno2.evaluate(`window.__gdmOverride = () => new Promise((r) => setTimeout(() => r(window.__synthSource()), 1500)); true`);
  await bruno2.evaluate(`window.__t.click('Compartilhar tela')`);
  await sleep(200);
  await bruno2.evaluate(`window.__t.click('Sair da sala')`);
  await sleep(3500);
  const lateCapture = await bruno2.evaluate(`({ n: window.__displays.length, ended: window.__displays.every((s) => s.getTracks().every((t) => t.readyState === 'ended')) })`);
  check(
    'Sair com o seletor aberto: a captura que chega depois é encerrada na hora',
    lateCapture.n === 1 && lateCapture.ended,
    `${JSON.stringify(lateCapture)} ${logsOf(bruno2, 'Screen').join(' | ')}`,
  );
  const leakedOnCaio = await caio.evaluate(`!!document.querySelector('[aria-label="Tela compartilhada por Bruno"]')`);
  check('... e ninguém recebe essa captura', !leakedOnCaio);

  // 12. Ciclos de compartilhamento não fazem o SDP crescer (m-lines recicladas).
  const sdpSize = async () =>
    ana.evaluate(`(() => { const pc = window.__t.live().find((p) => p.remoteDescription); return { mlines: pc.localDescription.sdp.split('\\r\\nm=').length - 1, live: pc.getTransceivers().filter((t) => t.currentDirection !== 'stopped').length }; })()`);
  const s0 = await sdpSize();
  for (let i = 0; i < 3; i++) {
    await ana.evaluate(`window.__t.click('Parar compartilhamento')`);
    await waitGone(caio, screenSel('Ana'));
    await ana.evaluate(`window.__t.click('Compartilhar tela')`);
    await waitPlaying(caio, screenSel('Ana'));
  }
  await sleep(1500);
  const s1 = await sdpSize();
  const maxBytes = Math.max(...signal.log.filter((m) => m.from === 'Ana').map((m) => m.bytes));
  check('3 ciclos parar/compartilhar: m-lines não crescem', s1.mlines <= s0.mlines, `${JSON.stringify(s0)} -> ${JSON.stringify(s1)}, maior msg ${maxBytes} B`);

  // 13. Fim pela plataforma: fechar a aba capturada encerra a track (real).
  await cdp('Target.closeTarget', { targetId: targetAna.targetId });
  const notice = await waitUntil(ana, `document.body.innerText.includes('encerrado pelo navegador ou pelo sistema')`, 10_000);
  const anaEnded = await ana.evaluate(`window.__displays.at(-1).getTracks().every((t) => t.readyState === 'ended')`);
  const goneForAll = (await Promise.all([caio, duda].map((v) => waitGone(v, screenSel('Ana'))))).every(Boolean);
  check('Aba capturada fechada (fim pelo navegador): aviso na Ana, captura encerrada, tela some para todos', notice && anaEnded && goneForAll);
  const backToGrid = await caio.evaluate(`!document.querySelector('section[aria-label="Compartilhamento em destaque"]')`);
  check('Sem telas: a grade volta ao layout normal', backToGrid);
  await shot(ana, '04-ended-notice-ana');

  // Câmeras seguem funcionando no fim de tudo.
  const finalCams = await playing(caio, camSel('Ana'));
  check('Compatibilidade: câmera da Ana segue chegando no Caio no fim', finalCams.ok);
} catch (error) {
  check('execução sem exceção no teste', false, String(error?.stack ?? error));
} finally {
  check('sem exceções não tratadas nas páginas', exceptions.length === 0, exceptions.slice(0, 3).join(' | '));
  const failed = results.filter((r) => !r.ok);
  const report = { at: new Date().toISOString(), passed: results.length - failed.length, failed: failed.length, results, out: OUT };
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`\n${report.passed}/${results.length} verificações passaram. Relatório e capturas em ${OUT}`);
  chrome.kill();
  site.close();
  signalHttp.close();
  for (const s of signal.sockets) s.destroy();
  process.exit(failed.length ? 1 : 0);
}
