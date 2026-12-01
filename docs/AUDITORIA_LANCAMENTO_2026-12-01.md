# Auditoria de lançamento do Velt — 01/12/2026 (12h)

Situação do Velt frente às metas de lançamento, para decidir o que falta antes de hospedar.

- **Base:** branch `feat/session-hosting-security`, commit `39dbc50`. As etapas de sessão (`4fc0b2d`), segurança do servidor (`3974708`) e hospedagem (`39dbc50`) estão concluídas.
- **Complementa** a auditoria técnica da manhã ([AUDIT_2026-12-01.md](AUDIT_2026-12-01.md)). Os códigos de problema (C1, A4, M3...) são os de lá.

## 1. Resumo

| Pergunta | Resposta |
|---|---|
| Pronto para hospedar? | **Não.** O servidor e o app desktop nunca foram compilados, e nenhuma chamada real foi feita. |
| O que está sólido? | Cliente web: typecheck e lint passam; sinalização, perfect negotiation e troca de dispositivos estão bem escritas. |
| O que avançou hoje? | Sessão por conexão (C1, M1); no servidor, limites de uso, validação do chat, política de origem e TURN temporário (A2, A3); hospedagem: build bloqueia sem URL do servidor, ICE vindo do servidor, modelos de Caddy, coturn e docker compose, e `DEPLOY.md` (C2, C3). |
| Maior risco? | 1.277 linhas de Go e 894 de testes Go que nunca rodaram, incluindo as 1.303 linhas adicionadas hoje. Rust também nunca compilou. |
| Capacidade real? | Até 6 por sala por projeto. **12 não é suportado.** Nada foi testado com mais de 0 pessoas numa chamada real. |

## 2. As metas

### Produto (`.kiro/steering/architecture.md`)

| Meta | Situação |
|---|---|
| Vídeo e voz P2P (malha) para até 6 pessoas por sala | Implementado; limite de 6 aplicado no servidor (código 4001) |
| Baixa latência para gamers | Arquitetura adequada (mídia direta entre pares); latência nunca medida |
| 1080p60 a 8 Mbps por par (regra 5) | Implementado; **revisão aprovada hoje** (orçamento de upload dividido, ver seção 5) |
| App desktop leve, abaixo de 50 MB de RAM (regra 6) | Nunca medido. O WebView2 costuma passar de 50 MB sozinho, então a meta provavelmente não se cumpre como está escrita |
| Push-to-Talk global e bandeja (regra 6) | Bandeja pronta; PTT com a janela em foco pronto (tecla configurável, padrão V); atalho global ainda não existe |
| Imagem Docker abaixo de 20 MB | Plausível (binário estático em distroless); nunca construída |
| Design system Cyber Ciano | Seguido; fica fixo (regra do lançamento) |

### Regras do lançamento

1. Não quebrar o que funciona.
2. Não mudar o protocolo sem aprovação.
3. Não mudar o bitrate fixo sem aprovação.
4. Não mudar a identidade visual sem necessidade.
5. Não remover dependência sem justificativa.
6. Sem implementações simuladas.
7. Testar antes de dar como pronto.
8. Não declarar 12 participantes sem teste real.

## 3. Decisões já tomadas

| Data | Decisão | Efeito |
|---|---|---|
| 01/12 | Nenhuma instalação além do `npm` (sem Go, Rust, Build Tools) | Servidor, Tauri e testes de integração ficam **NÃO TESTADO** |
| 01/12 | Senha opcional de sala: **aprovada** | Muda o `protocol.md` (parâmetro `password`, código 4004). Implementada no servidor e no cliente (ver seção 9); servidor NÃO TESTADO (sem Go) |
| 01/12 | Orçamento de upload dividido entre os pares: **aprovado** | 8 Mbps e 1080p60 passam a ser o teto por par; a regra 5 precisa ser atualizada |
| 01/12 | Novo tipo `media-state` (estado de mic e câmera dos outros): **recusado** | O item "estado de microfone e câmera" fica **REPROVADO** para os participantes remotos |
| 01/12 | Projeto do servidor da velt-9f (`/ice-servers`, HTTP 429/503, 1013) prevalece | A proposta paralela (`/turn-credentials`) foi descartada |

## 4. Matriz de metas (situação agora)

Legenda de **Situação**: Pronto, Parcial, Não iniciado, Bloqueado.
**Teste** segue a matriz final: APROVADO, REPROVADO ou NÃO TESTADO. Por enquanto nada está APROVADO, porque nenhum item passou por chamada real.

### Comunicação

