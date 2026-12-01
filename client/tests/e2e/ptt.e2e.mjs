// client/tests/e2e/ptt.e2e.mjs
//
// Teste de ponta a ponta do Push-to-Talk num Chrome headless real, via CDP.
// Não roda no `npm run test:unit` (precisa de Chrome e de um build).
//
// Uso (na pasta client/):
//   VITE_SIGNALING_URL=ws://127.0.0.1:9 npx vite build --outDir <build>
//   node tests/e2e/ptt.e2e.mjs <build> [pasta de saída]
// CHROME_PATH aponta outro Chrome/Edge (padrão: Chrome no Windows).
//
// Não precisa do servidor Go: a sala abre e a sinalização fica "Reconectando".
// Usa os dispositivos falsos do Chrome (--use-fake-device-for-media-stream) e
// envia teclado/mouse por Input.dispatch* (eventos de entrada reais, não DOM).
// Lê `track.enabled` da track de áudio local para provar o que é transmitido.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

if (!process.argv[2]) {
  console.error('uso: node tests/e2e/ptt.e2e.mjs <pasta do build> [pasta de saída]');
  process.exit(2);
}
const SITE = path.resolve(process.argv[2]);
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : fs.mkdtempSync(path.join(os.tmpdir(), 'velt-ptt-e2e-'));
fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- servidor estático -------------------------------------------------------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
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
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const APP = `http://127.0.0.1:${server.address().port}/`;

// --- Chrome ------------------------------------------------------------------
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
  '--window-size=1280,800',
  'about:blank',
]);
let port;
for (let i = 0; i < 100 && !port; i++) {
  await sleep(100);
  try {
    port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  } catch {}
}
if (!port) throw new Error('Chrome did not start');
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));

let nextId = 0;
const pending = new Map();
const errors = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id !== undefined) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
    else p.resolve(msg.result);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  }
});
const cdp = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};

const KEYS = {
  v: { key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, text: 'v' },
  t: { key: 't', code: 'KeyT', windowsVirtualKeyCode: 84, text: 't' },
  m: { key: 'm', code: 'KeyM', windowsVirtualKeyCode: 77, text: 'm' },
  space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
};
const keyDown = (k, autoRepeat = false) => cdp('Input.dispatchKeyEvent', { type: 'keyDown', autoRepeat, ...KEYS[k] });
const keyUp = (k) => {
  const { text, ...rest } = KEYS[k];
  return cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...rest });
};
const tap = async (k) => {
  await keyDown(k);
  await keyUp(k);
};
const mouse = (type, x, y) =>
  cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });

// --- helpers da página -------------------------------------------------------
const INIT = `(() => {
  const md = navigator.mediaDevices;
  const orig = md.getUserMedia.bind(md);
  window.__streams = [];
  md.getUserMedia = async (c) => { const s = await orig(c); window.__streams.push(s); return s; };
})();`;
const audio = () =>
  evaluate(`(() => {
    const tracks = window.__streams.flatMap((s) => s.getAudioTracks());
    const live = tracks.filter((t) => t.readyState === 'live');
    const cur = live[live.length - 1];
    return { live: live.length, total: tracks.length, enabled: cur ? cur.enabled : null, label: cur ? cur.label : null };
  })()`);
const talk = () =>
  evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => /\\([A-Z0-9\`]+\\)$/.test(x.getAttribute('aria-label') ?? '') && x.hasAttribute('aria-keyshortcuts') && x.querySelector('kbd') && !x.getAttribute('aria-label').includes('(M)') && !x.getAttribute('aria-label').includes('(C)'));
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { label: b.getAttribute('aria-label'), pressed: b.getAttribute('aria-pressed'), disabled: b.getAttribute('aria-disabled'), x: r.x + r.width / 2, y: r.y + r.height / 2, noAr: document.body.innerText.includes('NO AR') };
  })()`);
const clickByLabel = (label) =>
  evaluate(`(() => { const b = document.querySelector('[aria-label=${JSON.stringify(label)}]'); if (!b) return false; b.click(); return true; })()`);
const clickByText = (text) =>
  evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(${JSON.stringify(text)})); if (!b) return false; b.click(); return true; })()`);
const waitFor = async (expr, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await evaluate(expr)) return true;
    await sleep(100);
  }
  return false;
};
const join = async () => {
  await clickByText('Entrar na sala');
  return waitFor(`!!document.querySelector('[role=toolbar]') && window.__streams.length > 0`);
};
const shot = async (name) => {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
};

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass: !!pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail === undefined ? '' : '  ' + JSON.stringify(detail)}`);
};

