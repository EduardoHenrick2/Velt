# Velt — Estratégia v4: menos genérico, mais marca

Registro da direção visual v4 aplicada ao cliente React do Velt.

## 1. Logo
- Vetor provisório em `client/src/components/ui/VeltLogo.tsx` (quadrado arredondado `#0B0E14` com "V" largo em `#00E5FF`, mínimo 16 px, apenas sobre fundos escuros).
- O "V" funciona como assinatura dentro do app: marcador da aba ativa (barra superior e abas de configurações) e alça do dock da chamada.

## 2. Assinaturas visuais da v4
- **Três formas, três funções:**
  - **Canto cortado (`.velt-cut`)** = ações (`Button shape="cut"`), fichas de sala, cartões e vídeos (com anel de foco **interno**, pois `clip-path` recorta contornos externos).
  - **Pílula (`rounded-full`, `Chip`)** = informação e estado (HUD, AO VIVO, etiquetas, busca).
  - **Retângulo simples (`rounded-sm`, `TextField`)** = campos de texto (44 px, borda `#6B7280`).
- **Ficha de sala:** espinha lateral com medidor de atividade (laranja `#FF8A3D` quando ao vivo), rótulo mono (`SALA 01`), status em pílula, título em Chakra Petch (`22/26`) e ação principal + controles de mídia.
- **Visor nos vídeos:** colchetes de câmera nos cantos que acendem em ciano (`#00E5FF`) quando o participante fala + pílula de nome com equalizador animado.
- **Fundo ambiente (`.velt-ambient`):** malha discreta de pontos + luz ambiente ciano e laranja.
- **Seções numeradas:** `01 VOZ`, `02 TEXTO`.
- **Painel de vidro (`.velt-glass`):** barra superior, busca rápida (`Ctrl+K`), chat da sala e modal de Perfil/Configurações com abas e marcador V.
- **Fontes locais (LGPD + offline):** Chakra Petch, Atkinson Hyperlegible Next e JetBrains Mono em `client/public/fonts/`.