| Meta | Situação | Evidência | Teste | Depende de |
|---|---|---|---|---|
| Compartilhamento de tela | Não iniciado | Botão existe no `ControlsBar`, escondido; não há `getDisplayMedia` | NÃO TESTADO | Nada. Cabe no protocolo atual (troca de track) |
| Chat em tempo real | Pronto (cliente) | Painel na sala (lateral no desktop, tela cheia no celular), apelido e horário, não lidas, rolagem que respeita a leitura, entrada e saída, estados de envio, fila offline e limite local abaixo do servidor. Sem mudança no servidor nem no protocolo (seção 10) | APROVADO (navegador: 24 testes unitários + 50 verificações E2E com 3 usuários em Chrome headless e servidor de TESTE) / NÃO TESTADO (servidor Go real e duas máquinas) | Nada |
| Indicador de quem está falando | Não iniciado | A prop `isSpeaking` existe e nada a calcula | NÃO TESTADO | Nada. Análise de áudio local, sem protocolo |
| Estado de mic e câmera | Parcial | Só o próprio usuário vê o seu; os outros veem quadro preto | **REPROVADO** (remoto) | Decisão de 01/12. Alternativa sem mudar o contrato: direção da track no SDP |
| Entrar sem webcam | Pronto (lobby) | Lobby pré-chamada: câmera e microfone abertos separadamente, entrada só com áudio, só com vídeo ou sem nada, ligar depois na sala, permissão negada e dispositivo desconectado tratados (A6 resolvido). Ver seção 12 | APROVADO (navegador: 15 testes unitários; E2E com WebRTC real em Chrome headless, ver seção 12) / NÃO TESTADO (hardware real e servidor Go, Cenário 6g) | Nada |
| Push-to-Talk | Parcial | Modo PTT com a janela em foco: tecla configurável (padrão V), botão de segurar, mute manual com prioridade, solta ao perder foco. Global (com jogo em primeiro plano) não existe: o Rust só trata o evento "pressionado" | APROVADO (navegador: 45 testes unitários + 42 verificações E2E em Chrome headless) / NÃO TESTADO (chamada real e global) | Rust para o atalho global |
| Seleção de dispositivos | Pronto (na sala) | `DeviceSelector` + `replaceTrack`; não existe antes de entrar | NÃO TESTADO | Nada |
| Teste de áudio antes de entrar | Pronto (lobby) | "Testar microfone e som" no lobby: medidor em dB, indicador de captação, diagnóstico (sem sinal, baixo, saturação), troca de microfone, som de teste na saída escolhida. Ver seção 11 | APROVADO (navegador: 35 testes unitários; E2E em Chrome headless 41/42, a que falta é a P11-1) / NÃO TESTADO (hardware real, Cenário 6f) | P11-1 corrigida na sessão do lobby (seção 12): rerodar o E2E do teste de áudio |
| Volume individual | Não iniciado | Os vídeos remotos tocam no volume máximo | NÃO TESTADO | Nada |

### Desempenho

| Meta | Situação | Evidência | Teste |
|---|---|---|---|
| Distribuição de áudio e vídeo | Parcial | Malha com 8 Mbps fixos por par; o orçamento foi aprovado e não implementado (seção 5) | NÃO TESTADO |
| Adaptação automática de qualidade | Parcial | Só o controle de congestionamento do navegador abaixo do teto; o indicador só olha o bitrate (M4) | NÃO TESTADO |
| Priorizar áudio | Não iniciado | Nenhum sender tem `priority`/`networkPriority` | NÃO TESTADO |
| Reduzir consumo de banda | Não iniciado | Depende do orçamento | NÃO TESTADO |
| Reconexões | Parcial | C1 e M1 resolvidos (`4fc0b2d`). M2 resolvido: ICE restart com backoff (até 5 tentativas, orçamento dividido entre os dois lados), estados "instável / reconectando / falha" e "Tentar de novo", candidatos de geração antiga descartados. N2 continua: queda da sinalização refaz a malha (exige mudança de protocolo) | APROVADO (WebRTC real entre duas abas, rede cortada por proxy UDP) / NÃO TESTADO (entre máquinas e redes diferentes, com TURN) |
| Sala com 6 participantes | Não testado | Exige servidor rodando | NÃO TESTADO |
| Sala com 12 participantes | Fora do projeto | Limite de 6 no servidor e na regra 1 (ver seção 5) | **REPROVADO** |

### Qualidade e manutenção

| Meta | Situação | Evidência | Teste |
|---|---|---|---|
| Dependências sem uso | Identificadas | 6 pacotes nunca importados (B1); `@tailwindcss/typography` traz 2 vulnerabilidades moderadas (N4) | — |
| Duplicações comprovadas | Identificadas | 8 casos (B3); nada removido | — |
| Documentação | Parcial | `DEPLOY.md` pronto (`39dbc50`); README e AGENTS.md ainda citam Zustand e `useVeltStore`; `velt-monorepo-setup/tasks.md` desatualizado (M6) | — |
| Testes automatizados | Parcial | Servidor: 50 funções de teste, nunca executadas. Cliente: zero testes. Sem CI | NÃO TESTADO |
| Validar o cliente | Parcial | Em `39dbc50`: `typecheck` e `lint` passam; `vite build` sem `VITE_SIGNALING_URL` falha com mensagem clara; com a variável, gera o bundle | APROVADO (estático; sem teste em execução) |
| Validar o servidor | Bloqueado | Go não instalado | NÃO TESTADO |
| Validar o Tauri | Bloqueado | Rust não instalado | NÃO TESTADO |
| Erros de compilação e execução | Desconhecido | Nenhum no cliente; Go e Rust nunca compilados | NÃO TESTADO |

### Preparação para produção

| Meta | Situação | Evidência | Teste |
|---|---|---|---|
| HTTPS e WSS | Parcial | Build bloqueia sem URL; aviso de `ws://` numa página https; `deploy/Caddyfile` com HTTPS automático, nunca executado | NÃO TESTADO |
| TURN | Parcial | `/ice-servers` com HMAC temporário (`3974708`); o cliente busca antes de conectar e renova com 80% da validade (`39dbc50`); `deploy/turnserver.conf` nunca executado | NÃO TESTADO |
| Autenticação e permissões | Parcial | Sem login; senha de sala implementada (PBKDF2, limite de tentativas), servidor nunca compilado; política de origem e limites prontos; capabilities do Tauri mínimas | NÃO TESTADO (servidor) / APROVADO (cliente: testes unitários, typecheck, lint, build) |
| Instalação em outro computador | Não iniciado | Só você pode fazer | NÃO TESTADO |
| Build de produção | Parcial | Web: build aprovado com a variável definida; Tauri: nunca executado | APROVADO (web) / NÃO TESTADO (Tauri) |
| Documentação de instalação e hospedagem | Pronto, não validado | `docs/DEPLOY.md` e `deploy/` (Caddyfile, docker-compose, turnserver.conf); ninguém seguiu o passo a passo ainda | NÃO TESTADO |
| Logs e monitoramento | Parcial | `/health` e logs em stdout; 6 linhas de log ainda com `%s` (N3); cliente registra cada candidate em produção (B6) | NÃO TESTADO |

