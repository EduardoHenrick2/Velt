// Textos de interface (src/copy): sem jargão, curtos e com variáveis bem formatadas.
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as emptyStates from '../src/copy/emptyStates.ts';
import * as errors from '../src/copy/errors.ts';
import * as tooltips from '../src/copy/tooltips.ts';
import * as onboarding from '../src/copy/onboarding.ts';
import * as systemLines from '../src/copy/systemLines.ts';
import * as screenShareText from '../src/copy/screenShareText.ts';
import * as labels from '../src/copy/labels.ts';

/** Palavras técnicas que nunca devem aparecer para o usuário. */
const JARGON = [
  /\bp2p\b/i,
  /\bmesh\b/i,
  /\bsignal(l)?ing\b/i,
  /\bsinaliza(ção|cao|dor)\b/i,
  /\bice\b/i,
  /\bwebrtc\b/i,
  /\bswarm\b/i,
  /\bstun\b/i,
  /\bsdp\b/i,
  /\bpeers?\b/i,
  /\btl;dr\b/i,
  /ef[êe]mer[ao]/i,
  /datachannel/i,
];

/**
 * Junta todos os textos de um módulo: strings soltas, objetos/arrays aninhados
 * e o retorno de funções (chamadas com argumentos de exemplo).
 */
function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
  } else if (typeof value === 'function') {
    // Tenta argumentos de exemplo de cada tipo (número, texto, lista de nomes).
    const fn = value as (...args: unknown[]) => unknown;
    for (const sample of [2, 'Ana', ['Ana', 'Bia']]) {
      try {
        collectStrings(fn(...Array.from({ length: fn.length }, () => sample)), out);
      } catch {
        // argumento de outro tipo: ignora esta tentativa
      }
    }
  } else if (Array.isArray(value)) {
    for (const v of value) collectStrings(v, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectStrings(v, out);
  }
  return out;
}

/** Conta frases: cada terminador (. ! ? …) seguido de espaço abre uma nova frase. */
function sentenceCount(text: string): number {
  return (text.trim().match(/[.!?…]+(?=\s)/g) ?? []).length + 1;
}

function assertNoJargon(moduleName: string, mod: object): void {
  const texts = collectStrings(mod);
  assert.ok(texts.length > 0, `${moduleName} sem textos`);
  for (const text of texts) {
    for (const re of JARGON) {
      assert.doesNotMatch(text, re, `${moduleName}: jargão em "${text}"`);
    }
    assert.doesNotMatch(text, /(?<!\.)\.\.(?!\.)/, `${moduleName}: ponto duplo em "${text}"`);
    assert.equal(text, text.trim(), `${moduleName}: espaço sobrando em "${text}"`);
  }
}

test('detector de jargão pega os termos proibidos', () => {
  for (const bad of ['Conexão P2P', 'mesh ok', 'ICE candidate', 'WebRTC', 'o Swarm', 'Sala Efêmera', 'signaling']) {
    assert.ok(JARGON.some((re) => re.test(bad)), bad);
  }
  for (const ok of ['Conexão direta', 'Serviço', 'Notícias', 'Salas Temporárias']) {
    assert.ok(!JARGON.some((re) => re.test(ok)), ok);
  }
});

test('contador de frases', () => {
  assert.equal(sentenceCount('Ligar câmera'), 1);
  assert.equal(sentenceCount('Uma frase. Outra frase!'), 2);
  assert.equal(sentenceCount('Reconectando… tentativa 2 de 5'), 2);
  assert.equal(sentenceCount('Versão 1.5 do app'), 1);
});

// --- T19: estados vazios ----------------------------------------------------

test('estados vazios: sem jargão', () => {
  assertNoJargon('emptyStates', emptyStates);
});

