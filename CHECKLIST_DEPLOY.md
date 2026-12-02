# Checklist de deploy

Marque cada item só depois de executar o comando indicado.

## Servidor (Render)

- [ ] O serviço está **Live** no painel do Render e responde em `/health`:
  `curl -i https://velt-imgr.onrender.com/health` retorna `200`.
  Se retornar `404` com o cabeçalho `x-render-routing: no-server`, o Render não tem serviço nesse endereço (apagado, suspenso ou URL diferente). Corrija antes de compilar o cliente.
- [ ] `ALLOWED_ORIGINS` inclui as origens do app: `http://tauri.localhost`, `https://tauri.localhost`, `tauri://localhost`.
  `curl -i -H "Origin: http://tauri.localhost" https://velt-imgr.onrender.com/ice-servers` retorna `200`.
- [ ] UptimeRobot configurado para pingar `/health` a cada 5 min.

## Código

- [ ] `cd client && npm run test:unit` passa.
- [ ] `cd client && npm run typecheck && npm run lint` passam.
- [ ] `cd server && go test ./...` passa.
- [ ] `cd client/src-tauri && cargo check` passa sem erros.

## Build

- [ ] `VITE_SIGNALING_URL` está correta: `npm run build:prod` imprime `[build:prod] Servidor de sinalização: wss://...` com o endereço do Render, sem `/ws`.
- [ ] O bundle contém a URL: `Select-String -Path client\dist\assets\*.js -Pattern "velt-imgr"` encontra uma ocorrência.
- [ ] O `.exe` foi gerado em `client/src-tauri/target/release/bundle/nsis/`.

## Teste do instalador

- [ ] `.exe` instalado e testado em máquina limpa (ou VM Windows sem Node, Rust e Go): abre, pede câmera e microfone, entra numa sala.
- [ ] Duas instâncias em redes diferentes se veem e se ouvem.
- [ ] Com 3 ou mais participantes, o áudio segue estável quando o vídeo reduz a qualidade.
