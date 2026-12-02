// client/tests/e2e/channelChat.e2e.mjs
//
// Chat dos canais de texto de ponta a ponta, contra o servidor Go e o PostgreSQL
// REAIS (não um substituto): dois usuários em contextos isolados do Chrome
// headless, digitando de verdade (Input.insertText + Enter). Não roda no
// `npm run test:unit`.
//
// Cobre: histórico, scroll infinito e âncora de scroll, tempo real entre
// usuários, Markdown e sua segurança, "digitando...", scroll automático x
// leitura, erro de envio com "Tentar de novo" e ressincronização depois de uma
// queda do WebSocket.
//
// Pré-requisitos (na raiz do projeto):
//   docker compose up -d postgres
//   server: DATABASE_URL=... JWT_SECRET=<32+ caracteres> CHANNEL_MESSAGE_RATE=0 AUTH_RATE=0 PORT=8197 go run ./cmd/server
//   client: VITE_SIGNALING_URL=ws://localhost:8197 npx vite --port 5197
//     (CHANNEL_MESSAGE_RATE=0 e AUTH_RATE=0 desligam os limites: o teste cria
//      centenas de mensagens e contas de uma vez)
//
// Uso (na pasta client/):
//   node tests/e2e/channelChat.e2e.mjs [pasta de saída das capturas]
// Variáveis: APP_URL (http://localhost:5197), API_URL (http://localhost:8197),
// CHROME_PATH, PG_CONTAINER (velt-postgres).
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5197';
const API = process.env.API_URL ?? 'http://localhost:8197';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PG_CONTAINER = process.env.PG_CONTAINER ?? 'velt-postgres';
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : fs.mkdtempSync(path.join(os.tmpdir(), 'velt-channel-chat-e2e-'));
fs.mkdirSync(OUT, { recursive: true });
const SEEDED = 120; // 50 + 50 + 20: três páginas de histórico

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const ts = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
const failures = [];
let checks = 0;
function check(name, ok, detail = '') {
  checks += 1;
  if (!ok) failures.push(`${name} ${detail}`);
  console.log(`${ok ? 'OK  ' : 'FAIL'} [${ts()}] ${name}${!ok && detail ? ` -> ${detail}` : ''}`);
}

// ---------------------------------------------------------------------------
// Dados: contas, servidor e histórico, pela API real
// ---------------------------------------------------------------------------
async function api(method, route, token, body) {
  const res = await fetch(`${API}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${route}: ${res.status} ${JSON.stringify(json)}`);
  return json;
}
const suffix = () => Math.random().toString(16).slice(2, 10);
async function register(prefix) {
  const name = `${prefix}_${suffix()}`;
  const out = await api('POST', '/api/auth/register', null, { username: name, email: `${name}@example.com`, password: 'senha-forte-1' });
  return { token: out.token, user: out.user };
}

