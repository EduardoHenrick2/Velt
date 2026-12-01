// client/tests/e2e/audioTest.e2e.mjs
//
// Teste de ponta a ponta do teste de áudio do lobby num Chrome headless real, via CDP.
// Não roda no `npm run test:unit` (precisa de Chrome e de um build).
//
// Uso (na pasta client/):
//   VITE_SIGNALING_URL=ws://127.0.0.1:9 npx vite build --outDir <build>
//   node tests/e2e/audioTest.e2e.mjs <build> [pasta de saída]
// CHROME_PATH aponta outro Chrome/Edge (padrão: Chrome no Windows).
//
// Usa os dispositivos falsos do Chrome (--use-fake-device-for-media-stream: o
// microfone falso emite um bipe periódico). Os cliques usam userGesture, como
// um clique real (necessário para o som de teste tocar).
// Cenários forçados por sessionStorage['e2e.mode'] antes do carregamento:
//   'deny'   -> getUserMedia rejeita com NotAllowedError (permissão negada)
//   'nosink' -> remove HTMLMediaElement.prototype.setSinkId (navegador sem seleção de saída)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

if (!process.argv[2]) {
  console.error('uso: node tests/e2e/audioTest.e2e.mjs <pasta do build> [pasta de saída]');
  process.exit(2);
}
const SITE = path.resolve(process.argv[2]);
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : fs.mkdtempSync(path.join(os.tmpdir(), 'velt-audiotest-e2e-'));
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
  '--window-size=1280,900',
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
const evaluate = async (expression, userGesture = false) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};

// --- helpers da página -------------------------------------------------------
const INIT = `(() => {
  const mode = sessionStorage.getItem('e2e.mode') || '';
  const md = navigator.mediaDevices;
  const orig = md.getUserMedia.bind(md);
  window.__gum = [];
  md.getUserMedia = async (c) => {
    if (mode === 'deny') throw new DOMException('Permission denied', 'NotAllowedError');
    const s = await orig(c);
    window.__gum.push({ c: JSON.parse(JSON.stringify(c)), s });
    return s;
  };
  window.__sinks = [];
  if (mode === 'nosink') {
    delete HTMLMediaElement.prototype.setSinkId;
  } else if (HTMLMediaElement.prototype.setSinkId) {
    const ss = HTMLMediaElement.prototype.setSinkId;
    HTMLMediaElement.prototype.setSinkId = function (id) { window.__sinks.push(id); return ss.call(this, id); };
  }
  const AC = window.AudioContext;
  window.__ctx = [];
  window.AudioContext = class extends AC { constructor(...a) { super(...a); window.__ctx.push(this); } };
})();`;

const text = () => evaluate(`document.body.innerText`);
const hasText = (t) => evaluate(`document.body.innerText.includes(${JSON.stringify(t)})`);
const clickByText = (t) =>
  evaluate(
    `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(${JSON.stringify(t)})); if (!b) return false; b.click(); return true; })()`,
    true,
  );
const waitFor = async (expr, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await evaluate(expr)) return true;
    await sleep(100);
  }
  return false;
};
const waitText = (t, ms) => waitFor(`document.body.innerText.includes(${JSON.stringify(t)})`, ms);
const meter = () =>
  evaluate(`(() => { const m = document.querySelector('[role=meter]'); return m ? { now: Number(m.getAttribute('aria-valuenow')), text: m.getAttribute('aria-valuetext') } : null; })()`);
const meterRunning = `document.querySelector('[role=meter]')?.getAttribute('aria-valuetext') !== 'Microfone parado'`;
/** Tracks de áudio pedidas só pelo teste (video: false). */
const testTracks = () =>
  evaluate(`window.__gum.filter((g) => g.c.video === false).flatMap((g) => g.s.getAudioTracks()).map((t) => ({ id: t.getSettings().deviceId, state: t.readyState }))`);
const liveAudio = () =>
  evaluate(`window.__gum.flatMap((g) => g.s.getAudioTracks()).filter((t) => t.readyState === 'live').length`);
const micSelect = () =>
  evaluate(`(() => { const s = document.querySelectorAll('[role=dialog] select')[0]; return s ? { value: s.value, options: [...s.options].map((o) => ({ value: o.value, label: o.textContent })) } : null; })()`);
