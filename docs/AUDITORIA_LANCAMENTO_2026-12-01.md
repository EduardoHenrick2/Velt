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
| Push-to-Talk global e bandeja (regra 6) | Bandeja pronta; PTT não existe |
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
| 01/12 | Senha opcional de sala: **aprovada** | Muda o `protocol.md` (parâmetro `password`, código 4004). Ainda não implementada |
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
| Chat em tempo real | Parcial | Servidor valida e limita (`3974708`, não compilado); cliente só tem os tipos e a fila; não há interface | NÃO TESTADO | Nada |
| Indicador de quem está falando | Não iniciado | A prop `isSpeaking` existe e nada a calcula | NÃO TESTADO | Nada. Análise de áudio local, sem protocolo |
| Estado de mic e câmera | Parcial | Só o próprio usuário vê o seu; os outros veem quadro preto | **REPROVADO** (remoto) | Decisão de 01/12. Alternativa sem mudar o contrato: direção da track no SDP |
| Entrar sem webcam | Não iniciado | `getUserMedia({video, audio})` falha e cancela a entrada (A6) | NÃO TESTADO | Nada |
| Push-to-Talk | Não iniciado | Atalho só na janela, e o Rust só trata o evento "pressionado" | NÃO TESTADO | Rust para validar o atalho global |
| Seleção de dispositivos | Pronto (na sala) | `DeviceSelector` + `replaceTrack`; não existe antes de entrar | NÃO TESTADO | Nada |
| Teste de áudio antes de entrar | Não iniciado | Não há medidor de microfone nem som de teste | NÃO TESTADO | Nada |
| Volume individual | Não iniciado | Os vídeos remotos tocam no volume máximo | NÃO TESTADO | Nada |

### Desempenho

| Meta | Situação | Evidência | Teste |
|---|---|---|---|
| Distribuição de áudio e vídeo | Parcial | Malha com 8 Mbps fixos por par; o orçamento foi aprovado e não implementado (seção 5) | NÃO TESTADO |
| Adaptação automática de qualidade | Parcial | Só o controle de congestionamento do navegador abaixo do teto; o indicador só olha o bitrate (M4) | NÃO TESTADO |
| Priorizar áudio | Não iniciado | Nenhum sender tem `priority`/`networkPriority` | NÃO TESTADO |
| Reduzir consumo de banda | Não iniciado | Depende do orçamento | NÃO TESTADO |
| Reconexões | Parcial | C1 e M1 resolvidos (`4fc0b2d`); M2 em aberto (uma única tentativa de `restartIce`); ver achado N2 | NÃO TESTADO |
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
| Autenticação e permissões | Parcial | Sem login; senha de sala aprovada e não implementada; política de origem e limites prontos; capabilities do Tauri mínimas | NÃO TESTADO |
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
| 7 | Sala aberta para quem souber o nome | Implementar a senha aprovada | Agente (velt-c6) |

## 8. Ordem de trabalho

1. ~~velt-9f termina a hospedagem~~: concluído em `39dbc50`.
2. **velt-c6:**
   1. senha de sala (servidor + cliente);
   2. reconexão de ICE (M2);
   3. orçamento de banda e prioridade de áudio;
   4. entrar sem webcam;
   5. depois as funcionalidades de comunicação, na ordem: chat → indicador de fala → compartilhamento de tela → volume individual → teste de áudio antes de entrar → Push-to-Talk.
3. **Limpeza:** dependências sem uso (com justificativa), duplicações, logs (N3, B6), documentação.
4. **Testes do cliente** com Vitest: protocolo, URL de sinalização, backoff, cálculo do orçamento, fallback de mídia.
5. **Matriz final** com APROVADO, REPROVADO ou NÃO TESTADO. Os itens que dependem do bloqueio 1, 2 ou 5 ficam NÃO TESTADO até alguém rodar.
