// client/tests/e2e/mediaRecovery.e2e.mjs
//
// Recuperação da mídia com WebRTC REAL: duas abas do Chrome headless (dois
// contextos isolados = dois usuários) numa sala, com áudio e vídeo dos
// dispositivos falsos do Chrome. Não roda no `npm run test:unit`.
//
// Para cortar a rede de verdade, toda a mídia passa por um proxy UDP local: o
// servidor de sinalização de teste reescreve os candidatos ICE (host, UDP,
// IPv4) para endereços do proxy e remove os demais. "Queda" = o proxy descarta
// os pacotes; nada é simulado dentro do navegador.
//
// O servidor de sinalização daqui é um substituto de TESTE do servidor Go
// (que não roda nesta máquina): segue o .kiro/specs/protocol.md (sync de
// user-joined, roteamento por target, user-left, senha com 4004) e expõe
// /ice-servers vazio (só candidatos host).
//
// Uso (na pasta client/):
//   VITE_SIGNALING_URL=ws://127.0.0.1:47123 npx vite build --outDir <build>
//   node tests/e2e/mediaRecovery.e2e.mjs <build> [pasta de saída]
// CHROME_PATH aponta outro Chrome/Edge. Duração: ~6 minutos (inclui esperar a
// falha definitiva real).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

if (!process.argv[2]) {
  console.error('uso: node tests/e2e/mediaRecovery.e2e.mjs <pasta do build> [pasta de saída]');
  process.exit(2);
}
const SITE = path.resolve(process.argv[2]);
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : fs.mkdtempSync(path.join(os.tmpdir(), 'velt-recovery-e2e-'));
fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SIGNAL_PORT = 47123; // precisa bater com o VITE_SIGNALING_URL do build
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const ts = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

// ============================================================================
// Proxy UDP (o "cabo" da mídia)
// ============================================================================
const proxy = {
  blackhole: false,
  dropped: 0,
  forwarded: 0,
  fronts: new Map(), // "ip:port" real -> porta do proxy
  sockets: [],
  /** Endereço do proxy que encaminha para o endpoint real ip:port. */
  async front(ip, port) {
    const key = `${ip}:${port}`;
    const known = this.fronts.get(key);
    if (known) return known;
    const front = dgram.createSocket('udp4');
    this.sockets.push(front);
    const backs = new Map(); // origem -> socket de saída
    front.on('message', (msg, from) => {
      if (this.blackhole) return void this.dropped++;
      const backKey = `${from.address}:${from.port}`;
      let back = backs.get(backKey);
      if (!back) {
        back = dgram.createSocket('udp4');
        this.sockets.push(back);
        back.on('message', (reply) => {
          if (this.blackhole) return void this.dropped++;
          this.forwarded++;
          front.send(reply, from.port, from.address);
        });
        back.on('error', () => {});
        back.bind(0, ip);
        backs.set(backKey, back);
      }
      this.forwarded++;
      back.send(msg, port, ip);
    });
    front.on('error', () => {});
    await new Promise((r) => front.bind(0, ip, r));
    const proxied = front.address().port;
    this.fronts.set(key, proxied);
    return proxied;
  },
  close() {
    for (const s of this.sockets) {
      try {
        s.close();
      } catch {}
    }
  },
};

/** Reescreve um candidato para passar pelo proxy; null = descartar. */
async function rewriteCandidate(candidate) {
  const parts = candidate.split(' ');
  // candidate:<foundation> <component> <protocol> <priority> <ip> <port> typ <type> ...
  if (parts.length < 8 || parts[2].toLowerCase() !== 'udp' || parts[7] !== 'host') return null;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(parts[4]) || parts[4].startsWith('127.')) return null;
  parts[5] = String(await proxy.front(parts[4], Number(parts[5])));
  return parts.join(' ');
}

/** Remove candidatos embutidos no SDP (só os do trickle, reescritos, valem). */
const stripSdpCandidates = (sdp) =>
  sdp
    .split('\r\n')
    .filter((line) => !line.startsWith('a=candidate:') && !line.startsWith('a=end-of-candidates'))
    .join('\r\n');