test('estados vazios: título e corpo curtos (corpo ≤ 2 frases)', () => {
  const all = [...Object.values(emptyStates.EMPTY_STATES), emptyStates.textChannelEmpty('geral')];
  for (const s of all) {
    assert.ok(s.title.length > 0 && s.title.length <= 40, s.title);
    assert.ok(sentenceCount(s.body) <= 2, s.body);
    assert.doesNotMatch(s.title, /\.$/, `título sem ponto final: ${s.title}`);
  }
});

test('estado vazio sem servidor mantém o texto aprovado de App.tsx', () => {
  const s = emptyStates.EMPTY_STATES.noServers;
  assert.equal(s.title, 'Crie seu primeiro servidor');
  assert.equal(s.action, 'Criar servidor');
  assert.equal(s.secondaryAction, 'Tenho um convite');
});

test('sala de voz vazia convida alguém', () => {
  assert.match(emptyStates.EMPTY_STATES.voiceRoomAlone.body, /convide/i);
});

test('canal de texto vazio usa o nome do canal', () => {
  const s = emptyStates.textChannelEmpty('geral');
  assert.equal(s.title, 'Bem-vindo a #geral');
});

// --- T20: erros -------------------------------------------------------------

test('erros: sem jargão', () => {
  assertNoJargon('errors', errors);
});

test('erros: no máximo 2 frases e o aviso de queda não se repete por tentativa', () => {
  for (const text of collectStrings(errors.ERRORS)) {
    assert.ok(sentenceCount(text) <= 2, text);
  }
  // O texto da queda é fixo: não leva número de tentativa.
  assert.doesNotMatch(collectStrings(errors.ERRORS.connectionLost).join(' '), /\d/);
});

test('erros: tentativa de reconexão formata X de N (padrão 5)', () => {
  assert.equal(errors.RECONNECT_MAX_ATTEMPTS, 5);
  assert.equal(errors.reconnectAttempt(2), 'Tentativa 2 de 5');
  assert.equal(errors.reconnectAttempt(3, 8), 'Tentativa 3 de 8');
  assert.equal(errors.ERRORS.reconnectFailed.action, 'Reconectar');
});

test('erros: sala cheia e avatar usam os limites passados', () => {
  assert.match(errors.roomFull(6), /máximo de 6 pessoas/);
  assert.match(errors.avatarTooLarge(), /5 MB/);
  assert.match(errors.avatarTooLarge(2), /2 MB/);
  assert.equal(errors.ERRORS.avatarHint, 'PNG, JPG ou GIF, até 5 MB.');
  assert.match(errors.ERRORS.avatarInvalidType, /PNG, JPG ou GIF\.$/);
});

// --- T21: tooltips ----------------------------------------------------------

test('tooltips: sem jargão', () => {
  assertNoJargon('tooltips', tooltips);
});

test('tooltips: 1 frase, sem ponto final, curtos', () => {
  const texts = collectStrings(tooltips);
  for (const text of texts) {
    assert.equal(sentenceCount(text), 1, `mais de uma frase: "${text}"`);
    assert.doesNotMatch(text, /[.…]$/, `tooltip termina com ponto: "${text}"`);
    assert.doesNotMatch(text, /\.\./, `ponto duplo: "${text}"`);
    assert.ok(text.length <= 60, `tooltip longo demais: "${text}"`);
    assert.match(text, /^[A-ZÀ-Ú0-9]/, `começa com maiúscula: "${text}"`);
  }
});

test('tooltips: cobrem os botões pedidos', () => {
  const required = [
    'micMute', 'micUnmute', 'cameraOn', 'cameraOff', 'screenShareStart', 'screenShareStop',
    'leaveCall', 'settings', 'fullscreenEnter', 'fullscreenExit', 'chatOpen', 'chatClose',
    'reconnect', 'pushToTalkEnable', 'pushToTalkDisable', 'moreOptions',
  ];
  for (const key of required) assert.ok(key in tooltips.TOOLTIPS, key);
});

