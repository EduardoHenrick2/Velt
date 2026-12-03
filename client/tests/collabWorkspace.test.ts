// Testes unitários do Workspace Colaborativo P2P (Whiteboard, Live Code, Replay e DataChannel).
// Rodar: npm run test:unit
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const testsDir = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(testsDir, '../src');

// Permite importar peerMesh.ts diretamente no Node test runner (alias @/, enum em protocol.ts e import.meta.env).
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const target = path.resolve(srcRoot, `${specifier.slice(2)}.ts`);
      return { url: pathToFileURL(target).href, shortCircuit: true };
    }
    if (
      context.parentURL?.includes('/client/src/') &&
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !specifier.endsWith('.ts')
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('/src/types/protocol.ts') || url.endsWith('\\src\\types\\protocol.ts')) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      });
      return { format: 'module', source: transpiled.outputText, shortCircuit: true };
    }
    if (
      url.endsWith('/src/lib/debugLog.ts') ||
      url.endsWith('\\src\\lib\\debugLog.ts') ||
      url.endsWith('/src/services/webrtcConfig.ts') ||
      url.endsWith('\\src\\services\\webrtcConfig.ts')
    ) {
      const raw = readFileSync(fileURLToPath(url), 'utf8').replaceAll(
        'import.meta.env',
        '({ DEV: false, VITE_SIGNALING_URL: "ws://localhost:8080" })',
      );
      const transpiled = ts.transpileModule(raw, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      });
      return { format: 'module', source: transpiled.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

// Dinâmico: collabWorkspace.ts importa collabCodeLock sem extensão (resolvido pelo hook acima).
const {
  DEFAULT_CODE_SNIPPETS,
  applyCodePatch,
  applyRemotePacket,
  collabReducer,
  computeCodePatch,
  createInitialCollabState,
  getDisplayedSnapshot,
  getStrokeSamplingConfig,
  offsetToLineCol,
  sampleStrokePoints,
} = await import('../src/services/collabWorkspace.ts');

const peerMeshMod = await import('../src/services/peerMesh.ts');
const { createPeerMesh, parseCollabPacket, serializeCollabPacket } = peerMeshMod;
type CollabPacket = import('../src/services/peerMesh.ts').CollabPacket;

// ---------------------------------------------------------------------------
// 1. Helpers puros do Whiteboard, Live Code & Replay
// ---------------------------------------------------------------------------

test('getStrokeSamplingConfig e sampleStrokePoints adaptam amostragem para Economia de Dados', () => {
  const highCfg = getStrokeSamplingConfig({
    dataSaver: false,
    adaptiveQuality: '1080p',
    qualityPriority: 'quality',
  });
  const saverCfg = getStrokeSamplingConfig({
    dataSaver: true,
    adaptiveQuality: '1080p',
    qualityPriority: 'quality',
  });

  assert.equal(highCfg.tier, 'high');
  assert.equal(saverCfg.tier, 'saver');
  assert.ok(saverCfg.batchIntervalMs > highCfg.batchIntervalMs);
  assert.ok(saverCfg.minDistancePx > highCfg.minDistancePx);

  // Gera curva com 100 pontos próximos (~2px entre si)
  const denseStroke = Array.from({ length: 100 }, (_, i) => ({
    x: i * 2,
    y: Math.sin(i / 6) * 18,
  }));

  const sampledHigh = sampleStrokePoints(denseStroke, highCfg);
  const sampledSaver = sampleStrokePoints(denseStroke, saverCfg);

  assert.ok(sampledSaver.length < sampledHigh.length);
  assert.deepEqual(sampledSaver[0], { x: 0, y: 0 });
  assert.equal(sampledSaver[sampledSaver.length - 1].x, denseStroke[99].x);
});

test('whiteboard reducer: traços, desfazer, sticky notes e limpar registram histórico de Replay', () => {
  let state = createInitialCollabState({ now: 1_000, authorName: 'Ana' });
  assert.equal(state.timeline.length, 1);

  state = collabReducer(state, {
    type: 'ADD_STROKE',
    ts: 1_100,
    stroke: {
      id: 'stroke-1',
      authorId: 'u1',
      authorName: 'Ana',
      tool: 'pen',
      color: '#06d6f0',
      width: 4,
      points: [
        { x: 10, y: 20 },
        { x: 40, y: 60 },
      ],
      createdAt: 1_100,
    },
  });
  assert.equal(state.strokes.length, 1);
  assert.equal(state.timeline.length, 2);
  assert.equal(state.timeline[1].kind, 'stroke');

  // Deduplicação por id
  const deduped = collabReducer(state, {
    type: 'ADD_STROKE',
    stroke: state.strokes[0],
  });
  assert.equal(deduped, state);

  state = collabReducer(state, {
    type: 'ADD_NOTE',
    ts: 1_200,
    note: {
      id: 'note-1',
      x: 100,
      y: 120,
      text: 'Revisar ICE',
      color: '#f59e0b',
      authorId: 'u1',
      authorName: 'Ana',
      updatedAt: 1_200,
    },
  });
  assert.equal(state.notes.length, 1);
  assert.equal(state.timeline.length, 3);
  assert.equal(state.timeline[2].kind, 'note');

  // Movimento intermediário com recordReplay=false não polui a timeline
  state = collabReducer(state, {
    type: 'MOVE_NOTE',
    noteId: 'note-1',
    x: 180,
    y: 210,
    authorName: 'Ana',
    recordReplay: false,
    ts: 1_250,
  });
  assert.equal(state.notes[0].x, 180);
  assert.equal(state.timeline.length, 3);

  state = collabReducer(state, {
    type: 'UPDATE_NOTE',
    noteId: 'note-1',
    text: 'Revisar ICE + TURN',
    authorName: 'Ana',
    ts: 1_300,
  });
  assert.equal(state.notes[0].text, 'Revisar ICE + TURN');
  assert.equal(state.timeline.length, 4);

  // Desfazer traço e remover nota também funcionam e preservam histórico
  let undoState = collabReducer(state, {
    type: 'UNDO_STROKE',
    strokeId: 'stroke-1',
    authorName: 'Ana',
    ts: 1_350,
  });
  assert.equal(undoState.strokes.length, 0);
  undoState = collabReducer(undoState, {
    type: 'DELETE_NOTE',
    noteId: 'note-1',
    authorName: 'Ana',
    ts: 1_360,
  });
  assert.equal(undoState.notes.length, 0);

  state = collabReducer(state, {
    type: 'CLEAR_BOARD',
    authorName: 'Ana',
    ts: 1_400,
  });
  assert.equal(state.strokes.length, 0);
  assert.equal(state.notes.length, 0);
  assert.equal(state.timeline.length, 5);
  assert.equal(state.timeline[4].kind, 'clear');

  // Snapshots anteriores permaneceram imutáveis no Replay
  assert.equal(state.timeline[3].stateSnapshot.strokes.length, 1);
  assert.equal(state.timeline[3].stateSnapshot.notes.length, 1);
  assert.equal(state.timeline[3].stateSnapshot.notes[0].text, 'Revisar ICE + TURN');
});

test('Live Code: computeCodePatch, applyCodePatch e offsetToLineCol funcionam com precisão', () => {
  const before = 'const a = 1;\nconst b = 2;\nreturn a + b;';
  const after = 'const a = 1;\nconst beta = 42;\nreturn a + beta;';

  const patch = computeCodePatch(before, after);
  assert.ok(patch);
  assert.equal(applyCodePatch(before, patch), after);
  assert.equal(computeCodePatch(before, before), null);

  assert.deepEqual(offsetToLineCol(after, 0), { line: 1, col: 1 });
  const betaOffset = after.indexOf('beta');
  assert.deepEqual(offsetToLineCol(after, betaOffset), { line: 2, col: 7 });
});

test('Replay ("Voltar no Tempo"): scrubber e play preservam estado ao vivo e atualizações remotas', () => {
  let state = createInitialCollabState({ language: 'typescript', now: 2_000, authorName: 'Bruno' });
  state = collabReducer(state, {
    type: 'SET_CODE',
    code: 'const step = 1;',
    authorName: 'Bruno',
    ts: 2_100,
  });
  state = collabReducer(state, {
    type: 'SET_CODE',
    code: 'const step = 2;',
    authorName: 'Bruno',
    ts: 2_200,
  });

  // Entra no modo replay e volta para o passo 1 ('const step = 1;')
  state = collabReducer(state, { type: 'TOGGLE_REPLAY', active: true });
  assert.equal(state.replay.active, true);
  assert.equal(state.replay.index, 2);

  state = collabReducer(state, { type: 'STEP_REPLAY', delta: -1 });
  assert.equal(state.replay.index, 1);
  assert.equal(getDisplayedSnapshot(state).code, 'const step = 1;');

  // Enquanto vê o replay, outro peer envia um novo traço ao vivo
  state = applyRemotePacket(
    state,
    'peer-caio',
    {
      kind: 'wb:stroke',
      ts: 2_300,
      stroke: {
        id: 'caio-stroke-1',
        authorId: 'peer-caio',
        authorName: 'Caio',
        tool: 'rect',
        color: '#a855f7',
        width: 4,
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 50 },
        ],
        createdAt: 2_300,
      },
    },
    'Caio',
  );

  // Durante o replay a visualização continua no snapshot escolhido
  assert.equal(getDisplayedSnapshot(state).strokes.length, 0);
  // Ao clicar Play estando no fim, reinicia de 0
  state = collabReducer(state, { type: 'SET_REPLAY_INDEX', index: state.timeline.length - 1 });
  state = collabReducer(state, { type: 'SET_REPLAY_PLAYING', playing: true });
  assert.equal(state.replay.playing, true);
  assert.equal(state.replay.index, 0);
  assert.equal(getDisplayedSnapshot(state).code, DEFAULT_CODE_SNIPPETS.typescript);

  // Ao sair do replay, volta ao estado ao vivo completo (com o traço de Caio!)
  state = collabReducer(state, { type: 'TOGGLE_REPLAY', active: false });
  assert.equal(state.replay.active, false);
  assert.equal(getDisplayedSnapshot(state).strokes.length, 1);
  assert.equal(getDisplayedSnapshot(state).code, 'const step = 2;');
});