// ============================================================================
// Servidor de sinalização de TESTE (protocol.md) + estáticos + /ice-servers
// ============================================================================
const signal = {
  refuse: false,
  joins: [], // { room, userId, nickname, accepted, code }
  rooms: new Map(), // room -> { password, clients: Map<userId, client> }
  sockets: new Set(),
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

async function onClientMessage(client, text) {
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
  if (msg.type === 'candidate') {
    const rewritten = await rewriteCandidate(String(msg.payload?.candidate ?? ''));
    if (!rewritten) return;
    msg.payload.candidate = rewritten;
  } else if ((msg.type === 'offer' || msg.type === 'answer') && msg.payload?.sdp) {
    msg.payload.sdp = stripSdpCandidates(msg.payload.sdp);
  }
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
  const client = { socket, room: roomName, id, nickname, joined: false };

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
  client.joined = true;
  signal.joins.push({ room: roomName, userId: id, nickname, accepted: true });

  // Quadros do cliente (sempre mascarados; sem fragmentação para mensagens deste tamanho).
  let buf = Buffer.alloc(0);
  let chain = Promise.resolve(); // processa mensagens na ordem de chegada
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
      if (opcode === 0x1) {
        const text = payload.toString('utf8');
        chain = chain.then(() => onClientMessage(client, text)).catch(() => {});
      } else if (opcode === 0x8) {
        socket.end(Buffer.from([0x88, 0]));
      } else if (opcode === 0x9) {
        socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload]));
      }
    }
  });
  const cleanup = () => {
    signal.sockets.delete(socket);
    leave(client);
  };
  socket.on('close', cleanup);
  socket.on('error', cleanup);
}

/** Derruba a sinalização: fecha todos os sockets sem handshake (como uma queda) e recusa novas conexões. */
function dropSignaling() {
  signal.refuse = true;
  for (const s of [...signal.sockets]) s.destroy();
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
// Chrome + CDP (sessões achatadas)
// ============================================================================
const profile = fs.mkdtempSync(path.join(OUT, 'chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
  '--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream',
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
  }
});
const cdp = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

const INIT = (storage) => `(() => {
  ${Object.entries(storage)
    .map(([k, v]) => `try { localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)}); } catch {}`)
    .join('\n')}
  const md = navigator.mediaDevices;
  const gum = md.getUserMedia.bind(md);
  window.__streams = [];
  md.getUserMedia = async (c) => { const s = await gum(c); window.__streams.push(s); return s; };
  const Orig = window.RTCPeerConnection;
  window.__pcs = [];
  window.__restarts = 0;
  const restart = Orig.prototype.restartIce;
  Orig.prototype.restartIce = function () { window.__restarts++; return restart.call(this); };
  const seen = [];
  window.__connStates = seen;
  window.RTCPeerConnection = class extends Orig {
    constructor(...args) {
      super(...args);
      window.__pcs.push(this);
      this.addEventListener('connectionstatechange', () => seen.push(this.connectionState));
    }
  };
})();`;