test('tooltips: funções com estado e variáveis', () => {
  assert.equal(tooltips.micTooltip(true), 'Ativar microfone');
  assert.equal(tooltips.micTooltip(false), 'Desativar microfone');
  assert.equal(tooltips.cameraTooltip(true), 'Ligar câmera');
  assert.equal(tooltips.cameraTooltip(false), 'Desligar câmera');
  assert.equal(tooltips.withShortcut('Desativar microfone', 'M'), 'Desativar microfone (M)');
  assert.equal(tooltips.chatTooltip(true, 3), 'Fechar chat');
  assert.equal(tooltips.chatTooltip(false, 0), 'Abrir chat e participantes');
  assert.equal(tooltips.chatTooltip(false, 1), 'Abrir chat (1 mensagem nova)');
  assert.equal(tooltips.chatTooltip(false, 4), 'Abrir chat (4 mensagens novas)');
  assert.equal(tooltips.presenceModeTooltip('Ausente'), 'Seu status: Ausente (clique para mudar)');
  assert.equal(tooltips.peerMuted('Ana'), 'Ana está com o microfone desligado');
});

// --- T22: onboarding --------------------------------------------------------

test('onboarding: sem jargão', () => {
  assertNoJargon('onboarding', onboarding);
});

test('onboarding: 3 passos na ordem combinada, corpo ≤ 2 frases', () => {
  const steps = onboarding.ONBOARDING_STEPS;
  assert.deepEqual(steps.map((s) => s.id), ['welcome', 'join-voice', 'call-controls']);
  assert.match(steps[0].body, /servidor/);
  assert.match(steps[1].title, /sala de voz/);
  assert.match(steps[2].title, /controles/);
  for (const s of steps) assert.ok(sentenceCount(s.body) <= 2, s.body);
  assert.equal(new Set(steps.map((s) => s.id)).size, steps.length);
});

test('onboarding: botões e progresso', () => {
  assert.equal(onboarding.ONBOARDING.next, 'Próximo');
  assert.equal(onboarding.ONBOARDING.skip, 'Pular');
  assert.equal(onboarding.ONBOARDING.done, 'Concluir');
  assert.equal(onboarding.onboardingProgress(1), 'Passo 1 de 3');
  assert.equal(onboarding.onboardingProgress(2, 4), 'Passo 2 de 4');
  assert.equal(onboarding.onboardingPrimaryAction(1), 'Próximo');
  assert.equal(onboarding.onboardingPrimaryAction(2), 'Próximo');
  assert.equal(onboarding.onboardingPrimaryAction(3), 'Concluir');
});

// --- T23: rótulos sem jargão, contadores e status ---------------------------

test('rótulos: sem jargão', () => {
  assertNoJargon('labels', labels);
});

test('rótulos: nomes novos das seções', () => {
  assert.equal(labels.LABELS.temporaryRooms, 'Salas Temporárias');
  assert.equal(labels.LABELS.newTemporaryRoom, 'Nova sala temporária');
  assert.equal(labels.LABELS.directConnection, 'Conexão direta');
  assert.equal(labels.LABELS.roomCardBadge, 'Conexão direta');
});

test('rótulos: contadores dizem o que contam', () => {
  assert.equal(labels.inRoomCount(3), '3 na sala');
  assert.equal(labels.onlineInServerCount(5), '5 online no servidor');
  assert.equal(labels.inCallCount(2, 6), '2/6 na chamada');
  assert.equal(labels.inCallCountAria(2, 6), '2 de 6 pessoas na chamada');
  assert.equal(labels.activeTemporaryRooms(1), '1 ativa');
  assert.equal(labels.activeTemporaryRooms(0), '0 ativas');
  assert.equal(labels.archivedTemporaryRooms(2), 'Arquivadas (2)');
});

test('rótulos: status de conexão cobre SignalingStatus e cai em Desconectado', () => {
  for (const s of ['connecting', 'connected', 'reconnecting', 'closed', 'rejected']) {
    assert.ok(s in labels.LABELS.status, s);
  }
  assert.equal(labels.connectionStatusLabel('connected'), 'Conectado');
  assert.equal(labels.connectionStatusLabel('reconnecting'), 'Reconectando…');
  assert.equal(labels.connectionStatusLabel('qualquer'), 'Desconectado');
  assert.equal(labels.connectionStatusLabel('toString'), 'Desconectado');
});

