# Velt

**Sistema de vídeo/voz P2P de ultra-baixa latência**

Velt é um sistema de comunicação em tempo real baseado em arquitetura híbrida descentralizada: sinalização centralizada leve (Go) + mídia P2P direta (WebRTC Mesh). Projetado para grupos de até 6 usuários com qualidade máxima (1080p60, 8Mbps) e latência mínima (<50ms).

## Arquitetura

- **Plano de Controle:** Servidor Go leve (sinalização via WebSocket)
- **Plano de Mídia:** WebRTC P2P Mesh (conexões diretas entre peers)
- **Cliente Dual:** Web (navegador) + Desktop (Tauri/Rust)

## Stack

- **Backend:** Go 1.22+, gorilla/websocket
- **Frontend:** React, TypeScript, Tailwind CSS, Zustand
- **Desktop:** Tauri v2, Rust
- **Container:** Docker
- **Design:** Cyber Ciano (dark mode nativo)

## Documentação

- [Arquitetura](./.kiro/steering/architecture.md)
- [Protocolo](./.kiro/specs/protocol.md)
- [Design System](./.kiro/steering/design-system.md)
- [Instalação e deploy](./docs/DEPLOY.md)
- [Agentes](./agents.md)
