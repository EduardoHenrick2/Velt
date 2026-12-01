// client/tests/e2e/chat.e2e.mjs
//
// Chat da sala de ponta a ponta: três usuários (contextos isolados do Chrome
// headless) numa sala, digitando de verdade (Input.insertText + Enter), mais um
// cliente WebSocket "malicioso" cru. Não roda no `npm run test:unit`.
//
// O servidor de sinalização daqui é um substituto de TESTE do servidor Go (que
// não roda nesta máquina). Segue o .kiro/specs/protocol.md e copia as regras de
// chat do Go (server/internal/models/message.go e handler/websocket.go):
// payload precisa de `message` string e `timestamp` number (senão 4003), campos
// extras são removidos, broadcast para todos menos quem enviou, e acima de
// 2 msg/s (rajada 10) por conexão a mensagem é descartada em silêncio.
//
// Uso (na pasta client/):
//   VITE_SIGNALING_URL=ws://127.0.0.1:47124 npx vite build --outDir <build>
//   node tests/e2e/chat.e2e.mjs <build> [pasta de saída]
// CHROME_PATH aponta outro Chrome/Edge. Duração: ~2 minutos.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

if (!process.argv[2]) {
  console.error('uso: node tests/e2e/chat.e2e.mjs <pasta do build> [pasta de saída]');
  process.exit(2);
}
const SITE = path.resolve(process.argv[2]);
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : fs.mkdtempSync(path.join(os.tmpdir(), 'velt-chat-e2e-'));
fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SIGNAL_PORT = 47124; // precisa bater com o VITE_SIGNALING_URL do build
const ROOM = 'sala-chat-e2e';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const ts = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

// ============================================================================
// Servidor de sinalização de TESTE (protocol.md + regras de chat do Go)
// ============================================================================
const signal = {
  refuse: new Set(), // apelidos com reconexão recusada (HTTP 503)
  rooms: new Map(), // room -> Map<userId, client>
  chats: [], // chats roteados { from, payload }
  rateDropped: 0,
  protocolClosed: 0,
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
  if (!room || room.get(client.id) !== client) return;
  room.delete(client.id);
  if (room.size === 0) signal.rooms.delete(client.room);
  const msg = JSON.stringify({ type: 'user-left', room: client.room, sender: client.id, payload: { userId: client.id } });
  for (const peer of room.values()) wsSend(peer.socket, msg);
}

/** Balde de fichas igual ao do Go (limit.NewBucket): CHAT_RATE=2, CHAT_BURST=10. */
function bucket(rate, burst) {
  let tokens = burst;
  let last = Date.now();
  return () => {
    const now = Date.now();
    tokens = Math.min(burst, tokens + ((now - last) / 1000) * rate);
    last = now;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}

function onClientMessage(client, text) {
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    signal.protocolClosed++;
    return wsClose(client.socket, 4003, 'invalid message');
  }
  const room = signal.rooms.get(client.room);
  if (!room) return;
  msg.room = client.room;
  msg.sender = client.id;
  if (msg.type === 'chat') {
    const p = msg.payload;
    if (!p || typeof p !== 'object' || typeof p.message !== 'string' || typeof p.timestamp !== 'number') {
      signal.protocolClosed++;
      return wsClose(client.socket, 4003, 'invalid message');
    }
    if (!client.chatAllow()) {
      signal.rateDropped++;
      return;
    }
    msg.payload = { message: p.message, timestamp: p.timestamp }; // campos extras removidos
    signal.chats.push({ from: client.nickname, payload: msg.payload });
  }
  const data = JSON.stringify(msg);
  if (msg.target) {
    const peer = room.get(msg.target);
    if (peer) wsSend(peer.socket, data);
  } else {
    for (const peer of room.values()) if (peer !== client) wsSend(peer.socket, data);
  }
}

