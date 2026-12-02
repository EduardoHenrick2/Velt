# Fontes do Velt (identidade v4)

Hospedadas aqui para não depender do Google Fonts no app (LGPD: nenhum IP de
usuário vai a terceiros; e funciona offline, no PWA e no Tauri).

| Arquivo | Família | Pesos | Uso | Licença |
|---|---|---|---|---|
| `atkinson-hyperlegible-next-latin-var.woff2` | Atkinson Hyperlegible Next (variável) | 400–700 | texto (`font-sans`) | SIL OFL 1.1, `OFL-atkinsonhyperlegiblenext.txt` |
| `chakra-petch-latin-{500,600,700}.woff2` | Chakra Petch | 500, 600, 700 | títulos (`font-display`) | SIL OFL 1.1, `OFL-chakrapetch.txt` |
| `jetbrains-mono-latin-var.woff2` | JetBrains Mono (variável) | 400–700 | rótulos e dados (`font-mono`) | SIL OFL 1.1, `OFL-jetbrainsmono.txt` |

- Origem: arquivos `.woff2` servidos pelo Google Fonts (subconjunto `latin`,
  U+0000–00FF e pontuação comum, que cobre o português), baixados uma vez em
  2026-12-02. As licenças vêm de `github.com/google/fonts/tree/main/ofl/`.
- A OFL permite empacotar e redistribuir junto com o software, desde que a
  licença acompanhe os arquivos. Não pode vender a fonte sozinha nem usar os
  nomes reservados em versões modificadas (aqui não há modificação).
- Os `@font-face` ficam em `src/styles/globals.css`. O precache do PWA já
  inclui `*.woff2` (`vite.config.ts`).
- Se precisar de outro alfabeto (ex.: `latin-ext`), baixe o subconjunto e
  adicione um `@font-face` com `unicode-range`.