test('applyRemotePacket aplica cursores remotos, modo, patch de código, sync e PRUNE_PEER', () => {
  let state = createInitialCollabState({ now: 3_000, authorName: 'Ana' });

  state = applyRemotePacket(
    state,
    'peer-1',
    {
      kind: 'code:full',
      code: 'fn main() {}',
      language: 'rust',
      authorName: 'Placeholder',
      version: 3,
      ts: 3_100,
    },
    'Diego',
  );
  assert.equal(state.language, 'rust');
  assert.equal(state.code, 'fn main() {}');
  assert.equal(state.timeline[state.timeline.length - 1].author, 'Diego');

  state = applyRemotePacket(
    state,
    'peer-1',
    {
      kind: 'code:cursor',
      line: 1,
      col: 12,
      authorName: 'Placeholder',
      ts: 3_150,
    },
    'Diego',
  );
  assert.equal(state.remoteCursors['peer-1']?.authorName, 'Diego');
  assert.equal(state.remoteCursors['peer-1']?.line, 1);
  assert.equal(state.remoteCursors['peer-1']?.col, 12);

  state = applyRemotePacket(
    state,
    'peer-1',
    {
      kind: 'workspace:mode',
      mode: 'code',
      authorName: 'Placeholder',
      ts: 3_200,
    },
    'Diego',
  );
  assert.equal(state.remoteModes['peer-1']?.mode, 'code');

  state = collabReducer(state, { type: 'PRUNE_PEER', userId: 'peer-1' });
  assert.equal(state.remoteCursors['peer-1'], undefined);
  assert.equal(state.remoteModes['peer-1'], undefined);
});