// --- T24: papel no servidor, avisos de chamada, exclusão de servidor --------

test('papel no servidor substitui "Verificado"', () => {
  assert.equal(labels.roleBadge('owner'), 'Dono');
  assert.equal(labels.roleBadge('admin'), 'Admin');
  assert.equal(labels.roleBadge('member'), 'Membro');
  const all = collectStrings(labels).join('\n');
  assert.doesNotMatch(all, /verificado/i);
  for (const t of Object.values(labels.ROLE_BADGE_TOOLTIP)) {
    assert.equal(sentenceCount(t), 1, t);
    assert.doesNotMatch(t, /\.$/, t);
  }
});

test('aviso fixo de chat não salvo', () => {
  assert.match(labels.CALL_CHAT_NOTICE, /não são salvas/);
  assert.equal(sentenceCount(labels.CALL_CHAT_NOTICE), 1);
});

test('avisos de entrada/saída na chamada', () => {
  assert.equal(labels.userJoinedCall('Ana'), 'Ana entrou na chamada');
  assert.equal(labels.userLeftCall('Ana'), 'Ana saiu da chamada');
  assert.equal(labels.callStarted('Ana', 'Sala de voz'), 'Ana começou uma chamada em Sala de voz');
  assert.equal(labels.joinNames([]), '');
  assert.equal(labels.joinNames(['Ana']), 'Ana');
  assert.equal(labels.joinNames(['Ana', 'Bia']), 'Ana e Bia');
  assert.equal(labels.joinNames(['Ana', 'Bia', 'Caio']), 'Ana, Bia e Caio');
  assert.equal(labels.youJoinedCall([]), 'Você entrou na chamada. Ninguém mais por aqui ainda.');
  assert.equal(labels.youJoinedCall(['Ana', 'Bia']), 'Você entrou na chamada com Ana e Bia.');
});

test('excluir servidor: título, confirmação pelo nome e aviso irreversível', () => {
  assert.equal(labels.deleteServerTitle('Galera'), 'Excluir "Galera"?');
  assert.equal(labels.deleteServerConfirmPrompt('Galera'), 'Digite Galera para confirmar');
  assert.equal(labels.serverDeleted('Galera'), '"Galera" foi excluído.');
  assert.match(labels.DELETE_SERVER.warning, /Não dá para desfazer/);
  assert.ok(sentenceCount(labels.DELETE_SERVER.warning) <= 2);
  assert.equal(labels.DELETE_SERVER.confirm, 'Excluir servidor');
  assert.equal(labels.DELETE_SERVER.cancel, 'Cancelar');
});

test('index reexporta todos os módulos sem colisão de nomes', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/copy/index.ts', import.meta.url), 'utf8');
  const files = ['emptyStates', 'errors', 'tooltips', 'onboarding', 'labels', 'systemLines', 'screenShareText'];
  for (const f of files) assert.ok(src.includes(`export * from './${f}';`), f);
  const names = [emptyStates, errors, tooltips, onboarding, labels, systemLines, screenShareText].flatMap((m) => Object.keys(m));
  assert.equal(new Set(names).size, names.length, 'nomes exportados repetidos entre módulos');
});

test('aviso de chat salvo (T7) e o de chat não salvo coexistem', () => {
  assert.match(labels.CALL_CHAT_SAVED_NOTICE, /ficam salvas/);
  assert.match(labels.CALL_CHAT_SAVED_NOTICE, /membros/);
  assert.equal(sentenceCount(labels.CALL_CHAT_SAVED_NOTICE), 1);
  assert.notEqual(labels.CALL_CHAT_SAVED_NOTICE, labels.CALL_CHAT_NOTICE);
});

// --- Chaves pendentes da integração -----------------------------------------