// --- roteiro -----------------------------------------------------------------
try {
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: INIT });
  await cdp('Page.navigate', { url: APP });
  await waitFor(`document.readyState === 'complete' && !!document.querySelector('form')`);

  // 1. Modo convencional (padrão)
  check('entrar na sala (modo convencional)', await join());
  await sleep(300);
  let a = await audio();
  check('convencional: microfone transmitindo ao entrar', a.enabled === true && a.live === 1, a);
  check('convencional: sem botão de transmitir', (await talk()) === null);
  await tap('m');
  await sleep(150);
  check('convencional: M muta', (await audio()).enabled === false);
  await tap('m');
  await sleep(150);
  check('convencional: M desmuta', (await audio()).enabled === true);

  // 2. Liga o PTT pela barra
  await clickByLabel('Push-to-Talk');
  await sleep(200);
  a = await audio();
  check('PTT ligado: microfone fecha na hora (inativo não transmite)', a.enabled === false, a);
  const pref = await evaluate(`localStorage.getItem('velt.ptt.v1')`);
  check('preferência salva no localStorage', pref === JSON.stringify({ mode: 'ptt', code: 'KeyV' }), pref);
  let t = await talk();
  check('botão de transmitir aparece, ocioso', t && t.pressed === 'false' && /^Segure para falar \(V\)$/.test(t.label), t);

  // 3. Tecla V
  await keyDown('v');
  await sleep(120);
  a = await audio();
  t = await talk();
  check('tecla V pressionada: transmite', a.enabled === true, a);
  check('estado visual: NO AR + aria-pressed', t.pressed === 'true' && t.noAr && t.label.startsWith('Transmitindo'), t);
  await keyDown('v', true); // auto-repeat do teclado
  await keyDown('v', true);
  await keyUp('v');
  await sleep(120);
  check('soltar V (após auto-repeat): para na hora', (await audio()).enabled === false);
  check('estado visual volta a ocioso', (await talk()).pressed === 'false');

  // 4. Tecla presa + perda de foco
  await keyDown('v');
  await sleep(100);
  check('V segura de novo: transmite', (await audio()).enabled === true);
  await evaluate(`window.dispatchEvent(new Event('blur')), true`);
  await sleep(120);
  check('perda de foco da janela com V presa: fecha o microfone', (await audio()).enabled === false);
  await keyUp('v'); // keyup atrasado não reabre
  await sleep(100);
  check('keyup atrasado depois do blur: continua fechado', (await audio()).enabled === false);

  // 5. Mute manual tem prioridade
  await tap('m');
  await sleep(150);
  await keyDown('v');
  await sleep(120);
  a = await audio();
  t = await talk();
  check('mutado + V segura: NÃO transmite', a.enabled === false, a);
  check('estado visual: bloqueado (Mutado, aria-disabled)', t.disabled === 'true' && t.label.startsWith('Microfone mutado'), t);
  await keyUp('v');
  await tap('m'); // desmuta com o PTT solto
  await sleep(150);
  check('regressão: desmutar com o PTT solto NÃO abre o microfone', (await audio()).enabled === false);

  // 6. Mouse: pressiona no botão, arrasta para fora, solta fora
  t = await talk();
  await mouse('mouseMoved', t.x, t.y);
  await mouse('mousePressed', t.x, t.y);
  await sleep(120);
  check('mouse pressionado no botão: transmite', (await audio()).enabled === true);
  await mouse('mouseMoved', 5, 5);
  await sleep(80);
  check('arrastou para fora segurando: continua transmitindo', (await audio()).enabled === true);
  await mouse('mouseReleased', 5, 5);
  await sleep(120);
  check('soltou o mouse FORA do botão: para', (await audio()).enabled === false);

  // 7. Teclado no próprio botão (acessibilidade)
  await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') ?? '').endsWith('(V)')); b.focus(); return document.activeElement === b; })()`);
  await keyDown('space');
  await sleep(120);
  check('Espaço com foco no botão: transmite', (await audio()).enabled === true);
  await keyUp('space');
  await sleep(120);
  check('soltar Espaço: para', (await audio()).enabled === false);
  await keyDown('space');
  await sleep(80);
  await evaluate(`document.activeElement.blur(), true`);
  await sleep(120);
  check('Espaço preso e o botão perde o foco: para', (await audio()).enabled === false);
  await keyUp('space');

  // 8. Telas
  await keyDown('v');
  await sleep(150);
  await shot('ptt-desktop-transmitting');
  await keyUp('v');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
  await sleep(400);
  await shot('ptt-mobile-idle');
  const overflow = await evaluate(`document.documentElement.scrollWidth <= window.innerWidth`);
  check('360 px: sem rolagem horizontal', overflow);
  t = await talk();
  check('360 px: botão de transmitir visível na tela', t && t.x > 0 && t.x < 360, t);
  await keyDown('v');
  await sleep(150);
  await shot('ptt-mobile-transmitting');
  await keyUp('v');
  await cdp('Emulation.clearDeviceMetricsOverride');
  await sleep(300);

  // 9. Troca de dispositivo e configuração da tecla (diálogo Dispositivos)
  await clickByLabel('Escolher dispositivos');
  await waitFor(`!!document.querySelector('[role=dialog]')`);
  await sleep(500);
  const mics = await evaluate(`(() => {
    const label = [...document.querySelectorAll('label')].find((l) => l.htmlFor && document.getElementById(l.htmlFor)?.tagName === 'SELECT' && l.textContent.includes('Microfone'));
    const sel = label && document.getElementById(label.htmlFor);
    return sel ? [...sel.options].map((o) => o.value) : [];
  })()`);
  const before = await audio();
  if (mics.length > 1) {
    await evaluate(`(() => {
      const label = [...document.querySelectorAll('label')].find((l) => l.htmlFor && document.getElementById(l.htmlFor)?.tagName === 'SELECT' && l.textContent.includes('Microfone'));
      const sel = document.getElementById(label.htmlFor);
      const other = [...sel.options].find((o) => o.value !== sel.value);
      sel.value = other.value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return other.value;
    })()`);
    await sleep(800);
    a = await audio();
    check('troca de microfone com o PTT solto: nova track nasce fechada', a.enabled === false && a.label !== before.label, { before, after: a });
    check('troca de microfone: uma única track de áudio viva', a.live === 1, a);
  } else {
    check('troca de microfone (só há 1 microfone falso)', false, { mics });
  }

  // tecla: reservada e depois T
  await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') ?? '').startsWith('Tecla do PTT')); b.focus(); b.click(); return true; })()`);
  await sleep(100);
  await keyDown('space');
  await keyUp('space');
  await sleep(150);
  const reservedMsg = await evaluate(`document.querySelector('[role=dialog] [role=alert]')?.textContent ?? null`);
  check('tecla reservada (Espaço) recusada com mensagem', !!reservedMsg && reservedMsg.includes('reservada'), reservedMsg);
  check('capturar a tecla não transmite', (await audio()).enabled === false);
  await keyDown('t');
  await keyUp('t');
  await sleep(150);
  check('tecla trocada para T e salva', (await evaluate(`localStorage.getItem('velt.ptt.v1')`)) === JSON.stringify({ mode: 'ptt', code: 'KeyT' }));
  await keyDown('escape');
  await keyUp('escape');
  await waitFor(`!document.querySelector('[role=dialog]')`);
  await sleep(200);
  await keyDown('t');
  await sleep(120);
  a = await audio();
  check('nova tecla T transmite (na nova track do microfone)', a.enabled === true && a.live === 1, a);
  await keyUp('t');
  await sleep(100);
  await keyDown('v');
  await sleep(120);
  check('tecla antiga V não transmite mais', (await audio()).enabled === false);
  await keyUp('v');

  // 10. Microfone desconectado (evento 'ended' da track)
  await evaluate(`(() => { const t = window.__streams.flatMap((s) => s.getAudioTracks()).filter((x) => x.readyState === 'live').pop(); t.dispatchEvent(new Event('ended')); return true; })()`);
  await sleep(200);
  t = await talk();
  const sem = await evaluate(`document.body.innerText.includes('SEM MIC')`);
  check('microfone desconectado: estado "indisponível" + SEM MIC', t.label.startsWith('Microfone indisponível') && t.disabled === 'true' && sem, { t, sem });

  // 11. Sair da sala segurando o PTT
  await keyDown('t');
  await sleep(100);
  await clickByLabel('Sair da sala');
  await sleep(300);
  const afterLeave = await evaluate(`({ live: window.__streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === 'live').length, login: !!document.querySelector('form') })`);
  check('sair segurando o PTT: tracks paradas, volta à tela de entrada', afterLeave.live === 0 && afterLeave.login, afterLeave);
  await keyUp('t');

  // 12. Preferência persiste após recarregar; entra já fechado
  await cdp('Page.reload', { ignoreCache: true });
  await waitFor(`document.readyState === 'complete' && !!document.querySelector('form')`);
  await join();
  await sleep(300);
  a = await audio();
  t = await talk();
  check('após recarregar: modo PTT e tecla T mantidos', t && t.label.endsWith('(T)'), t);
  check('após recarregar: entra na sala sem transmitir', a.enabled === false && a.live === 1, a);
  await keyDown('t');
  await sleep(120);
  check('após recarregar: T transmite', (await audio()).enabled === true);
  await keyUp('t');

  // 13. Aba oculta com a tecla presa
  await keyDown('t');
  await sleep(100);
  await evaluate(`(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); return true; })()`);
  await sleep(120);
  check('aba oculta com a tecla presa: fecha o microfone', (await audio()).enabled === false);
  await keyUp('t');
  await evaluate(`(delete document.visibilityState, true)`);

  // 14. Volta ao microfone convencional
  await clickByLabel('Push-to-Talk');
  await sleep(150);
  check('volta ao modo convencional: microfone abre', (await audio()).enabled === true);
  check('modo convencional: botão de transmitir some', (await talk()) === null);

  check('nenhuma exceção não tratada na página', errors.length === 0, errors);
} catch (error) {
  check('roteiro executou até o fim', false, String(error?.stack ?? error));
} finally {
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} passaram (capturas e resultados em ${OUT})`);
  fs.writeFileSync(path.join(OUT, 'ptt-e2e-results.json'), JSON.stringify(results, null, 2));
  ws.close();
  chrome.kill();
  server.close();
  process.exitCode = failed ? 1 : 0;
}