// ---------------------------------------------------------------------------
// 2. Codec de CollabPacket e transporte DataChannel em peerMesh.ts
// ---------------------------------------------------------------------------

test('parseCollabPacket valida todas as variantes e rejeita payloads corrompidos', () => {
  const packets: CollabPacket[] = [
    {
      kind: 'wb:stroke',
      ts: 10,
      stroke: {
        id: 's1',
        authorId: 'u1',
        authorName: 'Ana',
        tool: 'highlight',
        color: '#06d6f0',
        width: 8,
        points: [{ x: 1, y: 2 }],
        createdAt: 10,
      },
    },
    { kind: 'wb:undo', strokeId: 's1', authorName: 'Ana', ts: 11 },
    { kind: 'wb:clear', authorName: 'Ana', ts: 12 },
    {
      kind: 'note:add',
      ts: 13,
      note: {
        id: 'n1',
        x: 5,
        y: 6,
        text: 'Oi',
        color: '#10b981',
        authorId: 'u1',
        authorName: 'Ana',
        updatedAt: 13,
      },
    },
    { kind: 'note:move', noteId: 'n1', x: 15, y: 25, authorName: 'Ana', ts: 14 },
    { kind: 'note:update', noteId: 'n1', text: 'Atualizada', authorName: 'Ana', ts: 15 },
    { kind: 'note:delete', noteId: 'n1', authorName: 'Ana', ts: 16 },
    { kind: 'code:full', code: 'x = 1', language: 'python', authorName: 'Ana', version: 1, ts: 17 },
    { kind: 'code:patch', from: 4, to: 5, insert: '2', authorName: 'Ana', version: 2, ts: 18 },
    { kind: 'code:cursor', line: 1, col: 5, authorName: 'Ana', ts: 19 },
    { kind: 'workspace:mode', mode: 'whiteboard', authorName: 'Ana', ts: 20 },
  ];

  for (const pkt of packets) {
    const parsed = parseCollabPacket(serializeCollabPacket(pkt));
    assert.deepEqual(parsed, pkt);
  }

  assert.equal(parseCollabPacket('not-json{'), null);
  assert.equal(parseCollabPacket(JSON.stringify({ kind: 'unknown', ts: 1 })), null);
  assert.equal(parseCollabPacket(JSON.stringify({ kind: 'code:patch', from: 5, to: 2, insert: 'a', authorName: 'A', version: 1, ts: 1 })), null);
  assert.equal(parseCollabPacket(JSON.stringify({ kind: 'code:cursor', line: 0, col: 1, authorName: 'A', ts: 1 })), null);
});