function acceptWebSocket(req, socket) {
  const url = new URL(req.url, 'http://x');
  const roomName = (url.searchParams.get('room') ?? '').trim();
  const id = (url.searchParams.get('userId') ?? '').trim();
  const nickname = (url.searchParams.get('nickname') ?? '').trim();
  if (url.pathname !== '/ws' || signal.refuse.has(nickname)) {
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
  socket.setNoDelay(true);
  const client = { socket, room: roomName, id, nickname, chatAllow: bucket(2, 10) };
  if (!roomName || !id || !nickname) return wsClose(socket, 4003, 'invalid connection parameters');
  let room = signal.rooms.get(roomName);
  if (!room) {
    room = new Map();
    signal.rooms.set(roomName, room);
  }
  if (room.has(id)) return wsClose(socket, 4002, 'duplicate user');
  if (room.size >= 6) return wsClose(socket, 4001, 'room full');

  for (const [peerId, peer] of room) {
    wsSend(socket, JSON.stringify({ type: 'user-joined', room: roomName, sender: peerId, payload: { userId: peerId, nickname: peer.nickname } }));
  }
  const joined = JSON.stringify({ type: 'user-joined', room: roomName, sender: id, payload: { userId: id, nickname } });
  for (const peer of room.values()) wsSend(peer.socket, joined);
  room.set(id, client);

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
  const cleanup = () => leave(client);
  socket.on('close', cleanup);
  socket.on('error', cleanup);
}

/** Derruba a conexão de um apelido (sem handshake, como uma queda) e recusa a volta. */
function dropUser(nickname) {
  signal.refuse.add(nickname);
  for (const room of signal.rooms.values()) {
    for (const client of room.values()) if (client.nickname === nickname) client.socket.destroy();
  }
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
  '--use-fake-device-for-media-stream',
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
const consoleLines = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id !== undefined) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
    else p.resolve(msg.result);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    exceptions.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  } else if (msg.method === 'Runtime.consoleAPICalled') {
    consoleLines.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
});
const cdp = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

async function openUser(name, { mobile = false } = {}) {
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
  if (mobile) {
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }] });
  } else {
    await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 800, deviceScaleFactor: 1, mobile: false });
  }
  await send('Page.navigate', { url: APP });
  const page = { name, send, evaluate };
  if (!(await waitUntil(page, `!!document.querySelector('form')`, 10_000))) throw new Error(`${name}: login form not found`);
  await evaluate(`(() => {
    const set = (labelText, value) => {
      const label = [...document.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith(labelText));
      const input = document.getElementById(label.htmlFor);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set('Sala', ${JSON.stringify(ROOM)});
    set('Apelido', ${JSON.stringify(name)});
    return true;
  })()`);
  // Tela de entrada (LoginScreen ou lobby): o botão só habilita com os dispositivos prontos.
  const joinButton = `[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Entrar na sala') && !b.disabled)`;
  if (!(await waitUntil(page, `!!${joinButton}`, 15_000))) throw new Error(`${name}: join button not enabled`);
  await evaluate(`${joinButton}.click()`);
  if (!(await waitUntil(page, `!!document.querySelector('[aria-controls=velt-chat-panel]')`, 15_000))) {
    throw new Error(`${name}: room did not open`);
  }
  return page;
}

async function waitUntil(page, expression, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await page.evaluate(expression)) return true;
    } catch {}
    await sleep(100);
  }
  return false;
}