## 5. Banda: por que 12 participantes não cabem

Na malha, cada participante envia um stream separado para cada outro. Upload de vídeo por pessoa:

| Pessoas na sala | Hoje (8 Mbps fixos por par) | Com o orçamento aprovado (12 Mbps divididos, teto de 8 por par) | Vídeo por par com o orçamento |
|---|---|---|---|
| 2 | 8 Mbps | 8 Mbps | 8 Mbps |
| 3 | 16 Mbps | 12 Mbps | 6 Mbps |
| 4 | 24 Mbps | 12 Mbps | 4 Mbps |
| 6 | 40 Mbps | 12 Mbps | 2,4 Mbps |
| 12 | 88 Mbps | 12 Mbps | 1,1 Mbps |

Com 12 pessoas, cada máquina também codificaria 11 vídeos e decodificaria outros 11. O orçamento resolve o upload, mas não resolve a CPU nem a qualidade: 1,1 Mbps não sustenta 1080p60.

Chegar a 12 exige mudar a arquitetura: um SFU, um servidor que recebe um stream de cada pessoa e redistribui. Isso contraria a regra 1 e o "servidor não processa mídia" do AGENTS.md. Até lá, o limite continua 6, e a matriz final marcará 12 como REPROVADO, sem estimativa.

## 6. Achados novos desta auditoria

**N1 — Crítico: o código Go e Rust nunca foi compilado.**
- São 1.277 linhas de Go mais 894 linhas de testes (50 funções), incluindo os 16 arquivos do `3974708`, e 176 linhas de Rust.
- A leitura não encontrou erro, mas um único erro de compilação impede a hospedagem.
- Ação: rodar `go vet ./... && go test -race ./...` e `cargo check` numa máquina com as ferramentas (ou num CI) antes de qualquer deploy.

**N2 — Médio: uma queda da sinalização derruba toda a mídia.**
- Desde a correção do C1, cada reconexão do WebSocket é uma sessão nova, então todas as `RTCPeerConnection` são fechadas e renegociadas.
- Uma oscilação de rede de 1 s, ou um deploy do servidor, interrompe áudio e vídeo de todos, mesmo com a mídia P2P ainda funcionando.
- A troca foi correta (antes o usuário ficava preso com 4002). Evitar isso exige uma sessão retomável, com token emitido pelo servidor, o que é uma mudança de protocolo. Fica registrado como limitação.

**N3 — Baixo: logs ainda aceitam texto forjado.**
- Em `server/internal/handler/websocket.go`, as linhas 117, 130, 181, 203, 217 e 220 gravam `room` e `userId` com `%s`.
- Uma quebra de linha no nome da sala forja uma linha de log. Só o log de limite de taxa usa `%q`.
- Ação: trocar por `%q` (B6).

**N4 — Baixo: as vulnerabilidades do `npm audit` vêm só de dependência sem uso.**
- `npm audit` acusa 2 vulnerabilidades moderadas (`postcss-selector-parser`, GHSA-rj75-hqrm-r3gf), e as duas vêm do `@tailwindcss/typography`, que não está nem nos `plugins` do Tailwind.
- As dependências de produção estão limpas (`npm audit --omit=dev`: 0).
- Remover o pacote resolve as duas.

**N5 — Médio: as origens permitidas mudam a forma de testar.**
- Com `ALLOWED_ORIGINS` preenchido, conexões sem o header `Origin` são recusadas (`origin.go`).
- `wscat` e testes fora do navegador precisam enviar uma origem permitida (`wscat -o https://...`). O `DEPLOY.md` mostra isso para o `curl`, mas os comandos `wscat` do `SMOKE_TEST_GUIDE.md` ainda não usam `-o`.

**N6 — Médio: reconexões em massa podem receber 429.**
- O limite por IP (2/s, rajada de 30) vale para `/ws` e `/ice-servers` juntos, e cada entrada gasta duas fichas.
- Depois de um reinício do servidor, mais de 15 pessoas atrás do mesmo IP (escritório, lan house) reconectando juntas recebem 429 e esperam o backoff (até 30 s).
- Funciona, mas é lento. Ajustável por `JOIN_BURST`.

**N7 — Baixo: o bundle está acima de 500 kB.**
- O JS de produção tem 517 kB (168 kB com gzip), e o Vite avisa.
- Não afeta a chamada, só a primeira carga na web. Ação possível: dividir o código da sala da tela de entrada.

**N8 — Informativo: as metas que dependem de você não podem ser fechadas por um agente.**
- Instalação em outro computador.
- Chamada real entre redes diferentes (com e sem TURN).
- Salas com 6 pessoas reais.
- Medição de RAM do app desktop.

## 7. Bloqueios para hospedar

A aplicação só pode ser declarada pronta para hospedagem quando todos estes itens estiverem resolvidos:

| # | Bloqueio | Como resolver | Quem |
|---|---|---|---|
| 1 | Servidor nunca compilado nem testado (N1) | Instalar Go ou criar CI; rodar `go test -race` | Precisa de autorização |
| 2 | App desktop nunca compilado (N1) | Rust + Build Tools ou CI; `tauri build` | Precisa de autorização |
| 3 | TLS/WSS não validado | Subir o proxy de `deploy/` num domínio real | Você + agente |
| 4 | TURN não validado | Subir o coturn e testar com relay forçado (`iceTransportPolicy: "relay"`) | Você + agente |
| 5 | Nenhuma chamada real feita | Teste com 2, depois com 6 pessoas em redes diferentes | Você |
| 6 | Instalação em outra máquina | Instalar o `.msi`/`.exe` num PC limpo | Você |
| 7 | Sala aberta para quem souber o nome | Senha opcional implementada (seção 9). Falta rodar `go test -race` (bloqueio 1) e o Cenário 6b do smoke test | Precisa do bloqueio 1 + você |

