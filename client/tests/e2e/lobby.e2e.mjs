// client/tests/e2e/lobby.e2e.mjs
//
// Lobby pré-chamada e entrada sem webcam, com WebRTC REAL: várias abas do
// Chrome headless (um contexto isolado por usuário) numa sala de verdade, com
// os dispositivos falsos do Chrome. Não roda no `npm run test:unit`.
//
// O servidor de sinalização daqui é um substituto de TESTE do servidor Go (que
// não roda nesta máquina): segue o .kiro/specs/protocol.md (sync de
// user-joined, roteamento por target, user-left, senha com 4004) e expõe
// /ice-servers vazio (só candidatos host).
//
// Uso (na pasta client/):
//   VITE_SIGNALING_URL=ws://127.0.0.1:47131 npx vite build --outDir <build>
//   node tests/e2e/lobby.e2e.mjs <build> [pasta de saída]
// CHROME_PATH aponta outro Chrome/Edge. Duração: ~2 minutos.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

if (!process.argv[2]) {
  console.error('uso: node tests/e2e/lobby.e2e.mjs <pasta do build> [pasta de saída]');
  process.exit(2);
}
const SITE = path.resolve(process.argv[2]);
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : fs.mkdtempSync(path.join(os.tmpdir(), 'velt-lobby-e2e-'));
fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SIGNAL_PORT = 47131; // precisa bater com o VITE_SIGNALING_URL do build
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const ts = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

// ============================================================================
// Servidor de sinalização de TESTE (protocol.md) + estáticos + /ice-servers
// ============================================================================
const signal = { refuse: false, joins: [], rooms: new Map(), sockets: new Set() };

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

  const reject = (code, reason) => {
    signal.joins.push({ room: roomName, userId: id, nickname, accepted: false, code });
    wsClose(socket, code, reason);
  };
  if (!roomName || !id || !nickname) return reject(4003, 'invalid connection parameters');
  let room = signal.rooms.get(roomName);
  if (room && room.password !== password) return reject(4004, 'wrong password');
  if (!room) {
    room = { password, clients: new Map() };
    signal.rooms.set(roomName, room);
  }
  if (room.clients.has(id)) return reject(4002, 'duplicate user');
  if (room.clients.size >= 6) return reject(4001, 'room full');

  for (const [peerId, peer] of room.clients) {
    wsSend(socket, JSON.stringify({ type: 'user-joined', room: roomName, sender: peerId, payload: { userId: peerId, nickname: peer.nickname } }));
  }
  const joined = JSON.stringify({ type: 'user-joined', room: roomName, sender: id, payload: { userId: id, nickname } });
  for (const peer of room.clients.values()) wsSend(peer.socket, joined);
  room.clients.set(id, client);
  signal.joins.push({ room: roomName, userId: id, nickname, accepted: true });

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

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const site = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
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
const profile = fs.mkdtempSync(path.join(OUT, 'chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
  '--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream=device-count=2',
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
for (let i = 0; i < 300 && !devPort; i++) {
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
  }
});
const cdp = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

// Antes do app: storage inicial, registro dos getUserMedia (o que foi pedido)
// e das RTCPeerConnections. `__denyVideo` simula permissão de câmera negada.
const INIT = (storage) => `(() => {
  ${Object.entries(storage)
    .map(([k, v]) => `try { if (!sessionStorage.getItem('__seeded')) localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)}); } catch {}`)
    .join('\n')}
  try { sessionStorage.setItem('__seeded', '1'); } catch {}
  const md = navigator.mediaDevices;
  const gum = md.getUserMedia.bind(md);
  window.__gum = [];
  md.getUserMedia = async (c) => {
    window.__gum.push({ audio: !!c.audio, video: !!c.video });
    if (c.video && localStorage.getItem('__denyVideo') === '1') throw new DOMException('Permission denied', 'NotAllowedError');
    const s = await gum(c);
    // Ambiente de teste: o fake_device_1 do Chrome não é codificável pelo
    // WebRTC (0 quadros codificados). Quando o app pede "qualquer câmera" e o
    // Chrome entrega essa, o padrão vira o fake_device_0. Escolhas explícitas
    // (deviceId exact) não são tocadas.
    const v = s.getVideoTracks()[0];
    const exact = typeof c.video === 'object' && c.video.deviceId && c.video.deviceId.exact;
    if (v && !exact && v.label === 'fake_device_1') {
      const cam0 = (await md.enumerateDevices()).find((d) => d.kind === 'videoinput' && d.label === 'fake_device_0');
      if (cam0) {
        v.stop();
        return gum({ ...c, video: { ...(typeof c.video === 'object' ? c.video : {}), deviceId: { exact: cam0.deviceId } } });
      }
    }
    return s;
  };
  const Orig = window.RTCPeerConnection;
  window.__pcs = [];
  window.RTCPeerConnection = class extends Orig {
    constructor(...args) { super(...args); window.__pcs.push(this); }
  };
})();`;