const isOpen = (page) => page.evaluate(`!document.getElementById('velt-chat-panel').hidden`);
async function openChat(page) {
  if (!(await isOpen(page))) await page.evaluate(`document.querySelector('[aria-controls=velt-chat-panel]').click()`);
  await waitUntil(page, `!document.getElementById('velt-chat-panel').hidden`, 2_000);
}
async function closeChat(page) {
  await page.evaluate(`document.querySelector('#velt-chat-panel button[aria-label="Fechar chat"]').click()`);
  await waitUntil(page, `document.getElementById('velt-chat-panel').hidden`, 2_000);
}
const clearComposer = (page) =>
  page.evaluate(`(() => {
    const t = document.querySelector('#velt-chat-panel textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, '');
    t.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);

/** Digita como teclado (IME/colar = insertText) e aperta Enter. */
async function type(page, text, { enter = true } = {}) {
  await page.evaluate(`document.querySelector('#velt-chat-panel textarea').focus()`);
  await page.send('Input.insertText', { text });
  if (enter) {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  }
}

/** Mensagens visíveis no log (autor fica no início de cada grupo). */
const chatState = (page) =>
  page.evaluate(`(() => {
    const log = document.querySelector('[data-testid=chat-log]');
    let author = null;
    const messages = [...log.querySelectorAll('li[data-status]')].map((li) => {
      const a = li.querySelector('[data-testid=chat-author]');
      if (a) author = a.textContent;
      return { author, text: li.querySelector('[data-testid=chat-bubble]').textContent, status: li.dataset.status,
               time: li.querySelector('time')?.textContent ?? null };
    });
    const badge = document.querySelector('[data-testid=chat-unread]');
    return {
      messages,
      text: log.innerText,
      unread: badge ? badge.textContent : null,
      composerHint: document.querySelector('#velt-chat-panel form')?.innerText ?? '',
      scrollTop: log.scrollTop,
      atBottom: log.scrollHeight - log.scrollTop - log.clientHeight <= 48,
    };
  })()`);

async function shot(page, name) {
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${ts()}] ${name}${detail ? ` — ${detail}` : ''}`);
}
const lastMessage = async (page) => (await chatState(page)).messages.at(-1);
const waitText = (page, text, ms = 5_000) =>
  waitUntil(page, `[...document.querySelectorAll('[data-testid=chat-bubble]')].some((b) => b.textContent.includes(${JSON.stringify(text)}))`, ms);
const waitLog = (page, text, ms = 5_000) =>
  waitUntil(page, `document.querySelector('[data-testid=chat-log]').innerText.includes(${JSON.stringify(text)})`, ms);
const atBottomExpr = `(() => { const l = document.querySelector('[data-testid=chat-log]'); return l.scrollHeight - l.scrollTop - l.clientHeight <= 48; })()`;

