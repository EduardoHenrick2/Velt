/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Base do servidor de sinalização, ex.: wss://signal.example.com.
   * Obrigatória no build de produção (vite.config.ts). Ver client/.env.example.
   * Credenciais TURN NÃO ficam no cliente: vêm de GET /ice-servers.
   */
  readonly VITE_SIGNALING_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
