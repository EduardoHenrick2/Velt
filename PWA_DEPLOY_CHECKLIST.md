# Checklist de Deploy PWA — Velt (Vercel)

Use este checklist para validar o deploy da versão Web (PWA) do Velt na Vercel e sua integração com o servidor Go no Render.

## 1. Configuração Local & Build
- [x] Plugin `vite-plugin-pwa` instalado em `client/package.json` e configurado em `client/vite.config.ts`.
- [x] Ícones PWA gerados em `client/public/` (`pwa-192x192.png`, `pwa-512x512.png`, `apple-touch-icon.png`, `favicon.ico`).
- [x] Meta tags PWA adicionadas em `client/index.html` (`theme-color`, `apple-mobile-web-app-capable`, `apple-touch-icon`).
- [x] `vercel.json` criado na raiz com `buildCommand`, `outputDirectory`, rewrites SPA e headers de segurança/Service Worker.
- [x] `.vercelignore` criado na raiz excluindo `src-tauri`, `server`, `docs`, `tests` e `node_modules`.
- [x] `client/.env.example` atualizado com `VITE_SIGNALING_URL=wss://velt-5488.onrender.com`.

## 2. Deploy na Vercel & Variáveis de Ambiente
- [x] Variável de ambiente `VITE_SIGNALING_URL=wss://velt-5488.onrender.com` configurada na Vercel (Production / Preview).
- [x] Projeto conectado na Vercel e primeiro deploy em produção realizado com sucesso (`https://velt-omega.vercel.app`).
- [ ] Origem da Vercel (`https://velt-omega.vercel.app`, sem barra no final) adicionada à variável `ALLOWED_ORIGINS` do servidor Go no Render.

## 3. Validação PWA e Funcionalidade em Produção
- [x] `https://velt-omega.vercel.app/manifest.webmanifest` retorna JSON válido (`200 OK`, `Content-Type: application/manifest+json`).
- [x] `https://velt-omega.vercel.app/sw.js` e todos os ícones PWA retornam `200 OK` com `Cache-Control: public, max-age=0, must-revalidate`.
- [ ] Verificar no DevTools → **Application → Service Workers** que `sw.js` está ativo no navegador (`activated and is running`).
- [ ] Testar instalação PWA no **Chrome / Edge (Desktop)** clicando no ícone de instalar na barra de endereço.
- [ ] Testar instalação PWA no **Chrome (Android)** e/ou **Safari (iOS)** via "Adicionar à Tela Inicial".
- [ ] Entrar em uma sala de teste pela versão Web (PWA) e confirmar conexão WebSocket com `wss://velt-5488.onrender.com` sem erro `403` de origem.
- [x] Links de produção atualizados no `README.md`.