## 8. Ordem de trabalho

1. ~~velt-9f termina a hospedagem~~: concluído em `39dbc50`.
2. **velt-c6:**
   1. ~~senha de sala (servidor + cliente)~~: implementada (seção 9), servidor não compilado;
   2. ~~reconexão de ICE (M2)~~: feita (recuperação com backoff; ver Reconexões na seção 4);
   3. orçamento de banda e prioridade de áudio;
   4. ~~entrar sem webcam~~: feito, com o lobby pré-chamada (seção 12);
   5. depois as funcionalidades de comunicação, na ordem: chat → indicador de fala → compartilhamento de tela → volume individual → teste de áudio antes de entrar → Push-to-Talk.
3. **Limpeza:** dependências sem uso (com justificativa), duplicações, logs (N3, B6), documentação.
4. **Testes do cliente** com Vitest: protocolo, URL de sinalização, backoff, cálculo do orçamento, fallback de mídia.
5. **Matriz final** com APROVADO, REPROVADO ou NÃO TESTADO. Os itens que dependem do bloqueio 1, 2 ou 5 ficam NÃO TESTADO até alguém rodar.

## 9. Senha da sala (P0), implementada em 01/12 à tarde

Contrato: `protocol.md`, "Senha da sala" (parâmetro `password`, código 4004, como aprovado). Nada mudou no fio além disso. O limite de tentativas reaproveita o 1013, que já estava no contrato.

**Servidor**
- `internal/roompass`: PBKDF2-HMAC-SHA256 com sal aleatório de 16 bytes e 600.000 iterações (OWASP), comparação em tempo constante. A implementação é própria, sobre `crypto/hmac`, porque o `go.mod` está em Go 1.22 (o `crypto/pbkdf2` só existe a partir do 1.24) e uma dependência nova exigiria atualizar o `go.sum` sem Go instalado. Os testes conferem os vetores do RFC 7914, também validados no Node.
- O cálculo é limitado a metade dos núcleos. Quem espera mais de 5 s recebe 1013.
- `hub`: a sala guarda só o digest. A verificação roda fora do mutex e o commit confere se o digest ainda é o mesmo (a sala pode ter sido esvaziada e recriada nesse meio tempo). A senha é conferida antes de sala cheia e `userId` repetido, então quem não tem a senha não descobre nada.
- `handler`: 5 senhas erradas por IP, depois 1 a cada 30 s. A ficha é reservada antes da verificação e devolvida se a senha estiver certa. Os logs registram `protected=true/false`, nunca a senha. Os 6 logs com `%s` (N3) passaram para `%q`.

**Cliente**
- Campo "Senha da sala (opcional)" na tela de entrada, com botão de mostrar e ocultar e uma dica.
- A senha é validada em bytes UTF-8 antes de abrir a câmera.
- 4004 leva de volta à tela de entrada com a mensagem de erro, preservando sala e apelido e liberando câmera e microfone.
- A senha só fica em memória enquanto a sessão existe e é reenviada em cada reconexão.
- O log de desenvolvimento mostra `password=***`.

**Testes**

| Teste | Resultado |
|---|---|
| Cliente: `npm run test:unit` (4 testes novos de URL, log mascarado e limite em bytes, mais os 12 da velt-a9) | APROVADO (16/16) |
| Cliente: `typecheck`, `lint` | APROVADO |
| Cliente: build de produção (`VITE_SIGNALING_URL` definido) | APROVADO. O bundle não contém o log com a URL e só envia `password` quando há senha |
| Servidor: 6 testes do `roompass`, 13 do hub (senha, corridas de criação e recriação, concorrência), 8 de integração WebSocket no handler, 1 do `limit` | **NÃO TESTADO**: escritos, nunca executados (Go não instalado) |
| Servidor: revisão por leitura (agente independente) | Nenhum erro de compilação, de vet ou corrida encontrado. Dois achados baixos, já corrigidos: reserva atômica de ficha e espera no teste de log |
| Chamada real com senha (Cenário 6b do smoke test) | **NÃO TESTADO** |

**Riscos conhecidos**
- A senha viaja na query string. Exige `wss://` e proxy sem log da query (documentado no `DEPLOY.md` e no Caddyfile).
- Força bruta distribuída por muitos IPs não é contida pelo limite por IP. Senhas curtas continuam fracas.
- Muitos IPs errando a senha de uma sala existente podem ocupar as vagas de hash e atrasar entradas legítimas (1013, que se resolve sozinho com o backoff).
- Quem chega primeiro numa sala vazia define a senha, por desenho do contrato. Não há dono nem troca de senha.
- A câmera abre antes de o servidor conferir a senha. Uma senha errada liga e desliga a câmera.

## 10. Chat da sala (P1), implementado em 01/12

Contrato: `protocol.md`, tipo `chat` (`{ message, timestamp }`, broadcast para todos menos quem enviou). **Nada mudou no servidor nem no protocolo.** O que o servidor já fazia e o cliente agora usa: validação do payload (4003 se inválido), remoção de campos extras, `sender` sobrescrito com o id da conexão e limite de 2 msg/s com rajada de 10 por conexão (o excesso é descartado em silêncio).