const outputSelect = () =>
  evaluate(`(() => { const s = document.querySelectorAll('[role=dialog] select')[1]; return s ? { value: s.value, disabled: s.disabled, options: [...s.options].map((o) => ({ value: o.value, label: o.textContent })) } : null; })()`);
/** Escolhe uma opção do N-ésimo <select> do modal como o usuário faria (dispara o onChange do React). */
const chooseSelect = (index, value) =>
  evaluate(
    `(() => { const s = document.querySelectorAll('[role=dialog] select')[${index}]; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
    true,
  );
const chooseMic = (value) => chooseSelect(0, value);
const shot = async (name) => {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
};
const load = async (mode) => {
  await evaluate(`(sessionStorage.setItem('e2e.mode', ${JSON.stringify(mode)}), true)`);
  await cdp('Page.reload', { ignoreCache: true });
  await sleep(300);
  return waitFor(`document.readyState === 'complete' && !!document.querySelector('form')`);
};
const openTest = async () => {
  await clickByText('Testar microfone e som');
  return waitFor(`!!document.querySelector('[role=dialog]')`);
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
  await evaluate(`(sessionStorage.removeItem('e2e.mode'), true)`);

  // 1. Abre pelo lobby e o microfone começa sozinho
  check('lobby mostra o botão do teste', await hasText('Testar microfone e som'));
  check('abre o modal do teste', await openTest());
  check('microfone do teste abre (medidor ativo)', await waitFor(meterRunning));
  const firstReq = await evaluate(`window.__gum[0]?.c`);
  check(
    'teste pede só áudio, com o processamento da chamada',
    firstReq && firstReq.video === false && firstReq.audio.echoCancellation === true && firstReq.audio.autoGainControl === true,
    firstReq,
  );

  // 2. Microfone funcionando: medidor, captação e diagnóstico
  let maxDb = -60;
  let sawPickup = false;
  for (let i = 0; i < 40; i++) {
    const m = await meter();
    if (m) maxDb = Math.max(maxDb, m.now);
    if (await hasText('Captando voz')) sawPickup = true;
    await sleep(100);
  }
  check('medidor sobe com o sinal do microfone falso', maxDb > -50, { maxDb });
  check('indicador "Captando voz" acende', sawPickup);
  check('diagnóstico: "Microfone funcionando"', await waitText('Microfone funcionando', 6000));
  await shot('01-mic-ok');

  // 3. Troca de microfone
  const sel = await micSelect();
  check('lista de microfones carregada com nomes', sel && sel.options.length >= 2 && sel.options.every((o) => o.label), sel);
  const other = sel?.options.find((o) => o.value !== sel.value);
  if (other) {
    const before = (await testTracks()).length;
    await chooseMic(other.value);
    await waitFor(`window.__gum.filter((g) => g.c.video === false).length > ${before}`);
    await sleep(400);
    const tracks = await testTracks();
    const last = await evaluate(`window.__gum[window.__gum.length - 1].c.audio.deviceId`);
    check('troca: novo pedido com deviceId exato', last && last.exact === other.value, last);
    check('troca: microfone anterior foi fechado', tracks.slice(0, -1).every((t) => t.state === 'ended'), tracks);
    check('troca: só uma track de áudio viva', (await liveAudio()) === 1);
    check('troca: teste volta a medir', await waitFor(meterRunning));
  }

  // 4. Saída de áudio: escolhe uma saída que não é a padrão e toca nela
  const outList = await outputSelect();
  check('seletor de saída presente (Chrome tem setSinkId)', outList !== null && outList.options.length > 0, outList);
  const outChoice = outList?.options.find((o) => o.value !== outList.value);
  if (outChoice) await chooseSelect(1, outChoice.value);
  const out = await outputSelect();
  check('clicar em "Tocar som de teste"', await clickByText('Tocar som de teste'));
  check('som tocando ("Tocando em ...")', await waitText('Tocando em', 3000));
  await shot('02-tone-playing');
  check('fim do som pergunta se o usuário ouviu', await waitText('Você ouviu?', 4000));
  check('reprodução confirmada por nível', await hasText('Som reproduzido em'));
  if (outChoice) {
    const sinks = await evaluate(`window.__sinks`);
    check('saída escolhida fica selecionada', out?.value === outChoice.value, out?.value);
    check('som direcionado à saída escolhida (setSinkId)', sinks.includes(outChoice.value), sinks);
    check('texto mostra a saída escolhida', await hasText(`Som reproduzido em ${outChoice.label}`));
  }
  await clickByText('Sim, ouvi');
  check('confirmação do usuário: "Saída de áudio funcionando"', await waitText('Saída de áudio funcionando', 2000));
  await shot('03-tone-heard');

  // 5. Microfone desconectado (o navegador dispara 'ended' na track)
  await evaluate(
    `(() => { const t = window.__gum.filter((g) => g.c.video === false).flatMap((g) => g.s.getAudioTracks()).find((x) => x.readyState === 'live'); t.stop(); t.dispatchEvent(new Event('ended')); return true; })()`,
  );
  check('desconexão: "Microfone desconectado"', await waitText('Microfone desconectado', 2000));
  check('desconexão: nenhuma track do teste viva', (await liveAudio()) === 0);
  await shot('04-mic-disconnected');
  await clickByText('Tentar de novo');
  check('tentar de novo reabre o microfone', await waitFor(meterRunning));

  // 6. Fechar libera tudo
  await clickByText('Concluir');
  check('modal fecha', await waitFor(`!document.querySelector('[role=dialog]')`));
  await sleep(500);
  check('ao fechar: nenhuma track de áudio viva', (await liveAudio()) === 0);
  const ctx = await evaluate(`window.__ctx.map((c) => c.state)`);
  check('ao fechar: todos os AudioContexts do teste fechados', ctx.length > 0 && ctx.every((s) => s === 'closed'), ctx);

  // 7. A chamada usa o microfone escolhido no teste
  const chosen = other?.value;
  await clickByText('Entrar na sala');
  check('entra na sala', await waitFor(`!!document.querySelector('[role=toolbar]')`, 10000));
  const callReq = await evaluate(`window.__gum[window.__gum.length - 1].c`);
  check('chamada pede câmera e microfone', callReq.video !== false && !!callReq.audio, callReq);
  if (chosen) {
    check('chamada prefere o microfone escolhido no teste (ideal)', callReq.audio.deviceId?.ideal === chosen, callReq.audio);
    const used = await evaluate(`window.__gum[window.__gum.length - 1].s.getAudioTracks()[0].getSettings().deviceId`);
    check('chamada abriu o microfone escolhido', used === chosen, { used, chosen });
  }
  check('chamada: só a track da chamada viva', (await liveAudio()) === 1);
  check('modal do teste não aparece na sala', !(await evaluate(`!!document.querySelector('[role=dialog]')`)));
  await shot('05-in-call');

  // 8. Permissão negada
  check('recarrega com permissão negada', await load('deny'));
  await openTest();
  check('permissão negada: mensagem com orientação', await waitText('Acesso ao microfone negado', 3000));
  check('permissão negada: botão "Tentar de novo"', await hasText('Tentar de novo'));
  await shot('06-permission-denied');

  // 9. Navegador sem seleção de saída
  check('recarrega sem setSinkId', await load('nosink'));
  await openTest();
  check('sem setSinkId: aviso de saída padrão', await waitText('não permite escolher a saída', 3000));
  check('sem setSinkId: sem seletor de saída', (await outputSelect()) === null);
  await clickByText('Tocar som de teste');
  check('sem setSinkId: som toca no padrão e pergunta', await waitText('Você ouviu?', 5000));
  await shot('07-no-sink');
  await clickByText('Concluir');
  await sleep(500);
  check('sem setSinkId: fechar libera o microfone', (await liveAudio()) === 0);

  check('nenhuma exceção não tratada na página', errors.length === 0, errors);
} catch (error) {
  check('roteiro executou até o fim', false, String(error?.stack ?? error));
  try {
    console.log(await text());
  } catch {}
} finally {
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} passaram (capturas e resultados em ${OUT})`);
  fs.writeFileSync(path.join(OUT, 'audioTest-e2e-results.json'), JSON.stringify(results, null, 2));
  ws.close();
  chrome.kill();
  server.close();
  process.exitCode = failed ? 1 : 0;
}
