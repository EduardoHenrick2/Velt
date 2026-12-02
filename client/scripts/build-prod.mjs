// client/scripts/build-prod.mjs
//
// Gera o instalador do Velt (Tauri) apontando para o servidor de produção.
// O Tauri roda `npm run build` (tsc + vite) via beforeBuildCommand, então o
// bundle é gerado uma única vez, já com VITE_SIGNALING_URL embutida.
//
// Prioridade da URL: variável de ambiente > client/.env.production > padrão abaixo.
// O endereço não leva o caminho /ws (o cliente o acrescenta).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const DEFAULT_URL = 'wss://velt-imgr.onrender.com';

function urlFromEnvFile() {
  if (!existsSync('.env.production')) return undefined;
  const match = readFileSync('.env.production', 'utf8').match(/^\s*VITE_SIGNALING_URL\s*=\s*(\S+)\s*$/m);
  return match?.[1];
}

const url = process.env.VITE_SIGNALING_URL?.trim() || urlFromEnvFile() || DEFAULT_URL;

if (!/^wss:\/\/[^/\s]+\/?$/.test(url)) {
  console.error(`VITE_SIGNALING_URL inválida: "${url}". Use wss://host (sem caminho; o cliente acrescenta /ws).`);
  process.exit(1);
}

console.log(`[build:prod] Servidor de sinalização: ${url}`);
const result = spawnSync('npm', ['run', 'tauri', '--', 'build', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, VITE_SIGNALING_URL: url },
});
process.exit(result.status ?? 1);