async function openUser({ name, room, password, storage: extraStorage = {} }) {
  // O lobby pré-chamada começa com a câmera desligada; este teste precisa de vídeo nos dois sentidos.
  const storage = { 'velt.lobby.v1': JSON.stringify({ micOn: true, camOn: true }), ...extraStorage };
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
  await send('Page.addScriptToEvaluateOnNewDocument', { source: INIT(storage) });
  await send('Page.navigate', { url: APP });
  const page = { name, targetId, send, evaluate };
  await waitUntil(page, `!!document.querySelector('form')`, 10_000);
  await evaluate(`(() => {
    const set = (labelText, value) => {
      const label = [...document.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith(labelText));
      const input = document.getElementById(label.htmlFor);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set('Sala', ${JSON.stringify(room)});
    set('Apelido', ${JSON.stringify(name)});
    set('Senha da sala', ${JSON.stringify(password)});
    [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Entrar na sala')).click();
    return true;
  })()`);
  await waitUntil(page, `!!document.querySelector('[role=toolbar]')`, 10_000);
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

/** pcs vivas (não fechadas) e estado. */
const pcInfo = (page) =>
  page.evaluate(`({
    total: window.__pcs.length,
    live: window.__pcs.filter((pc) => pc.connectionState !== 'closed').map((pc) => ({ cs: pc.connectionState, ice: pc.iceConnectionState, sig: pc.signalingState })),
    restarts: window.__restarts,
  })`);

/** Soma das inbound-rtp de cada tipo na pc viva. */
const inbound = (page) =>
  page.evaluate(`(async () => {
    const pc = window.__pcs.filter((p) => p.connectionState !== 'closed').pop();
    if (!pc) return null;
    const out = { audio: { bytes: 0, energy: 0 }, video: { bytes: 0, frames: 0 } };
    (await pc.getStats()).forEach((s) => {
      if (s.type !== 'inbound-rtp') return;
      if (s.kind === 'audio') { out.audio.bytes += s.bytesReceived ?? 0; out.audio.energy += s.totalAudioEnergy ?? 0; }
      if (s.kind === 'video') { out.video.bytes += s.bytesReceived ?? 0; out.video.frames += s.framesDecoded ?? 0; }
    });
    return out;
  })()`);

/** Mídia chegando nos dois tipos durante `ms`. */
async function mediaFlowing(page, ms = 1500) {
  const a = await inbound(page);
  await sleep(ms);
  const b = await inbound(page);
  if (!a || !b) return { audio: false, video: false, energy: 0 };
  return {
    audio: b.audio.bytes > a.audio.bytes,
    video: b.video.frames > a.video.frames && b.video.bytes > a.video.bytes,
    energy: b.audio.energy - a.audio.energy,
  };
}

/**
 * Espera áudio E vídeo chegarem (janelas de 1 s) e mede quanto demorou. Depois
 * de uma queda o Chrome reduz a estimativa de banda e o vídeo leva alguns
 * segundos para voltar; o tempo de retomada vai no relatório.
 */
async function waitMedia(page, ms = 20_000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < ms) {
    last = await mediaFlowing(page, 1_000);
    if (last.audio && last.video) return { ok: true, resumeMs: Date.now() - start, ...last };
  }
  return { ok: false, resumeMs: null, ...(last ?? {}) };
}

/** Espera `count` entradas aceitas no servidor depois do índice `from` de signal.joins. */
async function waitJoins(from, count, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (signal.joins.slice(from).filter((j) => j.accepted).length >= count) return true;
    await sleep(100);
  }
  return false;
}

const uiText = (page) => page.evaluate(`document.body.innerText`);
const captured = new Set();
/** Captura de tela (uma vez por nome) na pasta de saída. */
async function shot(page, name, label) {
  if (captured.has(name)) return;
  captured.add(name);
  // A grade rola dentro de um contêiner: traz o tile com o estado para a tela.
  await page.evaluate(`(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.textContent.includes(${JSON.stringify(label)})) {
        n.parentElement.scrollIntoView({ block: 'center' });
        return true;
      }
    }
    return false;
  })()`);
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
}
const SHOT_NAMES = {
  'Conexão instável': 'tile-unstable',
  'Reconectando mídia': 'tile-recovering',
  'Falha na conexão de mídia': 'tile-failed',
};
async function watchUi(pages, ms, until) {
  const seen = new Map(pages.map((p) => [p.name, new Set()]));
  let maxAttempt = 0;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    for (const p of pages) {
      const text = await uiText(p).catch(() => '');
      for (const label of ['Conexão instável', 'Reconectando mídia', 'Falha na conexão de mídia', 'Conectando...']) {
        if (!text.includes(label)) continue;
        seen.get(p.name).add(label);
        if (p.name === 'Ana' && SHOT_NAMES[label]) await shot(p, SHOT_NAMES[label], label).catch(() => {});
      }
      const m = /tentativa (\d) de (\d)/.exec(text);
      if (m) maxAttempt = Math.max(maxAttempt, Number(m[1]));
    }
    if (until && (await until())) break;
    await sleep(250);
  }
  return { seen: Object.fromEntries([...seen].map(([k, v]) => [k, [...v]])), maxAttempt };
}