interface MockDataChannel {
  label: string;
  options: RTCDataChannelInit | undefined;
  readyState: RTCDataChannelState;
  sent: string[];
  closed: boolean;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  send: (data: string) => void;
  close: () => void;
}

class MockRTCPeerConnection {
  signalingState: RTCSignalingState = 'stable';
  connectionState: RTCPeerConnectionState = 'new';
  localDescription: RTCSessionDescription | null = null;
  remoteDescription: RTCSessionDescription | null = null;
  ontrack: ((ev: RTCTrackEvent) => void) | null = null;
  onicecandidate: ((ev: RTCPeerConnectionIceEvent) => void) | null = null;
  onnegotiationneeded: (() => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  channels: MockDataChannel[] = [];
  closed = false;

  createDataChannel(label: string, options?: RTCDataChannelInit): RTCDataChannel {
    const ch: MockDataChannel = {
      label,
      options,
      readyState: 'connecting',
      sent: [],
      closed: false,
      onopen: null,
      onclose: null,
      onerror: null,
      onmessage: null,
      send(data: string) {
        ch.sent.push(data);
      },
      close() {
        ch.closed = true;
        ch.readyState = 'closed';
      },
    };
    this.channels.push(ch);
    return ch as unknown as RTCDataChannel;
  }

  getTransceivers(): RTCRtpTransceiver[] {
    return [];
  }
  getSenders(): RTCRtpSender[] {
    return [];
  }
  addTransceiver(): RTCRtpTransceiver {
    return { receiver: { track: { kind: 'audio' } }, sender: { track: null } } as unknown as RTCRtpTransceiver;
  }
  async setLocalDescription(): Promise<void> {}
  async setRemoteDescription(): Promise<void> {}
  async addIceCandidate(): Promise<void> {}
  restartIce(): void {}
  close(): void {
    this.closed = true;
  }
}

class MockMediaStream {
  id = 'mock-stream';
  getTracks(): MediaStreamTrack[] {
    return [];
  }
}

const origRTCPeerConnection = globalThis.RTCPeerConnection;
const origMediaStream = globalThis.MediaStream;

afterEach(() => {
  globalThis.RTCPeerConnection = origRTCPeerConnection;
  globalThis.MediaStream = origMediaStream;
});

test('createPeerMesh cria DataChannel negociado id=0, envia broadcast e recebe onCollabData', () => {
  const createdPCs: MockRTCPeerConnection[] = [];
  globalThis.MediaStream = MockMediaStream as unknown as typeof MediaStream;
  globalThis.RTCPeerConnection = class extends MockRTCPeerConnection {
    constructor() {
      super();
      createdPCs.push(this);
    }
  } as unknown as typeof RTCPeerConnection;

  const received: Array<{ userId: string; raw: string }> = [];
  const opened: string[] = [];

  const mesh = createPeerMesh(
    {
      sendSignal: () => true,
      getUserId: () => 'local-user',
      isSignalingConnected: () => true,
      callbacks: () => ({
        onCollabData: (userId, raw) => received.push({ userId, raw }),
        onCollabOpen: (userId) => opened.push(userId),
      }),
    },
    null,
    null,
  );

  mesh.handleSignal({
    type: 'user-joined',
    room: 'sala-1',
    sender: 'peer-a',
    payload: { userId: 'peer-a', nickname: 'Ana' },
  } as unknown as import('../src/types/protocol.ts').SignalMessage);

  mesh.handleSignal({
    type: 'user-joined',
    room: 'sala-1',
    sender: 'peer-b',
    payload: { userId: 'peer-b', nickname: 'Bruno' },
  } as unknown as import('../src/types/protocol.ts').SignalMessage);

  assert.equal(createdPCs.length, 2);
  const chA = createdPCs[0].channels[0];
  const chB = createdPCs[1].channels[0];

  assert.equal(chA.label, 'velt-collab');
  assert.deepEqual(chA.options, { negotiated: true, id: 0, ordered: true });

  // Somente peer-a está aberto inicialmente -> sendCollabData envia para 1 peer
  chA.readyState = 'open';
  chA.onopen?.();
  assert.deepEqual(opened, ['peer-a']);

  const payload = serializeCollabPacket({ kind: 'wb:clear', authorName: 'Local', ts: 500 });
  assert.equal(mesh.sendCollabData(payload), 1);
  assert.deepEqual(chA.sent, [payload]);
  assert.deepEqual(chB.sent, []);

  // Recepção de dados do peer-b
  const incoming = serializeCollabPacket({ kind: 'code:cursor', line: 3, col: 4, authorName: 'Bruno', ts: 501 });
  chB.onmessage?.({ data: incoming } as MessageEvent);
  assert.deepEqual(received, [{ userId: 'peer-b', raw: incoming }]);

  mesh.closeAll(false);
  assert.equal(chA.closed, true);
  assert.equal(chB.closed, true);
});

test('createPeerMesh não quebra se mock RTCPeerConnection não tiver createDataChannel', () => {
  globalThis.MediaStream = MockMediaStream as unknown as typeof MediaStream;
  globalThis.RTCPeerConnection = class {
    signalingState = 'stable';
    connectionState = 'new';
    ontrack = null;
    onicecandidate = null;
    onnegotiationneeded = null;
    onconnectionstatechange = null;
    getTransceivers() {
      return [];
    }
    getSenders() {
      return [];
    }
    addTransceiver() {
      return { receiver: { track: { kind: 'audio' } }, sender: { track: null } };
    }
    close() {}
  } as unknown as typeof RTCPeerConnection;

  const mesh = createPeerMesh(
    {
      sendSignal: () => true,
      getUserId: () => 'local-user',
      isSignalingConnected: () => true,
      callbacks: () => ({}),
    },
    null,
    null,
  );

  mesh.handleSignal({
    type: 'user-joined',
    room: 'sala-1',
    sender: 'peer-legacy',
    payload: { userId: 'peer-legacy', nickname: 'Legacy' },
  } as unknown as import('../src/types/protocol.ts').SignalMessage);

  assert.equal(mesh.sendCollabData('{"kind":"wb:clear","authorName":"X","ts":1}'), 0);
  mesh.closeAll(false);
});

// ---------------------------------------------------------------------------
// Concorrência (T36): quadro append-only com lápides e código com trava
// ---------------------------------------------------------------------------

const strokePacket = (id: string, ts = 1): CollabPacket => ({
  kind: 'wb:stroke',
  stroke: {
    id,
    authorId: 'x',
    authorName: 'X',
    tool: 'pen',
    color: '#06d6f0',
    width: 4,
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ],
    createdAt: ts,
  },
  ts,
});