test('linhas de sistema: sem jargão, sem imports e com o nome', async () => {
  assertNoJargon('systemLines', systemLines);
  assert.equal(systemLines.userJoinedRoomLine('Ana'), 'Ana entrou na sala');
  assert.equal(systemLines.userLeftRoomLine('Ana'), 'Ana saiu da sala');
  const src = (await import('node:fs')).readFileSync(new URL('../src/copy/systemLines.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /^\s*import\s/m, 'systemLines.ts não pode ter imports');
});

test('chaves pendentes: tooltips e rótulos', () => {
  const t = tooltips.TOOLTIPS;
  assert.equal(t.logout, 'Sair da conta');
  assert.equal(t.joinWithMicOn, 'Entrar com microfone ligado');
  assert.equal(t.joinWithMicOff, 'Entrar com microfone desligado');
  assert.equal(t.joinWithCameraOn, 'Entrar com câmera ligada');
  assert.equal(t.joinWithCameraOff, 'Entrar com câmera desligada');
  const l = labels.LABELS;
  assert.equal(l.temporaryRoomAria('React'), 'Sala temporária: React');
  assert.ok(l.temporaryRoomIdle.length > 0);
  assert.deepEqual([l.dockMic, l.dockCamera, l.dockScreen, l.dockChat, l.dockMore], ['Microfone', 'Câmera', 'Tela', 'Chat', 'Mais']);
  assert.equal(l.pushToTalkMenuItem, 'Falar só segurando uma tecla');
  assert.equal(l.micBadgeMuted, 'MUTADO');
  assert.equal(l.micBadgeUnavailable, 'SEM MIC');
  assert.equal(l.directShort, 'Direta');
  assert.equal(l.qualityTarget, 'Qualidade de vídeo');
  assert.equal(l.changePhoto, 'Trocar foto');
  assert.equal(l.uploadingPhoto, 'Enviando…');
  assert.equal(l.joinCallAction, 'Entrar');
  assert.equal(l.invitePeople, 'Convidar pessoas');
});

// --- T25: chaves para o bugfixer --------------------------------------------

test('T25: ocupação, tópicos e renomear servidor', () => {
  assert.equal(labels.LABELS.inVoiceNow(3), '3 em chamada agora');
  assert.equal(labels.LABELS.joinTopic, 'Participar');
  assert.equal(labels.LABELS.joinedTopic, 'Participando');
  assert.equal(labels.LABELS.renameServer, 'Renomear servidor');
  assert.equal(labels.RENAME_SERVER.title, 'Renomear servidor');
  assert.equal(labels.RENAME_SERVER.save, 'Salvar');
  assert.equal(labels.RENAME_SERVER.cancel, 'Cancelar');
  assert.equal(labels.serverRenamed('Galera'), 'Agora o servidor se chama "Galera".');
});

test('T25: erros de renomear e do chat salvo da chamada', () => {
  for (const e of [errors.ERRORS.renameServerFailed, errors.ERRORS.callChatSendFailed, errors.ERRORS.callChatLoadFailed]) {
    assert.ok(e.title.length > 0 && !e.title.endsWith('.'), e.title);
    assert.ok(sentenceCount(e.body) <= 2, e.body);
    assert.ok(e.action.length > 0);
  }
  assert.equal(errors.ERRORS.callChatSendFailed.action, 'Reenviar');
});

// --- T25: jargão restante nos componentes corrigidos ------------------------

test('T25: textos novos sem jargão', () => {
  assertNoJargon('labels (T25)', {
    a: labels.SETTINGS_COPY, b: labels.SUMMARY_COPY, c: labels.COLLAB_COPY,
    d: labels.bitratePerPerson(4), e: labels.assistantsCount(5), f: labels.collabConnected(2, 3),
    g: labels.peopleCount(1), h: labels.peopleCount(4),
  });
  assert.equal(labels.bitratePerPerson(4), '4 Mbps por pessoa');
  assert.equal(labels.assistantsCount(5), 'Assistentes do Velt (5)');
  assert.equal(labels.collabConnected(2, 3), '2/3 conectados');
  assert.equal(labels.peopleCount(1), '1 pessoa');
  assert.equal(labels.peopleCount(4), '4 pessoas');
});

test('T25: componentes corrigidos não mostram P2P/Swarm/TL;DR/DataChannel/peers em texto', async () => {
  const { readFileSync } = await import('node:fs');
  const files = [
    'SettingsModal.tsx', 'layout/TextChannelView.tsx', 'layout/FriendsView.tsx',
    'QualityIndicator.tsx', 'CollabWorkspace.tsx',
  ];
  // Texto de usuário = literal entre aspas/crases, texto JSX entre > e < (inclusive
  // ao redor de {expressões}) ou linha só de texto JSX quebrada em várias linhas.
  const literal = /(['"`])((?:(?!\1).)*)\1|>([^<>]+)<|^([^=(){};<>'"`]+)$/g;
  const bad = /\b(P2P|Swarm|TL;DR|DataChannel|WebRTC|peers?|mesh)\b|Ef[êe]mer/i;
  for (const f of files) {
    const src = readFileSync(new URL(`../src/components/${f}`, import.meta.url), 'utf8');
    src.split(/\r?\n/).forEach((line, i) => {
      const code = line.trim();
      if (/^(\/\/|\*|\/\*|\{\/\*|import\b|\} from)/.test(code)) return;
      for (const m of code.matchAll(literal)) {
        const text = (m[2] ?? m[3] ?? m[4] ?? '').replace(/\{[^}]*\}/g, ' ').trim();
        // Ignora chaves/ids técnicos (sem espaço e só minúsculas/hífen), ex.: 'swarm', 'velt-collab'.
        if (/^[a-z0-9_.:\/-]*$/.test(text)) continue;
        assert.doesNotMatch(text, bad, `${f}:${i + 1}: "${text}"`);
      }
    });
  }
});

// --- T25: TODO(copy) restantes ----------------------------------------------

test('T25: validação do nome do servidor e abas do quadro', () => {
  assert.equal(labels.RENAME_SERVER.hint, 'De 1 a 64 caracteres.');
  assert.equal(errors.ERRORS.serverNameEmpty, 'Digite um nome para o servidor.');
  assert.equal(errors.ERRORS.serverNameTooLong(64), 'O nome pode ter até 64 caracteres.');
  assert.equal(errors.ERRORS.serverNameTooLong(), 'O nome pode ter até 64 caracteres.');
  assert.equal(labels.COLLAB_TABS.whiteboard, 'Quadro');
  assert.equal(labels.COLLAB_TABS.code, 'Código ao vivo');
});

test('T25: qualidade da conexão', () => {
  assert.equal(labels.QUALITY_COPY.measuring, 'Medindo…');
  assert.equal(labels.jitterLabel(12.4), 'variação 12 ms');
});

// --- T29/T36/T37: chamada grande, destaque, compartilhar tela e edição ------

test('T29/T36/T37: sem jargão e textos formatados', () => {
  assertNoJargon('labels (T29/T36/T37)', {
    a: labels.LARGE_CALL_NOTICE, b: labels.spotlightAria, c: labels.SCREEN_SHARE_COPY, d: labels.COLLAB_LOCK_COPY,
  });
  assert.ok(sentenceCount(labels.LARGE_CALL_NOTICE) <= 2);
  assert.match(labels.LARGE_CALL_NOTICE, /4 pessoas/);
  assert.equal(labels.spotlightAria('Ana'), 'Em destaque: Ana');
  const s = labels.SCREEN_SHARE_COPY;
  assert.equal(s.youAreSharing, 'Você está compartilhando a tela');
  assert.equal(s.stop, 'Parar');
  assert.equal(s.someoneSharing('Ana'), 'Ana está compartilhando a tela');
  assert.equal(sentenceCount(s.systemAudioUnsupported), 1);
  assert.ok(sentenceCount(s.pickerCancelled) <= 2);
  const c = labels.COLLAB_LOCK_COPY;
  assert.equal(c.editingBy('Ana'), 'Ana está editando');
  assert.equal(c.startEditing, 'Editar');
  assert.equal(c.releaseEditing, 'Liberar');
  assert.ok(c.lockReleased.length > 0);
});

// --- T19/T27: acabamento ----------------------------------------------------

test('T19/T27: novas chaves de acabamento', () => {
  assert.equal(emptyStates.EMPTY_STATES.nobodyOnline.title, 'Ninguém online agora');
  assert.ok(sentenceCount(emptyStates.EMPTY_STATES.nobodyOnline.body) <= 2);
  assert.equal(labels.LABELS.createFirstServerButton, 'Criar primeiro servidor');
  assert.equal(labels.COLLAB_LOCK_COPY.youAreEditing, 'Você está editando');
  assertNoJargon('screenShareText', screenShareText);
  assert.equal(screenShareText.SCREEN_SHARE_AUDIO.audioNotCaptured, 'Este navegador não envia o som da tela, só a imagem.');
});

test('copy sem imports onde o node --test carrega direto', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['systemLines.ts', 'screenShareText.ts']) {
    const src = readFileSync(new URL(`../src/copy/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /^\s*(import|export .* from)\s/m, `${f} não pode importar nada`);
  }
});

test('nenhum TODO(copy) sobrando em src', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
    );
  const pending = walk(fileURLToPath(new URL('../src/', import.meta.url))).filter((f) =>
    readFileSync(f, 'utf8').includes('TODO(copy)'),
  );
  assert.deepEqual(pending, []);
});

// --- T23: sugestões do assistente (src/swarm) sem jargão --------------------

test('T23: textos de src/swarm sem P2P/Swarm/peers/malha/efêmero', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dir = fileURLToPath(new URL('../src/swarm/', import.meta.url));
  const literal = /(['"`])((?:(?!\1).)*)\1/g;
  const bad = /\b(P2P|Swarm|TL;DR|DataChannel|WebRTC|peers?|mesh|malha|sinaliza\w*)\b|ef[êe]mer/i;
  for (const name of readdirSync(dir).filter((f) => /\.tsx?$/.test(f))) {
    readFileSync(join(dir, name), 'utf8').split(/\r?\n/).forEach((line, i) => {
      const code = line.trim();
      if (/^(\/\/|\*|\/\*|import\b|\} from|export \{)/.test(code) || /console\.\w+\(/.test(code)) return;
      for (const m of code.matchAll(literal)) {
        const text = m[2].replace(/\$\{[^}]*\}/g, ' ').trim();
        // ids/chaves técnicos: sem espaço, minúsculas, pontos ou hífens (ex.: 'swarm-', 'velt.swarm.v1')
        const bare = m[2].replace(/\$\{[^}]*\}/g, '');
        if (/^[a-z0-9_.:\/-]*$/.test(bare) || !/\s/.test(text)) continue;
        assert.doesNotMatch(text, bad, `swarm/${name}:${i + 1}: "${text}"`);
      }
    });
  }
});

// --- T38/T16: exportar conversa e rótulos distintos do perfil ---------------

test('T38: textos do exportar conversa', () => {
  const e = labels.EXPORT_COPY;
  assert.equal(e.button, 'Exportar conversa');
  assert.equal(e.tooltip, 'Baixar o histórico deste canal (arquivo JSON)');
  assert.equal(e.exporting, 'Exportando…');
  assert.ok(sentenceCount(e.failed) <= 2);
  assertNoJargon('EXPORT_COPY', e);
});

test('T16: botões de perfil do topo e da lateral têm rótulos diferentes', () => {
  assert.equal(tooltips.TOOLTIPS.profileAndSettings, 'Seu perfil e configurações');
  assert.equal(tooltips.TOOLTIPS.accountSettings, 'Abrir configurações da conta');
  assert.notEqual(tooltips.TOOLTIPS.accountSettings, tooltips.TOOLTIPS.profileAndSettings);
});
