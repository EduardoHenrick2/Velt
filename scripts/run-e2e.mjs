// scripts/run-e2e.mjs
//
// Sobe PostgreSQL, servidor Go (porta isolada) e Vite dev server (porta isolada),
// executa a suíte E2E do Playwright e encerra todos os processos filhos ao final.
//
//   npm run test:e2e                                 # tudo em tests/e2e
//   npm run test:e2e -- tests/e2e/velt-core.spec.ts  # só um arquivo (args vão ao Playwright)
//
// Banco: localmente sobe o Postgres do docker-compose.yml. Com CI=true ou
// E2E_SKIP_DB=1 esse passo é pulado e vale o DATABASE_URL do ambiente (no CI o
// Postgres é um service container, na mesma porta 5432).
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';

const apiPort = process.env.E2E_API_PORT ?? '8199';
const webPort = process.env.E2E_WEB_PORT ?? '5199';
const apiUrl = `http://127.0.0.1:${apiPort}`;
const appUrl = `http://localhost:${webPort}`;
const databaseUrl =
  process.env.DATABASE_URL ?? 'postgres://velt:velt_dev_password@localhost:5432/velt?sslmode=disable';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHttp(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Ainda inicializando
    }
    await sleep(300);
  }
  throw new Error(`Timeout aguardando ${url}`);
}

function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (isWin) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      child.kill('SIGTERM');
    } catch {
      // Ja encerrado
    }
  }
}

const skipDb = process.env.CI === 'true' || process.env.E2E_SKIP_DB === '1';
if (skipDb) {
  console.log('[test:e2e] CI/E2E_SKIP_DB: usando o PostgreSQL de DATABASE_URL (sem docker compose).');
} else {
  console.log('[test:e2e] Garantindo PostgreSQL (docker compose)...');
  const db = spawnSync('docker', ['compose', 'up', '-d', '--wait', 'postgres'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (db.status !== 0) {
    console.error('[test:e2e] Falha ao subir PostgreSQL. Verifique o Docker Desktop.');
    process.exit(db.status ?? 1);
  }
}

const serverEnv = {
  ...process.env,
  PORT: apiPort,
  DATABASE_URL: databaseUrl,
  JWT_SECRET: process.env.JWT_SECRET ?? 'velt-e2e-test-secret-nao-use-em-producao-0123456789',
  APP_URL: appUrl,
  AUTH_RATE: '0',
  INVITE_RATE: '0',
  CHANNEL_MESSAGE_RATE: '0',
  // Limites por conta/e-mail (T31): a suíte cria contas e servidores em sequência.
  LOGIN_EMAIL_RATE: '0',
  SERVER_CREATE_RATE: '0',
  SERVER_EDIT_RATE: '0',
  INVITE_ACCEPT_RATE: '0',
  AVATAR_RATE: '0',
};

const clientEnv = {
  ...process.env,
  VITE_SIGNALING_URL: `ws://localhost:${apiPort}`,
};

const children = [];
const logs = [];
function startService(name, cmd, args, cwd, env) {
  const child = spawn(cmd, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const record = (stream, chunk) => {
    const line = `[${name}:${stream}] ${chunk}`;
    logs.push(line);
    if (logs.length > 80) logs.shift();
    if (process.env.E2E_VERBOSE) process.stdout.write(line);
  };
  child.stdout.on('data', (chunk) => record('out', chunk));
  child.stderr.on('data', (chunk) => record('err', chunk));
  children.push(child);
  return child;
}

const cleanup = () => {
  for (const child of children) killTree(child);
};
process.on('SIGINT', () => {
  cleanup();
  process.exit(130);
});
process.on('SIGTERM', () => {
  cleanup();
  process.exit(143);
});

let exitCode = 1;
try {
  console.log(`[test:e2e] Subindo servidor Go (${apiUrl}) e cliente Vite (${appUrl})...`);
  startService('server', 'go', ['run', './cmd/server'], path.join(root, 'server'), serverEnv);
  const viteBin = path.join(root, 'client', 'node_modules', 'vite', 'bin', 'vite.js');
  startService(
    'client',
    process.execPath,
    [viteBin, '--port', webPort, '--strictPort', '--host', 'localhost', '--bypass-lock'],
    path.join(root, 'client'),
    clientEnv,
  );

  await waitForHttp(`${apiUrl}/health`);
  await waitForHttp(`${appUrl}/`);
  console.log('[test:e2e] Serviços prontos. Executando Playwright...');

  const pwCli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
  const extraArgs = process.argv.slice(2);
  const pw = spawnSync(process.execPath, [pwCli, 'test', ...extraArgs], {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      E2E_APP_URL: appUrl,
      E2E_API_URL: apiUrl,
    },
  });
  exitCode = pw.status ?? 1;
} catch (err) {
  console.error('[test:e2e] Erro:', err);
  if (logs.length > 0) {
    console.error('[test:e2e] Últimos logs dos serviços:\n' + logs.join(''));
  }
  exitCode = 1;
} finally {
  cleanup();
}

process.exit(exitCode);