const pages = [];
async function openPage(name, storage = {}) {
  const { browserContextId } = await cdp('Target.createBrowserContext');
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true });
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p) => cdp(m, p, sessionId);
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: INIT(storage) });
  await send('Page.navigate', { url: APP });
  const page = { name, targetId, send, evaluate };
  pages.push(page);
  if (!(await waitUntil(page, `!!document.querySelector('form[aria-label="Entrar numa sala"]')`, 10_000))) {
    throw new Error(`${name}: lobby did not render`);
  }
  return page;
}

async function closePage(page) {
  await cdp('Target.closeTarget', { targetId: page.targetId }).catch(() => {});
  pages.splice(pages.indexOf(page), 1);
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

const status = (page, kind) =>
  page.evaluate(`document.querySelector('[data-device-status=${kind}]')?.textContent?.trim() ?? null`);
const text = (page) => page.evaluate(`document.body.innerText`);
const gumCalls = (page) => page.evaluate(`window.__gum`);
const click = (page, label) =>
  page.evaluate(`(() => { const b = [...document.querySelectorAll('[aria-label]')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)}); if (!b || b.disabled) return false; b.click(); return true; })()`);
const clickText = (page, label) =>
  page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(${JSON.stringify(label)})); if (!b || b.disabled) return false; b.click(); return true; })()`);

async function fillAndJoin(page, { room, password = '' }) {
  await page.evaluate(`(() => {
    const set = (labelText, value) => {
      const label = [...document.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith(labelText));
      const input = document.getElementById(label.htmlFor);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set('Sala', ${JSON.stringify(room)});
    set('Apelido', ${JSON.stringify(page.name)});
    set('Senha da sala', ${JSON.stringify(password)});
    return true;
  })()`);
  // O botão fica bloqueado enquanto um dispositivo abre.
  await waitUntil(page, `[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Entrar na sala') && !b.disabled)`, 10_000);
  await clickText(page, 'Entrar na sala');
  return waitUntil(page, `!!document.querySelector('[role=toolbar]')`, 10_000);
}

/** Tracks do stream local (tile "(você)"). */
const localTracks = (page) =>
  page.evaluate(`(() => {
    const v = document.querySelector('[aria-label="Vídeo de ${page.name} (você)"] video');
    const s = v?.srcObject;
    if (!s) return null;
    return {
      audio: s.getAudioTracks().map((t) => ({ state: t.readyState, enabled: t.enabled, deviceId: t.getSettings().deviceId })),
      video: s.getVideoTracks().map((t) => ({ state: t.readyState, enabled: t.enabled, deviceId: t.getSettings().deviceId })),
    };
  })()`);

/**
 * O que `page` recebe de `nick`: tracks do stream do tile e contadores RTP
 * (inbound-rtp das tracks desse stream, na pc viva que as recebe).
 */
const recv = (page, nick) =>
  page.evaluate(`(async () => {
    const tile = document.querySelector('[aria-label="Vídeo de ${nick}"]');
    const v = tile?.querySelector('video');
    const s = v?.srcObject;
    if (!s) return null;
    const ids = new Set(s.getTracks().map((t) => t.id));
    const out = {
      streamId: s.id,
      audioTracks: s.getAudioTracks().length,
      videoTracks: s.getVideoTracks().length,
      videoWidth: v.videoWidth,
      avatar: tile.innerText.includes('Câmera desligada'),
      paused: v.paused,
      readyState: v.readyState,
      videoTrack: s.getVideoTracks().map((t) => ({ state: t.readyState, muted: t.muted })),
      audioBytes: 0, energy: 0, frames: 0, videoBytes: 0, framesReceived: 0,
    };
    for (const pc of window.__pcs) {
      if (pc.connectionState === 'closed') continue;
      (await pc.getStats()).forEach((st) => {
        if (st.type !== 'inbound-rtp' || !ids.has(st.trackIdentifier)) return;
        if (st.kind === 'audio') { out.audioBytes += st.bytesReceived ?? 0; out.energy += st.totalAudioEnergy ?? 0; }
        if (st.kind === 'video') {
          out.frames += st.framesDecoded ?? 0;
          out.videoBytes += st.bytesReceived ?? 0;
          out.framesReceived += st.framesReceived ?? 0;
        }
      });
    }
    return out;
  })()`);

/** Áudio/vídeo de `nick` chegando em `page` (amostras de 1,2 s, até `ms`). */
async function flowing(page, nick, want, ms = 15_000) {
  const end = Date.now() + ms;
  let last = null;
  while (Date.now() < end) {
    const a = await recv(page, nick).catch(() => null);
    await sleep(1200);
    const b = await recv(page, nick).catch(() => null);
    if (a && b) {
      last = { ...b, audio: b.audioBytes > a.audioBytes, video: b.frames > a.frames };
      if ((!want.audio || last.audio) && (!want.video || last.video)) return last;
    }
  }
  return last ?? { audio: false, video: false };
}

const diag = async (page) =>
  page.evaluate(`(async () => {
    const out = [];
    for (const pc of window.__pcs) {
      const tx = pc.getTransceivers().map((t) => ({ mid: t.mid, kind: t.receiver.track.kind, dir: t.direction, cur: t.currentDirection, sender: t.sender.track ? { state: t.sender.track.readyState, enabled: t.sender.track.enabled, muted: t.sender.track.muted } : null }));
      const rtp = [];
      (await pc.getStats()).forEach((s) => { if (s.type === 'outbound-rtp' || s.type === 'inbound-rtp') rtp.push({ type: s.type, kind: s.kind, frames: s.framesEncoded ?? s.framesDecoded, bytes: s.bytesSent ?? s.bytesReceived }); });
      out.push({ cs: pc.connectionState, sig: pc.signalingState, tx, rtp });
    }
    return out;
  })()`)

async function shot(page, name) {
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
}

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass: !!pass, detail });
  console.log(`${ts().padStart(6)} ${pass ? 'PASS' : 'FAIL'}  ${name}${detail === undefined ? '' : '  ' + JSON.stringify(detail)}`);
};
const prefs = (p) => ({ 'velt.lobby.v1': JSON.stringify({ micOn: true, camOn: false, audioInputId: null, videoInputId: null, audioOutputId: null, nickname: '', room: 'sala-teste', ...p }) });