**Cliente**
- `services/chat.ts`: regras e estado sem React. Sanitização, limites, `TokenBucket` e `ChatSession`, que cuida de histórico, eco local, fila offline, não lidas e entradas/saídas.
- `hooks/useRoomChat.ts`: liga a sessão ao `useSignaling` (`subscribe`, `subscribeOpen`, `connectionStatus`).
- `components/chat/`: `ChatPanel`, `ChatMessageList`, `ChatComposer`, `ChatToggleButton`. O `RoomView` só ganhou o hook, o botão no cabeçalho e o painel ao lado da grade.
- Mensagem de até 500 caracteres (contados por code point, então um emoji conta 1). Enter envia, Shift+Enter quebra a linha. O contador aparece a partir de 400.
- Apelido e horário (HH:mm, fuso local) no início de cada grupo. Mensagens do mesmo autor em até 2 min ficam agrupadas.
- Não lidas: um badge no botão "Chat" (até 99+) e um rótulo acessível ("Abrir chat, 2 mensagens não lidas"). Uma mensagem conta como lida quando o painel está aberto, rolado até o fim e a aba está visível.
- Rolagem: no fim, desce sozinha. Lendo mensagens anteriores, a posição fica onde está e aparece o botão "N novas mensagens". Fechar e reabrir o painel mantém a posição e o rascunho. A mensagem enviada pelo próprio usuário sempre desce até o fim.
- Entrada e saída: "Fulano entrou na sala." / "Fulano saiu da sala.". Ao entrar, o sync inicial vira uma linha só ("Também aqui: Ana, Bia."). Também aparecem "Conexão perdida…" e "Conexão restabelecida.".
- Envio: "Enviando…" (pendente), ✓ (entregue ao socket) e "Não enviada" com os botões "Tentar de novo" e "Descartar". Sem conexão, a mensagem espera na fila (até 20 mensagens, por até 30 s) e sai ao reconectar no ritmo do limite.
- Celular: o painel ocupa a tela, tem botão de fechar e Esc fecha. O teclado virtual não abre sozinho (`pointer: coarse`). `index.html` ganhou `interactive-widget=resizes-content` para o teclado do Android não cobrir o campo.

**Segurança**
- Texto sempre renderizado como texto pelo React. Não há `dangerouslySetInnerHTML` e links não viram clicáveis. O E2E confirma que `<img onerror>` e `<b>` aparecem como texto e não executam.
- Removidos: caracteres de controle, overrides de direção (U+202E etc., usados para disfarçar extensões), BOM, surrogates soltos e "zalgo" (mais de 4 marcas combinantes seguidas). O ZWJ fica, porque os emojis compostos dependem dele.
- Mensagem recebida acima de 500 caracteres (outro cliente pode mandar até 64 KB) é cortada e marcada "(mensagem cortada)".
- O autor vem do `sender` que o servidor sobrescreve, nunca do payload. Autor desconhecido aparece como "Participante". Ids de conexão não aparecem na tela.
- Anti-spam: limite local de 1 msg/s com rajada de 5, abaixo do servidor, então nada se perde em silêncio. Acima do limite, o envio é recusado com "Você está enviando rápido demais" e o texto fica no campo. Fila offline limitada.
- Logs: o chat não registra conteúdo. O `useSignaling` registrava o frame inválido inteiro, que podia ser texto de chat de outra pessoa; agora registra só o tamanho.
- Histórico só em memória: nada em `localStorage` e nada fica depois de sair da sala.

**Testes**

| Teste | Resultado |
|---|---|
| `client/tests/chat.test.ts`: 24 testes (texto, limites, 2 e 3 participantes, mensagem longa, emojis e caracteres especiais, anti-spam com o limite do servidor, desconexão, reconexão com id novo, expiração e reenvio, entrada recusada, entrada/saída, não lidas, histórico) | APROVADO (24/24) |
| `npm run test:unit` completo | APROVADO (135/135, inclui testes de outras sessões) |
| `typecheck`, `lint` | APROVADO |
| Build de produção (`VITE_SIGNALING_URL` definido) | APROVADO |
| `client/tests/e2e/chat.e2e.mjs`: 3 usuários (Ana e Bia no desktop 1366x800, Caio no celular 390x844 com toque) em contextos isolados do Chrome headless, digitação real, servidor de TESTE com as regras de chat do Go, mais um cliente WebSocket malicioso | APROVADO (50/50) |
| Chat com o servidor Go real | **NÃO TESTADO** (Go não instalado; o servidor de teste copia as regras de `message.go` e `websocket.go`) |
| Chat entre duas máquinas (Cenário 6e do smoke test) | **NÃO TESTADO** |
| Celular físico (teclado virtual, Safari iOS) | **NÃO TESTADO** (só emulação no Chrome) |

**Limitações**
- Não há histórico para quem entra depois: o servidor não guarda mensagens. Cada pessoa vê o que chegou enquanto estava na sala, e o histórico sobrevive às reconexões, não à saída.
- "Enviada" quer dizer "entregue ao socket aberto". O servidor não confirma entrega e não há confirmação de leitura. Se o servidor recusar a reconexão (4001–4004) logo depois de a fila ser enviada, essas mensagens se perdem.
- O horário das mensagens dos outros é o da chegada, não o `timestamp` do remetente (que vem de um relógio não confiável).
- O sync inicial é reconhecido por uma janela de 1,5 s depois de conectar. Alguém que entre exatamente nesse intervalo aparece em "Também aqui" e não como "entrou".
- Quando alguém reconecta, os outros veem "saiu" seguido de "entrou" (id novo por conexão, protocol.md). Quem sai enquanto você está desconectado não gera aviso.
- Atalhos globais do app desktop (Tauri) disparam mesmo digitando no chat. O PTT por tecla ignora campos de texto.
- O Safari iOS não tem `overflow-anchor`: quando o histórico passa de 300 mensagens e as mais antigas saem, quem está lendo pode ver a lista pular.
- APK: não existe cliente Android no repositório (`src-tauri/gen/android` não existe), então não há APK a gerar.

