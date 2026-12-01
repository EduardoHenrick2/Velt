import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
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
});