try {
  // --------------------------------------------------------------------------
  // Entrada de três participantes
  // --------------------------------------------------------------------------
  const ana = await openUser('Ana');
  await sleep(2_000);
  const bia = await openUser('Bia');
  await sleep(2_000);
  const caio = await openUser('Caio', { mobile: true });
  await sleep(2_000);
  for (const p of [ana, bia, caio]) await openChat(p);

  check('Ana vê Bia e Caio entrarem', (await waitLog(ana, 'Bia entrou na sala.')) && (await waitLog(ana, 'Caio entrou na sala.')));
  check('Caio (entrou por último) vê quem já estava, sem "entrou" repetido', await waitLog(caio, 'Também aqui: Ana, Bia.'));

  // --------------------------------------------------------------------------
  // Envio e recebimento (3 participantes)
  // --------------------------------------------------------------------------
  await type(ana, 'Oi, pessoal!');
  const got = await Promise.all([waitText(bia, 'Oi, pessoal!'), waitText(caio, 'Oi, pessoal!')]);
  check('mensagem da Ana chega para Bia e Caio', got.every(Boolean));
  const biaLast = await lastMessage(bia);
  check('apelido e horário aparecem para quem recebe', biaLast?.author === 'Ana' && /^\d{2}:\d{2}$/.test(biaLast?.time ?? ''), JSON.stringify(biaLast));
  const anaLast = await lastMessage(ana);
  check('eco local da própria mensagem como "Você", status enviada', anaLast?.author === 'Você' && anaLast?.status === 'sent', JSON.stringify(anaLast));
  check(
    'sem duplicata: Ana tem a própria mensagem uma vez',
    (await chatState(ana)).messages.filter((m) => m.text === 'Oi, pessoal!').length === 1,
  );
  await type(caio, 'Respondendo do celular 📱');
  check('resposta do Caio chega na Ana', await waitText(ana, 'Respondendo do celular 📱'));

  // --------------------------------------------------------------------------
  // Caracteres especiais, emojis e HTML
  // --------------------------------------------------------------------------
  const special = `<img src=x onerror="window.__xss=1"> <b>negrito?</b> & "aspas" ção ñ 日本語 👨‍👩‍👧 🎮🔥`;
  await sleep(1_100);
  await type(bia, special);
  check('caracteres especiais e emojis chegam iguais', await waitText(ana, '👨‍👩‍👧 🎮🔥'));
  const anaSpecial = (await chatState(ana)).messages.find((m) => m.text.includes('onerror'));
  check('HTML exibido como texto, sem executar', anaSpecial?.text === special, JSON.stringify(anaSpecial?.text));
  const xss = await ana.evaluate(`({ xss: window.__xss ?? null, injected: document.querySelectorAll('[data-testid=chat-log] img, [data-testid=chat-log] b').length })`);
  check('nenhum elemento injetado nem script executado', xss.xss === null && xss.injected === 0, JSON.stringify(xss));

  // --------------------------------------------------------------------------
  // Mensagens longas
  // --------------------------------------------------------------------------
  const long = Array.from('Mensagem longa com emoji 🎧 e acentuação. '.repeat(20)).slice(0, 500).join('').trim();
  await sleep(1_100);
  await type(ana, long);
  check(
    'mensagem longa (limite de 500 caracteres) chega inteira',
    await waitUntil(bia, `[...document.querySelectorAll('[data-testid=chat-bubble]')].some((b) => b.textContent === ${JSON.stringify(long)})`, 5_000),
  );
  const before = signal.chats.length;
  await type(ana, 'x'.repeat(501));
  await sleep(500);
  const tooLong = await chatState(ana);
  check(
    'acima de 500 caracteres: não envia e mostra o contador',
    signal.chats.length === before && tooLong.composerHint.includes('501/500'),
    tooLong.composerHint.replace(/\s+/g, ' '),
  );
  check(
    'botão de envio desabilitado com texto longo demais',
    await ana.evaluate(`document.querySelector('#velt-chat-panel button[type=submit]').disabled`),
  );
  await clearComposer(ana);
  check(
    'mensagem longa quebra linha, sem rolagem horizontal',
    await bia.evaluate(`(() => { const l = document.querySelector('[data-testid=chat-log]'); return l.scrollWidth <= l.clientWidth; })()`),
  );
  await shot(bia, 'desktop-chat-bia');

  // --------------------------------------------------------------------------
  // Anti-spam: limite local antes do servidor
  // --------------------------------------------------------------------------
  await sleep(6_000); // balde local cheio de novo
  const sentBefore = signal.chats.length;
  for (let i = 0; i < 9; i++) await type(caio, `rajada ${i}`);
  await sleep(300);
  const spam = await chatState(caio);
  const spamSent = signal.chats.length - sentBefore;
  check(
    'rajada: o cliente envia só a rajada local (5) e avisa o usuário',
    spamSent === 5 && /rápido demais/.test(spam.composerHint),
    `enviadas=${spamSent} hint="${spam.composerHint.replace(/\s+/g, ' ')}"`,
  );
  check(
    'rajada: texto recusado fica no campo',
    await caio.evaluate(`document.querySelector('#velt-chat-panel textarea').value.startsWith('rajada 5')`),
  );
  check('servidor não descartou nenhuma mensagem por taxa', signal.rateDropped === 0, `descartadas=${signal.rateDropped}`);
  await clearComposer(caio);

  // --------------------------------------------------------------------------
  // Não lidas (painel fechado) e posição de leitura (painel aberto)
  // --------------------------------------------------------------------------
  await closeChat(bia);
  await sleep(6_000);
  await type(ana, 'não lida 1');
  await sleep(1_100);
  await type(ana, 'não lida 2');
  check('contador de não lidas no botão do chat', await waitUntil(bia, `document.querySelector('[data-testid=chat-unread]')?.textContent === '2'`, 5_000));
  const label = await bia.evaluate(`document.querySelector('[aria-controls=velt-chat-panel]').getAttribute('aria-label')`);
  check('rótulo acessível com as não lidas', label === 'Abrir chat, 2 mensagens não lidas', label);
  await shot(bia, 'desktop-unread-badge');
  await openChat(bia);
  check('abrir o chat (no fim) zera as não lidas', await waitUntil(bia, `!document.querySelector('[data-testid=chat-unread]')`, 3_000));
  check('reabrir volta para o fim da conversa', await waitUntil(bia, atBottomExpr, 2_000));

  // Bia rola para cima e lê mensagens antigas.
  await bia.evaluate(`document.querySelector('[data-testid=chat-log]').scrollTop = 0`);
  await sleep(300);
  await type(ana, 'nova enquanto Bia lê');
  await waitText(bia, 'nova enquanto Bia lê');
  await sleep(300);
  const reading = await chatState(bia);
  check('lendo mensagens antigas: posição preservada', reading.scrollTop === 0, `scrollTop=${reading.scrollTop}`);
  check('lendo: aviso "1 nova mensagem"', await bia.evaluate(`document.body.innerText.includes('1 nova mensagem')`));
  await shot(bia, 'desktop-reading-new-pill');
  await closeChat(bia);
  await openChat(bia);
  await sleep(200);
  check('fechar e reabrir mantém a posição de leitura', (await chatState(bia)).scrollTop === 0);
  await bia.evaluate(`[...document.querySelectorAll('#velt-chat-panel button')].find((b) => b.textContent.includes('nova mensagem')).click()`);
  check('clicar no aviso desce até o fim', await waitUntil(bia, atBottomExpr, 3_000));

  // No fim: rolagem automática.
  await sleep(1_100);
  await type(ana, 'rolagem automática');
  await waitText(bia, 'rolagem automática');
  await sleep(300);
  check('no fim: nova mensagem rola automaticamente', (await chatState(bia)).atBottom);

  // --------------------------------------------------------------------------
  // Celular (Caio: 390x844, toque)
  // --------------------------------------------------------------------------
  const mobile = await caio.evaluate(`(() => {
    const r = document.getElementById('velt-chat-panel').getBoundingClientRect();
    const composer = document.querySelector('#velt-chat-panel form').getBoundingClientRect();
    const log = document.querySelector('[data-testid=chat-log]');
    return { w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, composerBottom: composer.bottom,
             overflowX: log.scrollWidth > log.clientWidth };
  })()`);
  check('celular: chat ocupa a tela inteira', mobile.w === mobile.vw && Math.abs(mobile.h - mobile.vh) <= 1, JSON.stringify(mobile));
  check('celular: campo de mensagem visível na tela', mobile.composerBottom <= mobile.vh + 1);
  check('celular: sem rolagem horizontal', !mobile.overflowX);
  await shot(caio, 'mobile-chat-open');
  await closeChat(caio);
  await sleep(1_100);
  await type(ana, 'para o celular');
  check('celular: badge de não lidas com o chat fechado', await waitUntil(caio, `document.querySelector('[data-testid=chat-unread]')?.textContent === '1'`, 5_000));
  await shot(caio, 'mobile-chat-closed-unread');
  await openChat(caio);

  // --------------------------------------------------------------------------
  // Desconexão e reconexão
  // --------------------------------------------------------------------------
  dropUser('Ana');
  check('queda: Ana vê "Conexão perdida"', await waitLog(ana, 'Conexão perdida', 8_000));
  check('queda: Bia vê "Ana saiu da sala."', await waitLog(bia, 'Ana saiu da sala.', 5_000));
  await type(ana, 'escrita sem conexão');
  await sleep(300);
  const offline = await lastMessage(ana);
  check('offline: mensagem fica pendente ("Enviando…")', offline?.status === 'pending' && offline.text === 'escrita sem conexão', JSON.stringify(offline));
  check('offline: aviso no campo', (await chatState(ana)).composerHint.includes('Sem conexão'));
  await shot(ana, 'desktop-offline-pending');
  signal.refuse.delete('Ana');
  check('reconexão: Ana vê "Conexão restabelecida."', await waitLog(ana, 'Conexão restabelecida.', 40_000));
  check('reconexão: pendente entregue à Bia', await waitText(bia, 'escrita sem conexão', 5_000));
  check(
    'reconexão: status vira enviada',
    await waitUntil(ana, `[...document.querySelectorAll('li[data-status]')].at(-1).dataset.status === 'sent'`, 3_000),
  );
  check('reconexão: Bia vê a mensagem com o apelido Ana', (await lastMessage(bia))?.author === 'Ana');
  check('reconexão: histórico anterior preservado', (await chatState(ana)).messages.some((m) => m.text === 'Oi, pessoal!'));

  // --------------------------------------------------------------------------
  // Falha de envio: sem conexão por mais de 30 s
  // --------------------------------------------------------------------------
  dropUser('Bia');
  await waitLog(bia, 'Conexão perdida', 8_000);
  await type(bia, 'vai falhar');
  check('falha: após 30 s sem conexão vira "Não enviada"', await waitUntil(bia, `document.body.innerText.includes('Não enviada')`, 45_000));
  await shot(bia, 'desktop-send-failed');
  signal.refuse.delete('Bia');
  check('falha: Bia reconecta', await waitLog(bia, 'Conexão restabelecida.', 45_000));
  await bia.evaluate(`[...document.querySelectorAll('#velt-chat-panel button')].find((b) => b.textContent === 'Tentar de novo').click()`);
  check('falha: "Tentar de novo" entrega a mensagem', await waitText(ana, 'vai falhar', 5_000));
  check(
    'falha: depois do reenvio fica uma cópia só, enviada',
    (await chatState(bia)).messages.filter((m) => m.text === 'vai falhar').map((m) => m.status).join() === 'sent',
  );

  // --------------------------------------------------------------------------
  // Cliente malicioso (WebSocket cru): mensagem enorme, bidi, controles
  // --------------------------------------------------------------------------
  const evil = new WebSocket(`ws://127.0.0.1:${SIGNAL_PORT}/ws?room=${ROOM}&userId=evil-1&nickname=${encodeURIComponent('Mal\u202Eory')}`);
  await new Promise((r) => evil.addEventListener('open', r));
  await sleep(2_000);
  evil.send(JSON.stringify({ type: 'chat', room: ROOM, sender: 'forjado', payload: { message: 'A'.repeat(60_000), timestamp: 0, html: '<b>x</b>' } }));
  evil.send(JSON.stringify({ type: 'chat', room: ROOM, sender: 'forjado', payload: { message: 'arquivo\u202Egpj.exe\u0000\u0007', timestamp: -1 } }));
  check('mensagem enorme chega cortada e marcada', await waitLog(ana, '(mensagem cortada)', 5_000));
  const evilState = await chatState(ana);
  const big = evilState.messages.find((m) => m.text.startsWith('AAAA'));
  check('corte em 500 caracteres', big && big.text.replace('(mensagem cortada)', '').length === 500, String(big?.text.length));
  check('autor vem do sender do servidor (apelido sem bidi), não do payload', big?.author === 'Malory', big?.author);
  check('bidi e controles removidos', evilState.messages.some((m) => m.text === 'arquivogpj.exe'));
  evil.send(JSON.stringify({ type: 'chat', room: ROOM, sender: 'x', payload: { message: 123 } }));
  await sleep(500);
  check('payload de chat inválido: servidor de teste fecha com 4003 (como o Go)', signal.protocolClosed === 1);
  evil.close();

  // --------------------------------------------------------------------------
  // Logs e erros
  // --------------------------------------------------------------------------
  const leaked = consoleLines.filter((l) => /Oi, pessoal|não lida|escrita sem conexão|vai falhar|AAAAAAAA/.test(l));
  check('nenhum conteúdo de chat no console', leaked.length === 0, leaked.join(' | '));
  check('nenhuma exceção não tratada nas páginas', exceptions.length === 0, exceptions.join(' | '));
} catch (error) {
  check('execução sem erro', false, error.stack);
} finally {
  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(
    path.join(OUT, 'chat-e2e-report.json'),
    JSON.stringify({ results, chatsRouted: signal.chats.length, rateDropped: signal.rateDropped }, null, 2),
  );
  console.log(`\n${results.length - failed.length}/${results.length} verificações passaram. Saída: ${OUT}`);
  chrome.kill();
  site.close();
  signalHttp.close();
  setTimeout(() => process.exit(failed.length ? 1 : 0), 300);
}