## 11. Teste de áudio antes da chamada (P1), implementado em 01/12 à tarde

Sem mudança no servidor nem no protocolo. O teste roda só no lobby, num modal ("Testar microfone e som"). Fechar o modal ou entrar na sala libera tudo o que ele abriu.

**Arquivos**

| Arquivo | Papel |
|---|---|
| `client/src/services/micTest.ts` | Medição (RMS, pico, dBFS), diagnóstico, captação com histerese, classificação de erros e o controlador `MicTest` (stream, medidor e timer próprios) |
| `client/src/services/speakerTest.ts` | Som de teste original (4 notas senoidais, ~1,2 s, sintetizadas na hora), detecção de `setSinkId` e o controlador `SpeakerTest` |
| `client/src/services/audioTestBrowser.ts` | Implementações de navegador: AnalyserNode e osciladores, cada um com AudioContext próprio, e `<audio>` fora do DOM |
| `client/src/hooks/useAudioTest.ts` | Liga os controladores ao React (`useSyncExternalStore`) e para tudo ao desmontar |
| `client/src/components/AudioTestDialog.tsx` | Interface: medidor com a linha do nível mínimo, "Captando voz", orientação, seletores e confirmação "Você ouviu?" |
| `client/src/services/mediaConstraints.ts`, `client/src/hooks/useMediaDevices.ts` | Extraídos de `useVeltMedia` e `DeviceSelector` (sem mudança de comportamento) para o teste medir com o mesmo processamento da chamada |
| `App.tsx`, `LoginScreen.tsx`, `useVeltMedia.ts` | Botão no lobby; o microfone e a saída escolhidos no teste passam para a chamada |

**Independência da chamada.** O teste não usa o AudioContext compartilhado (`sharedAudioContext`), o detector de voz, o PTT nem o volume por participante. Só lê dois números do detector de voz (os limiares), e um teste unitário garante que os dois não divergem. O medidor do microfone não se conecta à saída de som, então não há microfonia. As amostras viram RMS e pico a cada quadro e são descartadas: nada é gravado, guardado ou enviado. O texto do modal diz isso ao usuário.

**Diagnóstico.**
- **Sem sinal:** pico abaixo de -70 dBFS por 3 s (mudo no hardware ou no sistema).
- **Baixo:** em 5 s, a fala não chega ao nível que liga o indicador de voz da chamada (-40 dBFS).
- **Saturação:** 2 quadros com amostras no teto da escala em 3 s.
- **Bom:** fala acima de -40 dBFS em algum momento dos últimos 8 s, para que pausas não derrubem o resultado.

Os erros cobertos são: permissão negada, dispositivo não encontrado, microfone ocupado, navegador sem suporte, microfone desconectado durante o teste (evento `ended`) e saída indisponível ou bloqueada. A interface também avisa quando o dispositivo escolhido some da lista.

**Testes**

| Teste | Resultado |
|---|---|
| `npm run test:unit`: 35 testes novos em `tests/audioTest.test.ts` (microfone funcionando, sem sinal, baixo, saturação, desconectado, permissão negada, não encontrado, ocupado, sem suporte, troca de microfone, corridas de troca e parada, encerramento; saída escolhida, navegador sem `setSinkId`, saída indisponível, autoplay bloqueado, parada no meio do som) | APROVADO (96/96 no total) |
| `typecheck`, `lint`, `npm run build` (`tsc -b` + Vite) | APROVADO |
| E2E em Chrome headless com dispositivos falsos (`tests/e2e/audioTest.e2e.mjs`) | 41/42. Aprovados, entre outros: medidor, captação, troca de microfone, som numa saída escolhida via `setSinkId`, desconexão simulada, nenhuma track viva e todos os AudioContexts fechados ao fechar, permissão negada, navegador sem `setSinkId`, nenhuma exceção. **Falhou: P11-1** |
| Hardware real: microfone USB e Bluetooth, desconectar o cabo de verdade, mudo físico (Cenário 6f) | **NÃO TESTADO** |
| "Sem sinal" com microfone de verdade em silêncio digital | **NÃO TESTADO** no E2E: o microfone falso do Chrome sempre emite um bipe. Coberto só pelo teste unitário |

**Achado P11-1 (aberto).** A chamada pede o microfone escolhido no teste como `deviceId: { ideal }` junto com o vídeo, e o Chrome ignora o `ideal`: a chamada abre o microfone padrão. O E2E prova isso (`chamada abriu o microfone escolhido`: track aberta com `default`). A correção é pedir `exact` e, em caso de `OverconstrainedError` ou `NotFoundError`, repetir sem o deviceId. `useVeltMedia.ts` está sendo reescrito na sessão do lobby pré-chamada, e a correção foi repassada a essa sessão com a evidência. A saída de áudio escolhida no teste já passa para a chamada corretamente.

**Compatibilidade**

| Ambiente | Microfone | Escolher saída |
|---|---|---|
| Chrome, Edge, WebView2 (app desktop) | Sim | Sim (`setSinkId`) |
| Firefox 116+ | Sim | `setSinkId` existe, mas a lista de saídas pode vir vazia sem `selectAudioOutput()`. O som toca no padrão (NÃO TESTADO) |
| Safari | Sim | Não. Aviso "o som toca no dispositivo padrão do sistema" |
| Página fora de HTTPS ou localhost | Não: aviso "Teste indisponível neste navegador" | Não |

