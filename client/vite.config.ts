import { fileURLToPath, URL } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * O endereço do servidor de sinalização entra no bundle na hora do build
 * (e fica fixo no app desktop). Um build de produção sem ele conectaria em
 * localhost sem avisar ninguém, então o build falha. Ver client/.env.example.
 */
function checkSignalingUrl(mode: string, root: string): void {
  // loadEnv lê .env, .env.[mode] e também as variáveis VITE_* já exportadas no shell/CI.
  const value = loadEnv(mode, root, 'VITE_').VITE_SIGNALING_URL?.trim();
  if (!value) {
    if (mode === 'production') {
      throw new Error(
        'VITE_SIGNALING_URL não definida. Defina o endereço do servidor de sinalização ' +
          '(ex.: VITE_SIGNALING_URL=wss://signal.example.com) em client/.env.production ou no ambiente do build.',
      );
    }
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`VITE_SIGNALING_URL inválida: "${value}". Use ws://host:porta ou wss://host.`);
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    throw new Error(`VITE_SIGNALING_URL deve começar com ws:// ou wss://, recebido "${value}".`);
  }
  if (mode === 'production' && parsed.protocol === 'ws:' && !LOCAL_HOSTS.has(parsed.hostname)) {
    console.warn(
      `[velt] VITE_SIGNALING_URL usa ws:// sem TLS (${value}). Navegadores bloqueiam ws:// em páginas https; use wss:// em produção.`,
    );
  }
}

export default defineConfig(({ command, mode }) => {
  if (command === 'build') checkSignalingUrl(mode, process.cwd());

  return {
    plugins: [react()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      port: 5173,
      // Sem isso o Vite vigia src-tauri/target e trava/gasta CPU durante o cargo build.
      watch: { ignored: ['**/src-tauri/**'] },
    },
  };
});
