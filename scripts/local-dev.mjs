// scripts/local-dev.mjs
//
// Sobe o ambiente local completo com um comando: PostgreSQL (docker compose),
// servidor Go e cliente Vite. Ctrl+C encerra servidor e cliente (o banco continua
// rodando; para parar: docker compose down).
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';

// Credenciais so da maquina local (iguais as do docker-compose.yml).
const serverEnv = {
  ...process.env,
  PORT: process.env.PORT ?? '8080',
  DATABASE_URL:
    process.env.DATABASE_URL ?? 'postgres://velt:velt_dev_password@localhost:5432/velt?sslmode=disable',
  JWT_SECRET: process.env.JWT_SECRET ?? 'velt-local-dev-secret-nao-use-em-producao-0123456789',
};
const clientEnv = { ...process.env, VITE_SIGNALING_URL: process.env.VITE_SIGNALING_URL ?? 'ws://localhost:8080' };

console.log('[local:dev] Subindo PostgreSQL (docker compose)...');
const db = spawnSync('docker', ['compose', 'up', '-d', '--wait', 'postgres'], { cwd: root, stdio: 'inherit' });
if (db.status !== 0) {
  console.error('[local:dev] Falha ao subir o banco. O Docker Desktop esta aberto?');
  process.exit(db.status ?? 1);
}

const children = [];
function start(name, cmd, args, cwd, env) {
  const child = spawn(cmd, args, { cwd, env, stdio: 'inherit', shell: isWin && cmd === 'npm' });
  children.push(child);
  child.on('exit', (code) => {
    if (!stopping) {
      console.error(`[local:dev] ${name} terminou (codigo ${code}). Encerrando o resto.`);
      stop(code ?? 1);
    }
  });
}

let stopping = false;
function stop(code = 0) {
  stopping = true;
  for (const c of children) if (c.exitCode === null) c.kill();
  setTimeout(() => process.exit(code), 500);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

console.log('[local:dev] Servidor: http://localhost:8080 | Cliente: http://localhost:5173');
start('servidor', 'go', ['run', './cmd/server'], path.join(root, 'server'), serverEnv);
start('cliente', 'npm', ['run', 'dev'], path.join(root, 'client'), clientEnv);