test('quadro: traços duplicados e de duas pessoas ao mesmo tempo ficam todos, uma vez cada', () => {
  let a = createInitialCollabState({ now: 0 });
  let b = createInitialCollabState({ now: 0 });
  // Ana e Bia desenham ao mesmo tempo; cada uma recebe o traço da outra (e um duplicado).
  a = applyRemotePacket(a, 'ana', strokePacket('s-ana'));
  b = applyRemotePacket(b, 'bia', strokePacket('s-bia'));
  a = applyRemotePacket(a, 'bia', strokePacket('s-bia'));
  b = applyRemotePacket(b, 'ana', strokePacket('s-ana'));
  a = applyRemotePacket(a, 'bia', strokePacket('s-bia'));
  assert.deepEqual(a.strokes.map((s) => s.id).sort(), ['s-ana', 's-bia']);
  assert.deepEqual(b.strokes.map((s) => s.id).sort(), ['s-ana', 's-bia']);
});

test('quadro: desfazer que chega antes do traço (fora de ordem) não deixa o traço voltar', () => {
  let s = createInitialCollabState({ now: 0 });
  s = applyRemotePacket(s, 'ana', { kind: 'wb:undo', strokeId: 's1', authorName: 'Ana', ts: 2 });
  s = applyRemotePacket(s, 'ana', strokePacket('s1'));
  assert.equal(s.strokes.length, 0);
});