const connected = async (page) => {
  const info = await pcInfo(page);
  return info.live.length === 1 && info.live[0].cs === 'connected';
};
const bothConnected = async (a, b) => (await connected(a)) && (await connected(b));
async function waitConnected(a, b, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await bothConnected(a, b)) return true;
    await sleep(250);
  }
  return false;
}

const keyEvent = (page, type, code, key, vk) =>
  page.send('Input.dispatchKeyEvent', { type, code, key, windowsVirtualKeyCode: vk, ...(type === 'keyDown' ? { text: key } : {}) });

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass: !!pass, detail, at: ts() });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${ts()}] ${name}${detail === undefined ? '' : '  ' + JSON.stringify(detail)}`);
};
const step = (title) => console.log(`\n=== ${title} (${ts()}) ===`);

// ============================================================================
// Roteiro
// ============================================================================
try {
  step('1. Entrada: sala com senha, áudio e vídeo reais entre duas abas');
  // A (Ana) usa PTT; a preferência de volume de A para "Bia" é 50%.
  const ana = await openUser({
    name: 'Ana',
    room: 'sala-recuperacao',
    password: 'senha-e2e',
    storage: {
      'velt.ptt.v1': JSON.stringify({ mode: 'ptt', code: 'KeyV' }),
      // Formato do zustand persist do useVolumeStore (version precisa bater).
      'velt:peer-volume': JSON.stringify({ state: { prefs: { bia: { volume: 0.5, muted: false } } }, version: 1 }),
    },
  });
  const bia = await openUser({ name: 'Bia', room: 'sala-recuperacao', password: 'senha-e2e' });
  // A UI aparece antes do WebSocket abrir (ele espera o /ice-servers).
  await waitJoins(0, 2, 15_000);
  const intruder = signal.joins.filter((j) => !j.accepted);
  check('as duas entram na sala protegida (senha certa)', signal.joins.filter((j) => j.accepted).length === 2 && intruder.length === 0, signal.joins);
  check('WebRTC conectado nas duas abas', await waitConnected(ana, bia, 20_000), [await pcInfo(ana), await pcInfo(bia)]);
  check('candidatos passam pelo proxy (mídia só pelo proxy)', proxy.fronts.size > 0 && proxy.forwarded > 0, { fronts: proxy.fronts.size, forwarded: proxy.forwarded });
  let flowB = await waitMedia(bia);
  let flowA = await waitMedia(ana);
  check('áudio e vídeo chegando nos dois sentidos', flowA.ok && flowB.ok, { atAna: flowA, atBia: flowB });
  const joinsBefore = signal.joins.length;
  const pcsBefore = [(await pcInfo(ana)).total, (await pcInfo(bia)).total];

  const volumeOfBiaAtAna = () =>
    ana.evaluate(`(() => { const tile = document.querySelector('[aria-label="Vídeo de Bia"]'); const v = tile?.querySelector('video'); return v ? { volume: v.volume, streamId: v.srcObject?.id ?? null } : null; })()`);
  const volBefore = await volumeOfBiaAtAna();
  check('volume individual de Bia na tela de Ana = 50%', volBefore?.volume === 0.5, volBefore);

  // PTT: Ana não está segurando V -> Bia não deve ouvir energia de áudio.
  const silentEnergy = (await mediaFlowing(bia, 2500)).energy;
  await keyEvent(ana, 'keyDown', 'KeyV', 'v', 86);
  await sleep(400);
  const talkingEnergy = (await mediaFlowing(bia, 2500)).energy;
  await keyEvent(ana, 'keyUp', 'KeyV', 'v', 86);
  check('PTT antes da queda: Bia só ouve Ana com V pressionado', talkingEnergy > silentEnergy * 5 && talkingEnergy > 1e-4, { silentEnergy, talkingEnergy });

  step('2. Queda curta (2 s): volta sozinha, sem ICE restart');
  const restartsBefore = (await pcInfo(ana)).restarts + (await pcInfo(bia)).restarts;
  proxy.blackhole = true;
  await sleep(2_000);
  proxy.blackhole = false;
  check('reconecta sozinha após a queda curta', await waitConnected(ana, bia, 15_000));
  const restartsShort = (await pcInfo(ana)).restarts + (await pcInfo(bia)).restarts - restartsBefore;
  check('queda curta: nenhum ICE restart', restartsShort === 0, { restartsShort });

  step('3. Queda longa (12 s): instável -> reconectando mídia -> recuperada, mesma conexão');
  proxy.blackhole = true;
  const during = await watchUi([ana, bia], 12_000);
  proxy.blackhole = false;
  const after = await watchUi([ana, bia], 40_000, () => bothConnected(ana, bia));
  const recovered = await waitConnected(ana, bia, 5_000);
  check('queda longa: recuperada sem sair da sala', recovered, { during, after });
  check('UI mostrou "Conexão instável" e "Reconectando mídia" durante a queda', during.seen.Ana.includes('Conexão instável') && during.seen.Ana.includes('Reconectando mídia'), during);
  const infoA = await pcInfo(ana);
  const infoB = await pcInfo(bia);
  check('ICE restart aconteceu (com WebRTC real)', infoA.restarts + infoB.restarts > restartsBefore, { ana: infoA.restarts, bia: infoB.restarts });
  check('sem recriar a sessão: mesma RTCPeerConnection e mesma sessão de sinalização', infoA.total === pcsBefore[0] && infoB.total === pcsBefore[1] && signal.joins.length === joinsBefore, { pcs: [infoA.total, infoB.total], pcsBefore, joins: signal.joins.length, joinsBefore });
  check('negociação terminou estável dos dois lados', infoA.live[0]?.sig === 'stable' && infoB.live[0]?.sig === 'stable', [infoA.live, infoB.live]);
  flowA = await waitMedia(ana);
  flowB = await waitMedia(bia);
  check('após a recuperação: áudio e vídeo voltaram nos dois sentidos', flowA.ok && flowB.ok, { atAna: flowA, atBia: flowB });
  const volAfter = await volumeOfBiaAtAna();
  check('volume individual preservado (50%, mesmo stream)', volAfter?.volume === 0.5 && volAfter.streamId === volBefore.streamId, { volBefore, volAfter });
  const silentAfter = (await mediaFlowing(bia, 2500)).energy;
  await keyEvent(ana, 'keyDown', 'KeyV', 'v', 86);
  await sleep(400);
  const talkingAfter = (await mediaFlowing(bia, 2500)).energy;
  await keyEvent(ana, 'keyUp', 'KeyV', 'v', 86);
  check('PTT preservado após a recuperação (solto: silêncio; V: Bia ouve)', talkingAfter > silentAfter * 5 && talkingAfter > 1e-4, { silentAfter, talkingAfter });
  const anaTrack = await ana.evaluate(`window.__streams.flatMap((s) => s.getAudioTracks()).filter((t) => t.readyState === 'live').map((t) => t.enabled)`);
  check('PTT solto: track de Ana continua desligada após a recuperação', anaTrack.length === 1 && anaTrack[0] === false, anaTrack);

  step('4. Três quedas seguidas (8 s cada)');
  const cycles = [];
  for (let i = 0; i < 3; i++) {
    proxy.blackhole = true;
    await sleep(8_000);
    proxy.blackhole = false;
    const back = await waitConnected(ana, bia, 40_000);
    const media = await waitMedia(bia);
    cycles.push({ connected: back, media: media.ok, videoResumeMs: media.resumeMs });
  }
  const infoCycles = [await pcInfo(ana), await pcInfo(bia)];
  check(
    'três quedas seguidas: recupera todas, mídia volta, mesma conexão',
    cycles.every((c) => c.connected && c.media) && infoCycles[0].total === pcsBefore[0] && infoCycles[1].total === pcsBefore[1],
    { cycles, infoCycles },
  );

  step('5. Rede fora por muito tempo: ICE failed real, tentativas com backoff e FALHA DEFINITIVA (sem loop infinito)');
  proxy.blackhole = true;
  const outageStart = Date.now();
  const stateMark = await ana.evaluate(`window.__connStates.length`);
  const toFailure = await watchUi([ana, bia], 300_000, async () => {
    const t = [await uiText(ana), await uiText(bia)];
    return t.every((x) => x.includes('Falha na conexão de mídia'));
  });
  const states = await ana.evaluate(`window.__connStates.slice(${stateMark})`);
  check('ICE chegou a "failed" de verdade durante a queda', states.includes('failed'), { states: [...new Set(states)] });
  check('UI passou por "Reconectando mídia" com tentativas numeradas', toFailure.maxAttempt >= 2, toFailure);
  const finalText = [await uiText(ana), await uiText(bia)];
  const secondsToFailure = Math.round((Date.now() - outageStart) / 1000);
  check(
    'falha definitiva mostrada nos dois lados, com "Tentar de novo"',
    finalText.every((t) => t.includes('Falha na conexão de mídia') && t.includes('Tentar de novo')),
    { ...toFailure, secondsToFailure },
  );
  check('falha definitiva em até ~2 min (orçamento de tentativas compartilhado)', secondsToFailure <= 120, { secondsToFailure });
  const r1 = (await pcInfo(ana)).restarts + (await pcInfo(bia)).restarts;
  await sleep(30_000);
  const r2 = (await pcInfo(ana)).restarts + (await pcInfo(bia)).restarts;
  check('depois de desistir, nenhum restart em 30 s (sem loop infinito)', r2 === r1, { r1, r2 });
  const tileHidden = await ana.evaluate(`(() => { const tile = document.querySelector('[aria-label="Vídeo de Bia"]'); return !!tile && tile.innerText.includes('Falha na conexão de mídia'); })()`);
  check('UI não mostra Bia como conectada enquanto a mídia está indisponível', tileHidden);

  step('6. Rede volta + "Tentar de novo"');
  proxy.blackhole = false;
  await ana.evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Tentar de novo')).click(), true`);
  check('"Tentar de novo" recupera a conexão', await waitConnected(ana, bia, 40_000), [await pcInfo(ana), await pcInfo(bia)]);
  flowB = await waitMedia(bia);
  check('após "Tentar de novo": áudio e vídeo voltaram', flowB.ok, flowB);
  check('ainda a mesma sessão de sinalização', signal.joins.length === joinsBefore, { joins: signal.joins.length, joinsBefore });

  step('7. Sinalização cai e volta (mídia OK): reconexão do WebSocket refaz a malha');
  const pcsBeforeSignal = [(await pcInfo(ana)).total, (await pcInfo(bia)).total];
  const signalMark = signal.joins.length;
  dropSignaling();
  await sleep(1_500);
  const flowWhileSignalDown = await mediaFlowing(bia);
  check('com a sinalização fora, a mídia continua (antes da reconexão)', flowWhileSignalDown.audio && flowWhileSignalDown.video, flowWhileSignalDown);
  signal.refuse = false;
  const reentered = await waitJoins(signalMark, 2, 40_000);
  // As duas sessões novas precisam de pcs novas e conectadas.
  const end7 = Date.now() + 40_000;
  while (Date.now() < end7) {
    const [ia, ib] = [await pcInfo(ana), await pcInfo(bia)];
    if (ia.total > pcsBeforeSignal[0] && ib.total > pcsBeforeSignal[1] && (await bothConnected(ana, bia))) break;
    await sleep(250);
  }
  const newJoins = signal.joins.slice(signalMark);
  check('sinalização voltou: as duas reentram com a mesma senha (sem 4004)', reentered && newJoins.every((j) => j.accepted), newJoins);
  const pcsAfterSignal = [(await pcInfo(ana)).total, (await pcInfo(bia)).total];
  check(
    'peers refeitos com sessão nova e conectados (protocolo: id novo por conexão)',
    pcsAfterSignal[0] > pcsBeforeSignal[0] && pcsAfterSignal[1] > pcsBeforeSignal[1] && (await bothConnected(ana, bia)),
    { pcsBeforeSignal, pcsAfterSignal },
  );
  flowA = await waitMedia(ana);
  flowB = await waitMedia(bia);
  check('após a volta da sinalização: áudio e vídeo nos dois sentidos', flowA.ok && flowB.ok, { atAna: flowA, atBia: flowB });
  check('volume de Bia continua 50% na sessão nova (preferência por apelido)', (await volumeOfBiaAtAna())?.volume === 0.5, await volumeOfBiaAtAna());

  step('8. Sinalização E mídia fora ao mesmo tempo: recuperação espera a sinalização (não gasta tentativas)');
  const joinsMark = signal.joins.length;
  const rBefore = (await pcInfo(ana)).restarts + (await pcInfo(bia)).restarts;
  proxy.blackhole = true;
  dropSignaling();
  await sleep(15_000);
  const rDuring = (await pcInfo(ana)).restarts + (await pcInfo(bia)).restarts;
  check('sem sinalização, nenhuma offer de restart (tentativas não são gastas)', rDuring === rBefore, { rBefore, rDuring });
  proxy.blackhole = false;
  signal.refuse = false;
  const pcsMark8 = [(await pcInfo(ana)).total, (await pcInfo(bia)).total];
  await waitJoins(joinsMark, 2, 45_000);
  const end8 = Date.now() + 45_000;
  while (Date.now() < end8) {
    const [ia, ib] = [await pcInfo(ana), await pcInfo(bia)];
    if (ia.total > pcsMark8[0] && ib.total > pcsMark8[1] && (await bothConnected(ana, bia))) break;
    await sleep(250);
  }
  check('tudo volta: reconexão + mídia', await bothConnected(ana, bia), [await pcInfo(ana), await pcInfo(bia)]);
  flowB = await waitMedia(bia);
  check('mídia volta depois da queda dupla', flowB.ok, flowB);
  check('reentrada com senha depois da queda dupla', signal.joins.slice(joinsMark).every((j) => j.accepted), signal.joins.slice(joinsMark));

  step('9. Bia sai durante a recuperação: tentativas canceladas');
  proxy.blackhole = true;
  const recovering = await waitUntil(ana, `document.body.innerText.includes('Reconectando mídia')`, 30_000);
  check('Ana está reconectando a mídia de Bia', recovering);
  await cdp('Target.closeTarget', { targetId: bia.targetId });
  const gone = await waitUntil(ana, `!document.querySelector('[aria-label="Vídeo de Bia"]')`, 10_000);
  check('Bia sai: o quadro dela some da tela de Ana', gone);
  const rLeave = (await pcInfo(ana)).restarts;
  await sleep(25_000);
  const infoLeave = await pcInfo(ana);
  check('depois da saída: nenhum restart e nenhuma conexão viva com Bia', infoLeave.restarts === rLeave && infoLeave.live.length === 0, { rLeave, infoLeave });
  proxy.blackhole = false;

  check('nenhuma exceção não tratada nas páginas', exceptions.length === 0, exceptions);
} catch (error) {
  check('roteiro executou até o fim', false, String(error?.stack ?? error));
} finally {
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} passaram em ${ts()} (resultados em ${OUT})`);
  fs.writeFileSync(path.join(OUT, 'media-recovery-e2e-results.json'), JSON.stringify({ results, joins: signal.joins, proxy: { dropped: proxy.dropped, forwarded: proxy.forwarded } }, null, 2));
  try {
    ws.close();
  } catch {}
  chrome.kill();
  proxy.close();
  site.close();
  signalHttp.close();
  for (const s of signal.sockets) s.destroy();
  process.exitCode = failed ? 1 : 0;
}