// ---------------------------------------------------------------------------
// Chrome + CDP
// ---------------------------------------------------------------------------
const profile = fs.mkdtempSync(path.join(OUT, 'chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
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
  } catch {
    /* ainda subindo */
  }
}
if (!devPort) throw new Error('Chrome não iniciou');
const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${devPort}/json/version`)).json();
const ws = new WebSocket(webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let nextId = 0;
const waiting = new Map();
const exceptions = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id !== undefined) {
    const p = waiting.get(msg.id);
    waiting.delete(msg.id);
    if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
    else p.resolve(msg.result);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    exceptions.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  }
});
const cdp = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

// Registra os WebSockets da página e permite "derrubar a rede" do chat: com
// __blockWs ligado, abrir um /ws/chat falha (o ChatSocket cai no backoff).
const HOOK_WEBSOCKET = `(() => {
  const Native = window.WebSocket;
  window.__sockets = [];
  window.__blockWs = false;
  function Hooked(url, protocols) {
    if (window.__blockWs && String(url).includes('/ws/chat')) throw new Error('blocked by e2e');
    const socket = protocols === undefined ? new Native(url) : new Native(url, protocols);
    window.__sockets.push(socket);
    return socket;
  }
  Hooked.prototype = Native.prototype;
  Object.assign(Hooked, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  window.WebSocket = Hooked;
})()`;

async function openUser(name, account, serverId, channelId) {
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
  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK_WEBSOCKET });
  const page = { name, send, evaluate };
  // A sessão fica no localStorage da origem do app: entra sem passar pelo formulário.
  await send('Page.navigate', { url: `${APP}/login` });
  await waitUntil(page, `document.readyState === 'complete'`, 10_000);
  await evaluate(`localStorage.setItem('velt.session.v1', ${JSON.stringify(JSON.stringify({ token: account.token, user: account.user }))})`);
  await send('Page.navigate', { url: `${APP}/app/${serverId}/${channelId}` });
  return page;
}

async function waitUntil(page, expression, ms = 5_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await page.evaluate(expression)) return true;
    } catch {
      /* a página pode estar navegando */
    }
    await sleep(80);
  }
  return false;
}

const LOG = `document.querySelector('[role="log"]')`;
const items = (page) => page.evaluate(`${LOG}.querySelectorAll('li').length`);
const texts = (page) => page.evaluate(`[...${LOG}.querySelectorAll('li')].map((li) => li.textContent)`);
const countOf = (page, needle) => page.evaluate(`[...${LOG}.querySelectorAll('li')].filter((li) => li.textContent.includes(${JSON.stringify(needle)})).length`);
const metrics = (page) => page.evaluate(`(() => { const e = ${LOG}; return { top: e.scrollTop, height: e.scrollHeight, client: e.clientHeight, gap: e.scrollHeight - e.scrollTop - e.clientHeight }; })()`);

async function type(page, text, { enter = true } = {}) {
  await page.evaluate(`document.querySelector('textarea').focus()`);
  await page.send('Input.insertText', { text });
  if (enter) {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  }
}
const screenshot = async (page, file) =>
  fs.writeFileSync(path.join(OUT, file), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

async function main() {
  // ---- Dados ----------------------------------------------------------------
  const ana = await register('ana');
  const bia = await register('bia');
  const { server } = await api('POST', '/api/servers', ana.token, { name: `e2e-chat-${suffix()}` });
  const text = server.channels.find((c) => c.type === 'text');
  // Bia entra como membro. Não há API de entrada sem convite, então vai direto no banco.
  execFileSync('docker', [
    'exec', PG_CONTAINER, 'psql', '-U', 'velt', '-d', 'velt', '-v', 'ON_ERROR_STOP=1', '-c',
    `INSERT INTO server_members (server_id, user_id, role) VALUES ('${server.id}', '${bia.user.id}', 'member')`,
  ], { stdio: 'pipe' });
  for (let i = 1; i <= SEEDED; i++) await api('POST', `/api/channels/${text.id}/messages`, ana.token, { content: `msg ${i}` });
  console.log(`seed: ${SEEDED} mensagens em #${text.name} (${text.id}); screenshots em ${OUT}`);

  // ---- Ana abre o canal: última página, no fim -------------------------------
  const A = await openUser('ana', ana, server.id, text.id);
  check('Ana: o histórico aparece', await waitUntil(A, `document.querySelectorAll('[role="log"] li').length > 0`, 15_000));
  await sleep(500);
  check('Ana: carrega só a página mais recente (50)', (await items(A)) === 50, `itens=${await items(A)}`);
  const all = await texts(A);
  check('Ana: da mais antiga (msg 71) à mais recente (msg 120)', all[0].includes('msg 71') && all.at(-1).includes(`msg ${SEEDED}`), `${all[0]} / ${all.at(-1)}`);
  check('Ana: abre rolada até a última mensagem', (await metrics(A)).gap <= 2, JSON.stringify(await metrics(A)));
  check('Ana: o log tem o nome do canal', await A.evaluate(`${LOG}.getAttribute('aria-label') === ${JSON.stringify(`Mensagens de #${text.name}`)}`));
  check('Ana: cada mensagem mostra nome e horário relativo', await A.evaluate(`(() => { const li = ${LOG}.querySelector('li'); return li.textContent.includes(${JSON.stringify(ana.user.username)}) && /agora mesmo|há \\d+ minuto/.test(li.textContent); })()`));
  check('Ana: linhas fora da tela não são pintadas (content-visibility)', await A.evaluate(`getComputedStyle(${LOG}.querySelector('li')).contentVisibility === 'auto'`));

  // ---- Scroll infinito, sem pular --------------------------------------------
  await A.evaluate(`${LOG}.scrollTop = 40`); // dispara o carregamento no topo
  check('Ana: rolar para cima carrega a página anterior (100)', await waitUntil(A, `document.querySelectorAll('[role="log"] li').length === 100`, 8_000), `itens=${await items(A)}`);
  await sleep(300);
  const anchor = await A.evaluate(`(() => {
    const e = ${LOG};
    const li = [...e.querySelectorAll('li')].find((x) => x.textContent.includes('msg 71'));
    const top = li.getBoundingClientRect().top - e.getBoundingClientRect().top;
    return { top, scrollTop: e.scrollTop, clientHeight: e.clientHeight };
  })()`);
  check('Ana: a mensagem que ela via (msg 71) continua à vista, sem salto', anchor.scrollTop > 0 && anchor.top >= -5 && anchor.top <= anchor.clientHeight, JSON.stringify(anchor));
  await A.evaluate(`${LOG}.scrollTop = 0`);
  check('Ana: chegando ao topo carrega o resto (120)', await waitUntil(A, `document.querySelectorAll('[role="log"] li').length === ${SEEDED}`, 8_000), `itens=${await items(A)}`);
  check('Ana: sem mais histórico aparece o início do canal', await waitUntil(A, `${LOG}.textContent.includes('Início de #${text.name}')`, 3_000));
  const ordered = await texts(A);
  check('Ana: nenhuma mensagem repetida nem fora de ordem', ordered.every((t, i) => t.includes(`msg ${i + 1}`)), ordered.find((t, i) => !t.includes(`msg ${i + 1}`)));
  await A.evaluate(`${LOG}.scrollTop = ${LOG}.scrollHeight`);

  // ---- Bia entra; tempo real --------------------------------------------------
  const B = await openUser('bia', bia, server.id, text.id);
  check('Bia: o histórico aparece', await waitUntil(B, `document.querySelectorAll('[role="log"] li').length > 0`, 15_000));
  await sleep(800); // a assinatura WebSocket confirma e ressincroniza

  await type(A, 'Olá **mundo**, isto é *itálico* e `código`');
  check('Bia recebe a mensagem da Ana em tempo real', await waitUntil(B, `${LOG}.textContent.includes('Olá mundo')`, 4_000));
  check('Markdown: negrito, itálico e código viram elementos', await B.evaluate(`(() => {
    const li = [...${LOG}.querySelectorAll('li')].find((x) => x.textContent.includes('Olá mundo'));
    return !!li.querySelector('strong')?.textContent === true && li.querySelector('strong').textContent === 'mundo'
      && li.querySelector('em')?.textContent === 'itálico' && li.querySelector('code')?.textContent === 'código';
  })()`));
  check('Ana vê a própria mensagem uma vez só (sem duplicar com o eco)', await waitUntil(A, `[...${LOG}.querySelectorAll('li')].filter((x) => x.textContent.includes('Olá mundo')).length === 1`, 3_000) && (await countOf(A, 'Olá mundo')) === 1);
  check('Ana: a mensagem enviada deixa de ser pendente', await waitUntil(A, `!${LOG}.textContent.includes('Enviando')`, 3_000));
  check('Ana: o campo esvazia depois de enviar', await A.evaluate(`document.querySelector('textarea').value === ''`));
  check('Ana: ficou no fim depois de enviar', (await metrics(A)).gap <= 2);

  // ---- Segurança do Markdown ---------------------------------------------------
  await type(A, '<img src=x onerror="window.__xss=1"> <script>window.__xss=2</script> [clique](javascript:window.__xss=3) ![img](http://x/y.png) # titulo');
  check('Bia recebe o texto perigoso', await waitUntil(B, `${LOG}.textContent.includes('clique')`, 4_000));
  await sleep(300);
  const danger = await B.evaluate(`({
    xss: window.__xss ?? null,
    imgs: ${LOG}.querySelectorAll('img').length,
    scripts: ${LOG}.querySelectorAll('script').length,
    jsLinks: ${LOG}.querySelectorAll('a[href^="javascript:" i]').length,
    headings: ${LOG}.querySelectorAll('h1,h2,h3').length,
    showsRawHtml: ${LOG}.textContent.includes('<img src=x'),
  })`);
  check('HTML cru aparece como texto, sem executar nem virar elemento', danger.xss === null && danger.scripts === 0 && danger.showsRawHtml, JSON.stringify(danger));
  check('Links javascript:, imagens e títulos são derrubados', danger.jsLinks === 0 && danger.imgs === 0 && danger.headings === 0, JSON.stringify(danger));

  // ---- Auto-scroll x leitura -----------------------------------------------------
  const before = await metrics(B);
  check('Bia (no fim) continua no fim ao receber', before.gap <= 2, JSON.stringify(before));
  await B.evaluate(`${LOG}.scrollTop = 600`);
  await sleep(500); // o scroll para cima pode carregar histórico antigo; espera assentar
  const reading = await B.evaluate(`${LOG}.scrollTop`);
  await type(A, 'mensagem enquanto Bia lê lá em cima');
  check('Bia recebe a mensagem mesmo lendo mais acima', await waitUntil(B, `${LOG}.textContent.includes('enquanto Bia lê')`, 4_000));
  await sleep(300);
  const afterRead = await B.evaluate(`${LOG}.scrollTop`);
  check('Bia lendo mais acima NÃO é puxada para o fim', Math.abs(afterRead - reading) <= 2 && (await metrics(B)).gap > 80, `antes=${reading} depois=${afterRead}`);
  check('Aparece o botão de novas mensagens', await B.evaluate(`[...document.querySelectorAll('button')].some((b) => /nova mensagem|novas mensagens/.test(b.textContent))`));
  await screenshot(B, 'bia-lendo-acima.png');
  await B.evaluate(`[...document.querySelectorAll('button')].find((b) => /nova mensagem|novas mensagens/.test(b.textContent)).click()`);
  check('Clicar no botão leva ao fim', await waitUntil(B, `(() => { const e = ${LOG}; return e.scrollHeight - e.scrollTop - e.clientHeight <= 2; })()`, 3_000));
  check('O botão some no fim', await waitUntil(B, `![...document.querySelectorAll('button')].some((b) => /nova mensagem|novas mensagens|Ir para o fim/.test(b.textContent))`, 2_000));

  // ---- Digitando... -----------------------------------------------------------------
  await type(A, 'rascunho que ninguém enviou', { enter: false });
  check('Bia vê "digitando..." da Ana', await waitUntil(B, `[...document.querySelectorAll('[aria-live="polite"]')].some((e) => e.textContent.includes('${ana.user.username} está digitando'))`, 3_000));
  await A.evaluate(`(() => { const t = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await type(A, 'enviada de verdade');
  check('"digitando..." some quando a mensagem chega', await waitUntil(B, `![...document.querySelectorAll('[aria-live="polite"]')].some((e) => e.textContent.includes('digitando'))`, 3_000));

  // ---- Shift+Enter não envia ---------------------------------------------------------
  await A.evaluate(`document.querySelector('textarea').focus()`);
  await A.send('Input.insertText', { text: 'linha 1' });
  await A.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8, text: '\r' });
  await A.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8 });
  await sleep(300);
  check('Shift+Enter não envia', (await countOf(B, 'linha 1')) === 0 && (await A.evaluate(`document.querySelector('textarea').value.startsWith('linha 1')`)));
  await A.evaluate(`(() => { const t = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);

  // ---- Erro de envio: toast e "Tentar de novo" ---------------------------------------
  await A.evaluate(`(() => {
    const original = window.fetch.bind(window);
    window.__failNext = true;
    window.fetch = (input, init) => {
      if (window.__failNext && init && init.method === 'POST' && String(input).includes('/messages')) {
        window.__failNext = false;
        return Promise.reject(new TypeError('falha simulada'));
      }
      return original(input, init);
    };
  })()`);
  await type(A, 'esta falha na primeira vez');
  check('Falha de envio mostra o aviso (toast)', await waitUntil(A, `[...document.querySelectorAll('[role="alert"]')].some((e) => e.textContent.includes('Não foi possível'))`, 4_000));
  check('A mensagem fica marcada como não enviada, com retry', await A.evaluate(`${LOG}.textContent.includes('NÃO ENVIADA') && [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Tentar de novo'))`));
  check('Bia não recebeu a que falhou', (await countOf(B, 'esta falha na primeira vez')) === 0);
  await screenshot(A, 'ana-erro-de-envio.png');
  await A.evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Tentar de novo')).click()`);
  check('"Tentar de novo" entrega a mensagem para a Bia', await waitUntil(B, `${LOG}.textContent.includes('esta falha na primeira vez')`, 4_000));
  check('Na Ana a mensagem deixa de ser pendente, uma vez só', await waitUntil(A, `!${LOG}.textContent.includes('NÃO ENVIADA')`, 3_000) && (await countOf(A, 'esta falha na primeira vez')) === 1);

  // ---- Queda do WebSocket e ressincronização -------------------------------------------
  await A.evaluate(`window.__blockWs = true; window.__sockets.filter((s) => s.url.includes('/ws/chat')).forEach((s) => s.close())`);
  check('Ana vê o aviso de reconexão', await waitUntil(A, `document.body.textContent.includes('Reconectando')`, 4_000));
  // Enquanto Ana está sem tempo real, Bia envia duas mensagens.
  await type(B, 'enviada durante a queda 1');
  await type(B, 'enviada durante a queda 2');
  await waitUntil(B, `${LOG}.textContent.includes('queda 2')`, 3_000);
  await sleep(1_500);
  check('Sem tempo real, Ana ainda não tem as mensagens', (await countOf(A, 'durante a queda')) === 0);
  await A.evaluate(`window.__blockWs = false`);
  check('Ao reconectar, Ana recebe o que perdeu (ressincronização)', await waitUntil(A, `${LOG}.textContent.includes('queda 1') && ${LOG}.textContent.includes('queda 2')`, 15_000));
  check('O aviso de reconexão some', await waitUntil(A, `!document.body.textContent.includes('Reconectando')`, 3_000));
  check('E o tempo real volta a funcionar', await (async () => { await type(B, 'depois da volta'); return waitUntil(A, `${LOG}.textContent.includes('depois da volta')`, 4_000); })());
  check('Nada repetido depois da ressincronização', (await countOf(A, 'queda 1')) === 1 && (await countOf(A, 'queda 2')) === 1);

  await screenshot(A, 'ana-final.png');
  await screenshot(B, 'bia-final.png');
  check('Nenhuma exceção não tratada nas páginas', exceptions.length === 0, exceptions.join(' | '));
}

try {
  await main();
} catch (error) {
  failures.push(`erro inesperado: ${error.stack ?? error}`);
  console.error(error);
} finally {
  try {
    ws.close();
  } catch {
    /* já fechado */
  }
  chrome.kill();
}
console.log(`\n${checks - failures.length}/${checks} verificações passaram`);
if (failures.length > 0) {
  console.log(`\nFalhas:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