test('quadro: limpar só apaga o que quem limpou via; traço simultâneo de outra pessoa fica', () => {
  let s = createInitialCollabState({ now: 0 });
  s = applyRemotePacket(s, 'ana', strokePacket('velho'));
  s = applyRemotePacket(s, 'bia', strokePacket('novo-da-bia')); // Ana ainda não tinha visto
  s = applyRemotePacket(s, 'ana', { kind: 'wb:clear', authorName: 'Ana', ts: 5, strokeIds: ['velho'], noteIds: [] });
  assert.deepEqual(s.strokes.map((x) => x.id), ['novo-da-bia']);
  // O "velho" reenviado (sync atrasado) não volta.
  s = applyRemotePacket(s, 'ana', strokePacket('velho'));
  assert.deepEqual(s.strokes.map((x) => x.id), ['novo-da-bia']);
});

test('quadro: limpar de cliente antigo (sem lista) apaga tudo', () => {
  let s = createInitialCollabState({ now: 0 });
  s = applyRemotePacket(s, 'ana', strokePacket('a'));
  s = applyRemotePacket(s, 'ana', { kind: 'wb:clear', authorName: 'Ana', ts: 5 });
  assert.equal(s.strokes.length, 0);
});

test('código: edição de quem não tem a trava é ignorada; quem sai solta a trava', () => {
  let s = createInitialCollabState({ now: 0, code: 'abc' });
  const patch = (insert: string, at = 3): CollabPacket => ({
    kind: 'code:patch',
    from: at,
    to: at,
    insert,
    authorName: 'X',
    version: 1,
    ts: 1,
  });
  s = applyRemotePacket(s, 'ana', { kind: 'code:lock', action: 'acquire', seq: 1, acquiredAt: 10, authorName: 'Ana', ts: 10 }, undefined, 1_000, 'eu');
  s = applyRemotePacket(s, 'bia', patch('B'), undefined, 1_100, 'eu');
  assert.equal(s.code, 'abc', 'Bia não tem a trava');
  s = applyRemotePacket(s, 'ana', patch('A'), undefined, 1_200, 'eu');
  assert.equal(s.code, 'abcA');
  s = collabReducer(s, { type: 'PRUNE_PEER', userId: 'ana' });
  s = applyRemotePacket(s, 'bia', patch('B', 4), undefined, 1_300, 'eu');
  assert.equal(s.code, 'abcAB', 'Ana saiu: a trava ficou livre e a Bia pegou');
});

test('código: pacote code:lock passa pelo parser e lixo é recusado', () => {
  const packet: CollabPacket = { kind: 'code:lock', action: 'release', seq: 3, acquiredAt: 1, authorName: 'Ana', ts: 5 };
  assert.deepEqual(parseCollabPacket(serializeCollabPacket(packet)), packet);
  assert.equal(parseCollabPacket(JSON.stringify({ kind: 'code:lock', action: 'roubar', seq: 1, acquiredAt: 1, authorName: 'A', ts: 1 })), null);
  const clear: CollabPacket = { kind: 'wb:clear', authorName: 'Ana', ts: 1, strokeIds: ['a', 'b'], noteIds: [] };
  assert.deepEqual(parseCollabPacket(serializeCollabPacket(clear)), clear);
});