**Desempenho**
- Com o modal fechado, não roda nada.
- Com ele aberto: uma leitura de 2048 amostras a cada 50 ms e uma nova renderização do modal a 20 Hz.
- Cada reprodução do som cria um AudioContext, fechado ~250 ms depois do fim.
- Bundle: JS +21,9 kB (+6,6 kB gzip), CSS +1,5 kB (+0,25 kB gzip), comparando 74765ca com 7172f8d.

**Recomendações**
1. Corrigir a P11-1 (exact + fallback) e rodar o E2E de novo.
2. Carregar o modal sob demanda (`React.lazy`) para tirar ~22 kB do bundle inicial.
3. Firefox: oferecer `navigator.mediaDevices.selectAudioOutput()` quando a lista de saídas vier vazia.
4. Guardar no `localStorage` a última escolha de microfone e saída (a sessão do lobby já tem `lobbyPrefs.ts` para isso).
5. Opcional: botão "Ouvir minha voz" (retorno com atraso). Ficou de fora para evitar microfonia em alto-falante.

**APK:** não se aplica. Não existe cliente Android (`client/src-tauri/gen/android` não existe; o alvo é o desktop Tauri).

## 12. Lobby pré-chamada e entrada sem webcam (P1), implementado em 01/12 à tarde

Sem mudança no servidor, no protocolo, na senha das salas, no PTT ou na recuperação de ICE. O lobby substitui a tela de entrada (`LoginScreen` continua no repositório, mas não é mais renderizada; ver Recomendações).

**O que o usuário vê**
- Uma tela antes da sala com preview da câmera, botões de ligar/desligar microfone e câmera sobre o preview, seletores de câmera, microfone e saída de áudio (quando o navegador permite), "Testar microfone e som" (seção 11), sala, apelido, senha e "Entrar na sala".
- Estado de cada dispositivo num badge: Ligado, Desligado, Ligando..., Sem permissão, Não encontrado, Em uso, Desconectado, Indisponível. Os problemas vêm com uma mensagem que diz o que fazer e "Tentar de novo".
- Um resumo antes do botão: "Você vai entrar com o microfone ligado e a câmera desligada. Dá para ligar depois, já na sala."
- Na sala, falha ao ligar um dispositivo ou dispositivo desconectado aparece num aviso no topo, que some sozinho. Quem não envia vídeo aparece como avatar com "Câmera desligada", não como quadro preto.

**Regras**
- Câmera e microfone são abertos separadamente. A permissão de câmera só é pedida quando o usuário liga a câmera.
- Primeira vez: microfone ligado e câmera desligada. Depois, o lobby lembra a escolha (`localStorage` `velt.lobby.v1`: microfone/câmera ligados, dispositivos, apelido e sala; **a senha nunca é salva**).
- No lobby, desligar libera o dispositivo (a luz da câmera apaga). Na sala, desligar pausa a track (`enabled = false`), como antes, sem renegociar.
- Entrar é possível sem nenhum dispositivo (só ouvindo). Ligar a câmera ou o microfone depois de entrar adiciona a track e renegocia com cada peer (perfect negotiation já existente).
- Ao abrir o app e ao voltar por senha errada, o lobby religa o que o usuário escolheu. Depois de "Sair", não religa nada: sair libera câmera e microfone.
- Dispositivo salvo que sumiu: abre o padrão do sistema e avisa ("A câmera escolhida não está conectada. Usando o padrão do sistema.").
- Clicar em "Entrar na sala" enquanto um dispositivo abre (prompt de permissão aberto): a entrada espera e continua sozinha, aceito ou negado.

**Arquivos**

| Arquivo | Papel |
|---|---|
| `client/src/components/PreCallLobby.tsx` (novo) | Tela do lobby: preview, botões, seletores, estado dos dispositivos, identificação e entrada. Responsiva (coluna única no celular) |
| `client/src/components/MediaIssueNotice.tsx` (novo) | Aviso flutuante na sala |
| `client/src/services/mediaAccess.ts` (novo) | Abre um dispositivo por vez com `exact` e cai no padrão se ele sumiu; classifica o erro (negado, não encontrado, em uso, sem HTTPS, desconectado) e monta a mensagem |
| `client/src/services/lobbyPrefs.ts` (novo) | Lê e salva as escolhas, validando campo a campo |
| `client/src/hooks/useStreamHasVideo.ts` (novo) | Diz se um stream tem vídeo vivo, acompanhando `addtrack`/`removetrack`/`ended` |
| `client/src/hooks/useVeltMedia.ts` | `setMic`/`setCamera` (abrir só um tipo, liberar no lobby), `ensureStream` (stream vazio), `preferDevice`, `pending`, `issues`, `lastIssue`, câmera desconectada (`ended`). `toggleMic`/`toggleCam` abrem o dispositivo quando não há track. `start()` mantido, com a P11-1 corrigida |
| `client/src/hooks/useWebRTC.ts` | Uma linha de efeito: `addTrack` usa um MediaStream "envelope" fixo por conexão (ver Achado P12-1) |
| `client/src/components/VideoTile.tsx` | Avatar quando o stream não tem vídeo; peer conectado sem nenhuma track não fica em "Conectando..." (Achado P12-2) |
| `client/src/App.tsx` | Lobby no lugar do `LoginScreen`, preferências, entrada em espera, aviso na sala; o teste de áudio continua montado aqui |
| `client/tests/lobby.test.ts`, `client/tests/e2e/lobby.e2e.mjs` (novos) | Testes (abaixo) |
| `client/tests/e2e/mediaRecovery.e2e.mjs` | Liga a câmera pela preferência do lobby (o teste precisa de vídeo nos dois sentidos) |