// ============================================================================
// Roteiro
// ============================================================================
try {
  // --- 1. Lobby padrão: microfone ligado, câmera desligada, sem pedir câmera ---
  const ana = await openPage('Ana');
  check('lobby: microfone liga sozinho (padrão)', await waitUntil(ana, `document.querySelector('[data-device-status=audioinput]')?.textContent.includes('Ligado')`, 8000), await status(ana, 'audioinput'));
  check('lobby: câmera começa desligada', (await status(ana, 'videoinput')) === 'Desligada', await status(ana, 'videoinput'));
  let calls = await gumCalls(ana);
  check('lobby: nenhum pedido de permissão de câmera', calls.length >= 1 && calls.every((c) => !c.video), calls);
  check('lobby: preview mostra "Câmera desligada"', (await text(ana)).includes('Câmera desligada'));
  check('lobby: resumo do estado de entrada', (await text(ana)).includes('microfone ligado e a câmera desligada'));
  const list = await ana.evaluate(`navigator.mediaDevices.enumerateDevices().then((l) => l.map((d) => ({ kind: d.kind, id: d.deviceId, label: d.label })))`);
  const cams = list.filter((d) => d.kind === 'videoinput');
  const mics = list.filter((d) => d.kind === 'audioinput' && d.id !== 'default' && d.id !== 'communications');
  console.log(`        dispositivos falsos: ${cams.length} câmera(s), ${mics.length} microfone(s)`);
  await shot(ana, 'lobby-desktop');

  // Celular: mesmo lobby em 390x844, sem rolagem horizontal.
  await ana.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(400);
  const overflow = await ana.evaluate(`({ sw: document.documentElement.scrollWidth, w: window.innerWidth })`);
  check('celular: lobby cabe na largura (sem rolagem horizontal)', overflow.sw <= overflow.w, overflow);
  const toggleSize = await ana.evaluate(`(() => { const r = document.querySelector('[aria-label=Câmera]').getBoundingClientRect(); return { w: r.width, h: r.height }; })()`);
  check('celular: botões de ligar/desligar com área de toque >= 44px', toggleSize.w >= 44 && toggleSize.h >= 44, toggleSize);
  await shot(ana, 'lobby-mobile');
  await ana.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });

  // Liga e desliga a câmera no lobby: abre só a câmera; desligar libera (track parada).
  await click(ana, 'Câmera');
  check('lobby: ligar câmera mostra o preview', await waitUntil(ana, `!!document.querySelector('video[aria-label="Pré-visualização da câmera"]')?.srcObject?.getVideoTracks()[0]`, 8000));
  await shot(ana, 'lobby-camera-on');
  calls = await gumCalls(ana);
  check('lobby: ligar câmera pede só vídeo', calls.at(-1)?.video === true && calls.at(-1)?.audio === false, calls.at(-1));
  await click(ana, 'Câmera');
  await sleep(300);
  check('lobby: desligar câmera remove o preview', (await status(ana, 'videoinput')) === 'Desligada' && !(await ana.evaluate(`!!document.querySelector('video[aria-label="Pré-visualização da câmera"]')`)));
  const saved = JSON.parse(await ana.evaluate(`localStorage.getItem('velt.lobby.v1')`));
  check('lobby: escolha salva (camOn false)', saved.camOn === false && saved.micOn === true, saved);

  check('Ana entra só com áudio', await fillAndJoin(ana, { room: 'squad' }));
  let lt = await localTracks(ana);
  check('Ana: stream local só com microfone', lt?.audio.length === 1 && lt.video.length === 0, lt);

  // --- 2. Bia: câmera ligada e microfone desligado (preferência salva) ---
  const bia = await openPage('Bia', prefs({ micOn: false, camOn: true }));
  check('Bia lobby: câmera liga pela preferência', await waitUntil(bia, `document.querySelector('[data-device-status=videoinput]')?.textContent.includes('Ligada')`, 8000));
  check('Bia lobby: microfone desligado e não pedido', (await status(bia, 'audioinput')) === 'Desligado' && (await gumCalls(bia)).every((c) => !c.audio), await gumCalls(bia));
  check('Bia entra com câmera e microfone desligado', await fillAndJoin(bia, { room: 'squad' }));
  lt = await localTracks(bia);
  check('Bia: stream local só com câmera', lt?.audio.length === 0 && lt.video.length === 1, lt);
  check('Bia: botão do microfone mostra "Ativar microfone" (não "indisponível")', await waitUntil(bia, `!!document.querySelector('[aria-label="Ativar microfone (M)"]')`, 3000));

  let f = await flowing(ana, 'Bia', { video: true });
  check('Ana recebe o vídeo da Bia', f.video && !f.avatar, f);
  check('Ana não recebe áudio da Bia (microfone desligado)', f.audioTracks === 0, f);
  f = await flowing(bia, 'Ana', { audio: true });
  check('Bia recebe o áudio da Ana', f.audio, f);
  check('Bia vê o avatar da Ana (sem webcam), não um quadro preto', f.avatar && f.videoTracks === 0, f);
  const anaStreamAtBia = f.streamId;
  await shot(bia, 'room-ana-sem-webcam');

  // --- 3. Ana liga a câmera depois de entrar (renegociação) ---
  check('Ana liga a câmera na sala', await click(ana, 'Ligar câmera (C)'));
  f = await flowing(bia, 'Ana', { audio: true, video: true });
  check('Bia passa a receber o vídeo da Ana', f.video && f.videoWidth > 0 && !f.avatar, f);
  check('áudio da Ana continua chegando no MESMO stream', f.audio && f.audioTracks === 1 && f.streamId === anaStreamAtBia, f);
  check('Ana: câmera local ligada', (await localTracks(ana))?.video[0]?.enabled === true);
  await shot(bia, 'room-ana-ligou-camera');

  // --- 4. Bia liga o microfone depois de entrar ---
  check('Bia liga o microfone na sala', await click(bia, 'Ativar microfone (M)'));
  f = await flowing(ana, 'Bia', { audio: true, video: true });
  check('Ana passa a ouvir a Bia (vídeo segue)', f.audio && f.video && f.audioTracks === 1, f);
  calls = await gumCalls(bia);
  check('Bia: ligar o microfone pediu só áudio', calls.at(-1)?.audio === true && calls.at(-1)?.video === false, calls.at(-1));

  // --- 5. Carla: entra com os dois desligados (só ouvindo) ---
  const carla = await openPage('Carla', prefs({ micOn: false, camOn: false }));
  await sleep(800);
  check('Carla lobby: nenhum dispositivo pedido', (await gumCalls(carla)).length === 0, await gumCalls(carla));
  check('Carla entra sem câmera e sem microfone', await fillAndJoin(carla, { room: 'squad' }));
  check('Carla: nenhuma permissão pedida ao entrar', (await gumCalls(carla)).length === 0);
  f = await flowing(carla, 'Ana', { audio: true, video: true });
  check('Carla recebe áudio e vídeo da Ana', f.audio && f.video, f);
  f = await flowing(carla, 'Bia', { audio: true, video: true });
  check('Carla recebe áudio e vídeo da Bia', f.audio && f.video, f);
  // Carla não envia nada: o tile dela não tem stream, mas não pode ficar em "Conectando...".
  const carlaTile = (page) =>
    page.evaluate(`(() => { const t = document.querySelector('[aria-label="Vídeo de Carla"]'); return t ? { text: t.innerText, video: !!t.querySelector('video')?.srcObject } : null; })()`);
  check('Ana vê a Carla conectada como avatar (sem tracks)', await waitUntil(ana, `(() => { const t = document.querySelector('[aria-label="Vídeo de Carla"]'); return !!t && t.innerText.includes('Câmera desligada') && !t.innerText.includes('Conectando'); })()`, 8000), await carlaTile(ana));
  await shot(ana, 'room-carla-so-ouvindo');

  // --- 6. Permissão de câmera negada ---
  const dani = await openPage('Dani', { ...prefs({ camOn: true }), __denyVideo: '1' });
  check('Dani lobby: câmera "Sem permissão"', await waitUntil(dani, `document.querySelector('[data-device-status=videoinput]')?.textContent.includes('Sem permissão')`, 8000), await status(dani, 'videoinput'));
  check('Dani lobby: aviso explica a permissão negada', (await text(dani)).includes('Permissão de câmera negada'));
  check('Dani lobby: microfone segue funcionando', await waitUntil(dani, `document.querySelector('[data-device-status=audioinput]')?.textContent.includes('Ligado')`, 5000));
  await shot(dani, 'lobby-camera-negada');
  check('Dani entra mesmo sem permissão de câmera', await fillAndJoin(dani, { room: 'squad' }));
  check('Dani: aviso do lobby não reaparece ao entrar', !(await text(dani)).includes('Permissão de câmera negada'));
  await click(dani, 'Ligar câmera (C)');
  check('Dani na sala: tentar ligar a câmera mostra o aviso', await waitUntil(dani, `[...document.querySelectorAll('[role=alert]')].some((e) => e.textContent.includes('Permissão de câmera negada'))`, 5000));
  check('Dani na sala: câmera continua desligada', await dani.evaluate(`!!document.querySelector('[aria-label="Ligar câmera (C)"]')`));
  await shot(dani, 'room-camera-negada');
  f = await flowing(ana, 'Dani', { audio: true });
  check('Ana ouve a Dani', f.audio, f);
  await click(dani, 'Sair da sala');
  check('Dani sai e volta ao lobby', await waitUntil(dani, `!!document.querySelector('form[aria-label="Entrar numa sala"]')`, 5000));
  await closePage(dani);

  // --- 7. Dispositivo desconectado ---
  // Simula o que o navegador faz ao remover o dispositivo: a track termina e dispara 'ended'.
  const unplug = (page, kind) =>
    page.evaluate(`(() => {
      const s = document.querySelector('[aria-label="Vídeo de ${page.name} (você)"] video')?.srcObject;
      const t = s?.${kind === 'video' ? 'getVideoTracks' : 'getAudioTracks'}()[0];
      if (!t) return false;
      t.stop();
      t.dispatchEvent(new Event('ended'));
      return true;
    })()`);
  check('Ana: câmera desconectada (simulado)', await unplug(ana, 'video'));
  check('Ana: aviso "Câmera desconectada"', await waitUntil(ana, `document.body.innerText.includes('Câmera desconectada')`, 4000));
  check('Ana: botão volta a "Ligar câmera"', await waitUntil(ana, `!!document.querySelector('[aria-label="Ligar câmera (C)"]')`, 3000));
  await shot(ana, 'room-camera-desconectada');
  await click(ana, 'Ligar câmera (C)');
  f = await flowing(bia, 'Ana', { audio: true, video: true });
  check('Ana religa a câmera e a Bia volta a ver (mesmo stream)', f.video && f.audio && f.streamId === anaStreamAtBia, f);

  check('Bia: microfone desconectado (simulado)', await unplug(bia, 'audio'));
  check('Bia: aviso "Microfone desconectado" e botão "indisponível"', await waitUntil(bia, `document.body.innerText.includes('Microfone desconectado') && !!document.querySelector('[aria-label="Microfone indisponível"]')`, 4000));
  await click(bia, 'Microfone indisponível');
  check('Bia: clicar reabre o microfone', await waitUntil(bia, `!!document.querySelector('[aria-label="Mutar microfone (M)"]')`, 5000));
  f = await flowing(ana, 'Bia', { audio: true });
  check('Ana volta a ouvir a Bia', f.audio, f);

  // Desconectado no lobby.
  const eva = await openPage('Eva', prefs({ camOn: true }));
  await waitUntil(eva, `document.querySelector('[data-device-status=videoinput]')?.textContent.includes('Ligada')`, 8000);
  await eva.evaluate(`(() => { const t = document.querySelector('video[aria-label="Pré-visualização da câmera"]').srcObject.getVideoTracks()[0]; t.stop(); t.dispatchEvent(new Event('ended')); })()`);
  check('lobby: câmera desconectada aparece no estado', await waitUntil(eva, `document.querySelector('[data-device-status=videoinput]')?.textContent.includes('Desconectada')`, 4000), await status(eva, 'videoinput'));
  await clickText(eva, 'Tentar de novo');
  check('lobby: "Tentar de novo" religa a câmera', await waitUntil(eva, `document.querySelector('[data-device-status=videoinput]')?.textContent.includes('Ligada')`, 5000));

  // --- 8. Troca de dispositivos no lobby ---
  const selectFor = (labelText) => `[...document.querySelectorAll('label')].find((l) => l.textContent.trim() === ${JSON.stringify(labelText)})`;
  const choose = (page, labelText, value) =>
    page.evaluate(`(() => {
      const sel = document.getElementById(${selectFor(labelText)}.htmlFor);
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, ${JSON.stringify(value)});
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return [...sel.options].map((o) => o.value);
    })()`);
  const previewDevice = (page) =>
    page.evaluate(`document.querySelector('video[aria-label="Pré-visualização da câmera"]')?.srcObject?.getVideoTracks()[0]?.getSettings().deviceId ?? null`);
  // deviceId é por origem E por contexto: a lista vem da própria aba da Eva.
  const evaList = await eva.evaluate(`navigator.mediaDevices.enumerateDevices().then((l) => l.map((d) => ({ kind: d.kind, id: d.deviceId })))`);
  const evaCams = evaList.filter((d) => d.kind === 'videoinput');
  const evaMics = evaList.filter((d) => d.kind === 'audioinput' && d.id !== 'default' && d.id !== 'communications');
  if (evaCams.length >= 2) {
    // Limitação do Chrome: o fake_device_1 (2ª câmera falsa) abre e mostra
    // quadros, mas o codificador WebRTC não codifica o formato dele (0 quadros
    // codificados até num loopback local). Por isso a troca é conferida no
    // preview e a chamada usa o fake_device_0, escolhido de volta.
    const first = evaCams[0].id;
    const second = evaCams[1].id;
    const previewIs = (id) => `document.querySelector('video[aria-label="Pré-visualização da câmera"]')?.srcObject?.getVideoTracks()[0]?.getSettings().deviceId === ${JSON.stringify(id)}`;
    await choose(eva, 'Câmera', second);
    check('lobby: trocar de câmera troca o preview', await waitUntil(eva, previewIs(second), 6000), await previewDevice(eva));
    check('lobby: câmera escolhida salva', JSON.parse(await eva.evaluate(`localStorage.getItem('velt.lobby.v1')`)).videoInputId === second);
    await choose(eva, 'Câmera', first);
    check('lobby: trocar de volta para a outra câmera', await waitUntil(eva, previewIs(first), 6000), await previewDevice(eva));
    check('Eva entra com a câmera escolhida', (await fillAndJoin(eva, { room: 'squad' })) && (await localTracks(eva))?.video[0]?.deviceId === first, await localTracks(eva));
    f = await flowing(ana, 'Eva', { audio: true, video: true });
    check('Ana recebe a Eva (câmera escolhida)', f.audio && f.video, f.video ? f : { f, eva: await diag(eva), ana: await diag(ana) });
    await click(eva, 'Sair da sala');
    await waitUntil(eva, `!!document.querySelector('form[aria-label="Entrar numa sala"]')`, 5000);
    await sleep(800);
    check(
      'sair libera câmera e microfone (o lobby não religa sozinho)',
      (await status(eva, 'videoinput')) === 'Desligada' && (await status(eva, 'audioinput')) === 'Desligado' && !(await eva.evaluate(`!!document.querySelector('video[aria-label="Pré-visualização da câmera"]')`)),
      { cam: await status(eva, 'videoinput'), mic: await status(eva, 'audioinput') },
    );
    await click(eva, 'Câmera');
    check('ligar de novo usa a câmera escolhida', await waitUntil(eva, previewIs(first), 6000), await previewDevice(eva));
  } else {
    check('troca de câmera (precisa de 2 câmeras falsas)', false, { cams: evaCams.length });
  }
  if (evaMics.length >= 2) {
    await click(eva, 'Microfone');
    await waitUntil(eva, `document.querySelector('[data-device-status=audioinput]')?.textContent.includes('Ligado')`, 6000);
    const current = await eva.evaluate(`document.querySelector('video[aria-label="Pré-visualização da câmera"]')?.srcObject?.getAudioTracks()[0]?.getSettings().deviceId ?? null`);
    const other = evaMics.find((m) => m.id !== current).id;
    await choose(eva, 'Microfone', other);
    check('lobby: trocar de microfone abre o escolhido', await waitUntil(eva, `(() => { const s = document.querySelector('video[aria-label="Pré-visualização da câmera"]')?.srcObject; return s?.getAudioTracks()[0]?.getSettings().deviceId === ${JSON.stringify(other)}; })()`, 6000));
  }
  await closePage(eva);

  // Dispositivo salvo que sumiu: entra no padrão e avisa.
  const fabio = await openPage('Fabio', prefs({ camOn: true, videoInputId: 'camera-que-sumiu' }));
  check('lobby: câmera salva ausente cai no padrão', await waitUntil(fabio, `document.querySelector('[data-device-status=videoinput]')?.textContent.includes('Ligada')`, 8000));
  check('lobby: avisa que usou o padrão', (await text(fabio)).includes('não está conectada. Usando o padrão'));
  await closePage(fabio);

  // --- 9. Sala protegida por senha ---
  const gabi = await openPage('Gabi', prefs({ camOn: false }));
  check('Gabi cria a sala "cofre" com senha', await fillAndJoin(gabi, { room: 'cofre', password: 's3nha' }));
  const hugo = await openPage('Hugo', prefs({ micOn: false, camOn: true }));
  await waitUntil(hugo, `document.querySelector('[data-device-status=videoinput]')?.textContent.includes('Ligada')`, 8000);
  await fillAndJoin(hugo, { room: 'cofre', password: 'errada' });
  check('senha errada volta ao lobby com o erro', await waitUntil(hugo, `!!document.querySelector('form[aria-label="Entrar numa sala"]') && document.body.innerText.includes('Senha incorreta')`, 8000));
  const hugoState = await hugo.evaluate(`({
    room: document.getElementById([...document.querySelectorAll('label')].find((l) => l.textContent.trim() === 'Sala').htmlFor).value,
    password: document.getElementById([...document.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith('Senha da sala')).htmlFor).value,
  })`);
  check('senha errada: sala mantida, senha limpa', hugoState.room === 'cofre' && hugoState.password === '', hugoState);
  check('senha errada: escolhas preservadas (câmera religa, microfone segue desligado)', await waitUntil(hugo, `document.querySelector('[data-device-status=videoinput]')?.textContent.includes('Ligada') && document.querySelector('[data-device-status=audioinput]')?.textContent.includes('Desligado')`, 8000));
  await shot(hugo, 'lobby-senha-errada');
  check('senha certa entra na sala protegida', await fillAndJoin(hugo, { room: 'cofre', password: 's3nha' }));
  f = await flowing(gabi, 'Hugo', { video: true });

  check('Gabi recebe o vídeo do Hugo (sala protegida)', f.video, f.video ? f : { f, hugo: await diag(hugo), gabi: await diag(gabi) });
  f = await flowing(hugo, 'Gabi', { audio: true });
  check('Hugo ouve a Gabi (Gabi sem webcam)', f.audio && f.avatar, f);
  await closePage(gabi);
  await closePage(hugo);

  // --- 10. Reconexão da sinalização com participantes sem webcam ---
  signal.refuse = true;
  for (const s of [...signal.sockets]) s.destroy();
  await sleep(3000);
  signal.refuse = false;
  const joinsBefore = signal.joins.length;
  const rejoined = await (async () => {
    const end = Date.now() + 20_000;
    while (Date.now() < end) {
      if (signal.joins.slice(joinsBefore).filter((j) => j.accepted).length >= 3) return true;
      await sleep(200);
    }
    return false;
  })();
  check('reconexão: Ana, Bia e Carla voltam à sala', rejoined, signal.joins.slice(joinsBefore).map((j) => j.nickname));
  f = await flowing(bia, 'Ana', { audio: true, video: true }, 25_000);
  check('reconexão: Bia volta a receber áudio e vídeo da Ana', f.audio && f.video, f);
  f = await flowing(carla, 'Bia', { audio: true, video: true }, 25_000);
  check('reconexão: Carla (sem dispositivos) volta a receber a Bia', f.audio && f.video, f);
  const ct = await carlaTile(ana);
  check('reconexão: Carla continua sem enviar nada (e aparece conectada)', ct && !ct.video && ct.text.includes('Câmera desligada') && (await gumCalls(carla)).length === 0, ct);

  // --- 11. Push-to-Talk com entrada sem microfone ---
  const ivo = await openPage('Ivo', { ...prefs({ micOn: false }), 'velt.ptt.v1': JSON.stringify({ mode: 'ptt', code: 'KeyV' }) });
  check('PTT: Ivo entra sem microfone no modo PTT', await fillAndJoin(ivo, { room: 'ptt-room' }));
  const key = async (type) =>
    ivo.send('Input.dispatchKeyEvent', { type, key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 86, ...(type === 'keyDown' ? { text: 'v' } : {}) });
  await key('keyDown');
  await sleep(200);
  check('PTT sem microfone: segurar V não abre nada', ((await localTracks(ivo))?.audio.length ?? 0) === 0 && (await gumCalls(ivo)).length === 0);
  await key('keyUp');
  await click(ivo, 'Ativar microfone (M)');
  check('PTT: ligar o microfone cria a track já fechada', await waitUntil(ivo, `(() => { const s = document.querySelector('[aria-label="Vídeo de Ivo (você)"] video')?.srcObject; const t = s?.getAudioTracks()[0]; return !!t && t.enabled === false; })()`, 5000), await localTracks(ivo));
  await key('keyDown');
  await sleep(200);
  check('PTT: segurar V transmite', (await localTracks(ivo))?.audio[0]?.enabled === true, await localTracks(ivo));
  await key('keyUp');
  await sleep(200);
  check('PTT: soltar V fecha', (await localTracks(ivo))?.audio[0]?.enabled === false, await localTracks(ivo));
  await closePage(ivo);

  const jade = await openPage('Jade', { 'velt.ptt.v1': JSON.stringify({ mode: 'ptt', code: 'KeyV' }) });
  await waitUntil(jade, `document.querySelector('[data-device-status=audioinput]')?.textContent.includes('Ligado')`, 8000);
  check('PTT no lobby: microfone aberto para entrar', (await jade.evaluate(`window.__gum.length`)) >= 1);
  check('PTT: entra com microfone ligado', await fillAndJoin(jade, { room: 'ptt-room' }));
  check('PTT: track entra fechada (não transmite sem V)', (await localTracks(jade))?.audio[0]?.enabled === false, await localTracks(jade));
  await closePage(jade);

  check('nenhuma exceção não tratada nas páginas', exceptions.length === 0, exceptions);
} catch (error) {
  check('roteiro terminou sem erro', false, String(error?.stack ?? error));
} finally {
  const failed = results.filter((r) => !r.pass);
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, exceptions }, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} PASS — artefatos em ${OUT}`);
  chrome.kill();
  site.close();
  signalHttp.close();
  for (const s of signal.sockets) s.destroy();
  process.exit(failed.length ? 1 : 0);
}
