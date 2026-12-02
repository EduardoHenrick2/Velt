# Design System Velt — Cyber Ciano

## Identidade Visual

O Velt utiliza a identidade "Cyber Ciano": moderna, tech e veloz. A paleta homenageia sutilmente o azul/ciano da linguagem Go e transmite baixa latência, fluidez e tecnologia de ponta.

## Paleta de Cores (Tokens)

### Cores Primárias (Obrigatórias)

- **background-primary:** `#0B0E14` — Obsidiana profundo (fundo principal)
- **background-secondary:** `#131822` — Cinza ardósia escuro (cards, sidebars)
- **accent-primary:** `#00E5FF` — Ciano elétrico (botões, destaques)
- **text-primary:** `#F3F4F6` — Branco suave (texto principal)

### Cores Estendidas

- **accent-hover:** `#33EBFF` — Ciano +10% luz
- **accent-active:** `#00B8CC` — Ciano -10% luz
- **accent-glow:** `rgba(0, 229, 255, 0.15)` — Brilho ciano
- **border-subtle:** `#1F2937` — Cinza escuro (bordas)
- **text-secondary:** `#9CA3AF` — Cinza médio (labels)
- **text-muted:** `#6B7280` — Cinza escuro (placeholders)
- **error:** `#FF3860` — Vermelho vibrante
- **success:** `#10B981` — Verde esmeralda
- **warning:** `#F59E0B` — Âmbar

## Tipografia

### Fontes

- **Principal:** Inter (ou system-ui como fallback)
- **Monoespaçada:** JetBrains Mono (indicadores técnicos)

### Escala

- text-xs: 12px — badges, timestamps
- text-sm: 14px — labels
- text-base: 16px — corpo padrão
- text-lg: 18px — subtítulos
- text-xl: 20px — títulos de seção
- text-2xl: 24px — títulos principais
- text-3xl: 30px — hero, números grandes

## Espaçamento e Layout

### Grid Base

- Unidade: 4px
- Escala: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64

### Bordas

- rounded-sm: 4px
- rounded-md: 6px (botões)
- rounded-lg: 8px (cards)
- rounded-xl: 12px
- rounded-full: 9999px (avatares)

### Sombras

- shadow-sm: 0 1px 2px rgba(0,0,0,0.3)
- shadow-md: 0 4px 6px rgba(0,0,0,0.4)
- shadow-lg: 0 10px 15px rgba(0,0,0,0.5)
- shadow-glow: 0 0 15px rgba(0,229,255,0.3)
- shadow-glow-strong: 0 0 25px rgba(0,229,255,0.5)

## Transições e Animações

### Duração

- transition-fast: 150ms ease-in-out
- transition-base: 200ms ease-in-out
- transition-slow: 300ms ease-in-out
- transition-slower: 500ms ease-in-out

### Animações Específicas

- **pulse-ciano:** pulsação suave do glow ciano
- **fade-in:** entrada suave (opacity 0→1, translateY 10px→0)
- **scale-in:** zoom suave (scale 0.95→1)
- **slide-in-right:** entrada lateral

## Estados Específicos do Velt

### "Falando Agora"

- Borda: 2px solid #00E5FF
- Sombra: shadow-glow com pulse-ciano
- Ícone microfone: ciano elétrico

### "Mutado"

- Overlay: #0B0E14 opacity 0.6
- Ícone microfone: #FF3860 com linha diagonal
- Badge: "MUTED" em vermelho

### "Conectando"

- Indicador: círculo ciano com pulse
- Texto: "Conectando..." em ciano

### "Qualidade de Conexão"

- Excelente (>6Mbps): #10B981 (verde)
- Boa (3-6Mbps): #00E5FF (ciano)
- Média (1-3Mbps): #F59E0B (âmbar)
- Ruim (<1Mbps): #FF3860 (vermelho)

### "Desconectado"

- Indicador: círculo #FF3860
- Texto: "Desconectado" em vermelho

## Regras de Uso

### DO

- Use ciano APENAS para ações primárias e destaques
- Mantenha fundo principal sempre #0B0E14
- Use bordas sutis (#1F2937) em todos os cards
- Aplique glow ciano em elementos ativos
- Use JetBrains Mono para indicadores técnicos

### DON'T

- NÃO use ciano em textos longos
- NÃO misture ciano com outras cores de destaque
- NÃO use sombras coloridas exceto glow ciano
- NÃO reduza contraste do texto principal
- NÃO use bordas arredondadas excessivas

## Acessibilidade

- Contraste mínimo WCAG AA: 4.5:1 texto normal, 3:1 texto grande
- Foco visível: outline 2px solid #00E5FF
- Respeitar prefers-reduced-motion
- Ícones com aria-label descritivo

## Referências

- shadcn/ui (padrão de componentes)
- Vercel Design (minimalismo)
- Linear (dark mode e animações)
- Discord (layout de vídeo grid)
