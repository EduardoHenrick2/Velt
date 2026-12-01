/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base do servidor de sinalização, ex.: ws://localhost:8080 */
  readonly VITE_SIGNALING_URL?: string;
  /** TURN opcional (placeholder): preencha os três para habilitar. */
  readonly VITE_TURN_URL?: string;
  readonly VITE_TURN_USERNAME?: string;
  readonly VITE_TURN_CREDENTIAL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
