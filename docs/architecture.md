# Arquitetura do Sistema Velt

## Visão Geral

O **Velt** é um sistema de vídeo e voz P2P (WebRTC Mesh) de ultra-baixa latência para grupos de até 6 usuários por sala.

Arquitetura Híbrida Descentralizada: Sinalização centralizada leve (Go) + Mídia P2P direta (WebRTC).

## Stack Tecnológica

- **Backend:** Go 1.22+, `gorilla/websocket`, `sync.RWMutex`
- **Frontend:** React, TypeScript, Tailwind CSS, Zustand, Framer Motion
- **Desktop:** Tauri v2, Rust
- **Container:** Docker (multi-stage build, imagem final < 20MB)

## Regras Não-Negociáveis

1. **Limite de sala:** hoje 6 usuários, em malha mesh N*(N-1). Acima de 6 o plano é um SFU (Cloudflare Realtime), descrito como proposta em `docs/protocol.md`; ainda não implementado.
2. **Contrato central:** Todos os módulos DEVEM seguir o `docs/protocol.md` à risca.
3. **Concorrência Go:** Sempre usar canais bufferizados e `sync.RWMutex`. Nunca bloquear o loop principal.
4. **TypeScript:** Proibido usar `any`. Tipagem estrita em todos os hooks e componentes.
5. **WebRTC:** Forçar 1080p60, 8Mbps, `degradationPreference: "maintain-framerate"`.
6. **Tauri:** Atalhos globais para Push-to-Talk, System Tray, consumo de RAM < 50MB.
7. **Design:** Seguir rigorosamente o `docs/design-system.md` (Cyber Ciano).

## Padrões de Nomenclatura (Velt)

- **Go:** `velt/server`, structs em PascalCase, arquivos em snake_case.
- **TypeScript:** `velt-client`, componentes em PascalCase, hooks com prefixo `useVelt...`.
- **Rust/Tauri:** `velt-desktop`, `main.rs` limpo e focado em IPC.
- **Saída de Código:** Sempre incluir o caminho do arquivo no topo de cada bloco (ex: `// server/internal/hub/hub.go`).

## Fluxo de Desenvolvimento (Contract-First)

1. Definir o contrato `docs/protocol.md`).
2. Backend Go (Hub de sinalização e roteamento).
3. Frontend WebRTC (Hooks de negociação e captura de mídia).
4. UI React (Componentes Velt seguindo o design system Cyber Ciano).
5. Tauri/Rust (Empacotamento, atalhos globais e System Tray).
6. Testes e validação cruzada.

## Superpowers do Velt

- **Velt Pulse:** Indicador visual de latência (RTT) e bitrate em tempo real.
- **Velt Whisper:** Noise Gate inteligente com detecção de atividade de voz (VAD).
- **Velt Focus:** Picture-in-Picture nativo para destacar participantes.