**Achados corrigidos nesta tarefa**
- **P12-1, áudio sumia ao ligar a câmera depois.** O `addTrack` usava o stream local, que muda de identidade a cada troca de dispositivo. Uma câmera ligada depois chegava ao outro lado num MediaStream remoto separado, e o tile trocava para esse stream, perdendo o áudio. Agora todas as tracks de uma conexão vão no mesmo envelope. O E2E prova: o stream remoto mantém o mesmo id e o áudio continua chegando depois que a câmera liga.
- **P12-2, "Conectando..." eterno.** Quem entra sem câmera e sem microfone não gera `ontrack`, então o tile dos outros ficava em "Conectando..." com a conexão já estabelecida. Agora, mídia conectada sem stream mostra o avatar.
- **P11-1 (da seção 11), microfone escolhido ignorado.** O caminho do lobby abre o microfone com `exact` + fallback. O `start()` legado também deixou de usar `ideal`.
- **Clique em "Entrar" ignorado** enquanto o microfone abria (achado pelo E2E do PTT). Agora a entrada espera.

**Testes**

| Teste | Resultado |
|---|---|
| `npm run test:unit`: 15 testes novos em `tests/lobby.test.ts` (preferências: padrão, storage bloqueado, ida e volta, senha nunca salva, valores corrompidos, JSON inválido; erros: classificação e mensagens; abertura: só o tipo pedido, `exact`, preferido desconectado cai no padrão, negado não tenta de novo, sem dispositivo, em uso, sem HTTPS) | APROVADO (135/135 no total) |
| `typecheck`, `lint`, `vite build` | APROVADO |
| E2E com WebRTC real, até 4 pessoas por sala, Chrome headless e dispositivos falsos (`tests/e2e/lobby.e2e.mjs`) | APROVADO, 84/84. Cobre: lobby sem pedir câmera; liga/desliga e libera; só áudio; só vídeo; sem nada (só ouvindo, nenhuma permissão pedida); ligar câmera e microfone na sala com renegociação; mesmo stream remoto; permissão de câmera negada no lobby e na sala; câmera e microfone desconectados no lobby e na sala, com religar; troca de câmera e microfone; dispositivo salvo ausente; sala com senha (errada → lobby com as escolhas preservadas → certa); queda e volta da sinalização com quem não envia nada; PTT entrando sem microfone e com microfone; celular 390x844 sem rolagem lateral e botões de 48 px; sair libera os dispositivos; nenhuma exceção |
| Regressão: E2E do PTT (`tests/e2e/ptt.e2e.mjs`) | APROVADO, 42/42 |
| Regressão: E2E da recuperação de mídia (`tests/e2e/mediaRecovery.e2e.mjs`) | APROVADO, 40/40 (porta 47141, para não colidir com outra sessão que rodava o mesmo teste) |
| Servidor Go real, duas máquinas, webcam USB de verdade, celular real (Cenário 6g) | **NÃO TESTADO** (o Go não está instalado nesta máquina; o E2E usa o servidor de teste que segue o `protocol.md`) |

Desconexão é simulada no E2E (`track.stop()` + evento `ended`, que é o que o navegador faz ao remover o dispositivo). Permissão negada é simulada recusando o `getUserMedia` de vídeo com `NotAllowedError`.

**Limitação do ambiente de teste.** O `fake_device_1` do Chrome (segunda câmera falsa) abre e mostra quadros, mas o codificador WebRTC não o codifica (0 quadros, mesmo num loopback local). O E2E confere a troca para ela no preview, entra com a outra e, quando o app pede "qualquer câmera", usa a `fake_device_0` como padrão. Em máquinas reais, uma câmera de profundidade/IR exposta ao navegador pode ter o mesmo efeito se for escolhida; o seletor permite trocar.

**Compatibilidade**

| Ambiente | Situação |
|---|---|
| Chrome, Edge, WebView2 (app desktop) | Completo, incluindo saída de áudio (`setSinkId`) |
| Firefox | Entrada sem webcam, lobby e troca de entrada pela API padrão (NÃO TESTADO). Saída: ver seção 11 |
| Safari / iOS | Lobby e entrada sem webcam pela API padrão (NÃO TESTADO). Sem escolha de saída: aviso "padrão do sistema" |
| Celular (layout) | Coluna única, preview primeiro, sem rolagem lateral em 390 px, campos com fonte de 16 px (sem zoom no iOS) |
| Página fora de HTTPS/localhost | O lobby abre; os dispositivos mostram "Indisponível" com a orientação de usar HTTPS. Dá para entrar só ouvindo |
| Clientes antigos na mesma sala | Compatível: o protocolo não mudou. Um cliente antigo vê quem entrou sem webcam como quadro preto, não como avatar |

**Desempenho:** nenhum timer novo. Bundle: JS +17,5 kB (+4,4 kB gzip), CSS +1,4 kB (+0,24 kB gzip), comparando `e73a636` com esta mudança. Ligar a câmera na sala custa uma renegociação por peer (uma offer/answer cada).

**Recomendações**
1. Rodar o Cenário 6g com o servidor Go e uma webcam USB de verdade (desconectar o cabo).
2. Apagar `LoginScreen.tsx` quando a integração confirmar que ninguém mais o usa (ficou para não mexer num componente que outras sessões tocaram hoje).
3. Opcional: na sala, desligar a câmera poderia liberar o dispositivo (luz apagada) em vez de só pausar. Custa uma renegociação a cada toque; hoje só o lobby libera.
4. Opcional: avisar os outros quando alguém liga/desliga a câmera (hoje o avatar aparece pela ausência de vídeo; câmera pausada na sala ainda chega como quadro preto). Exige mudar o protocolo, fora do escopo.

**APK:** não se aplica. Não existe cliente Android (`client/src-tauri/gen/android` não existe).
