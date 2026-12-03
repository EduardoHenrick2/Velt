// client/src/services/collabWorkspace.ts
//
// Motor puro (sem DOM/React) do Workspace Colaborativo P2P do Velt:
// - Whiteboard infinito (traços vetoriais, amostragem adaptativa, sticky notes)
// - Live Code Sync (diff/patch de texto e cursores remotos)
// - Replay de Sessão ("Voltar no Tempo" com snapshots imutáveis e scrubber)
//
// Concorrência (T36): o quadro é append-only por id (traço/nota), idempotente,
// com "lápides" (removedIds) para desfazer/apagar/limpar chegando antes do
// próprio traço; limpar leva a lista do que foi limpo, então um traço desenhado
// ao mesmo tempo por outra pessoa não some. O código tem trava de edição
// (collabCodeLock.ts): edição de quem não tem a trava é ignorada.

import type { AdaptiveQualityPreset, QualityPriority } from '../swarm/profileEngine';
import type {
  CollabLanguage,
  CollabMode,
  CollabPacket,
  CollabPoint,
  CollabStickyNote,
  CollabStroke,
  CollabTool,
} from './peerMesh';
import {
  FREE_LOCK,
  applyCodeEdit,
  applyLockMessage,
  releaseOnLeave,
  resyncDone,
  type CodeLock,
  type LockMessage,
} from './collabCodeLock';

export const COLLAB_COLORS = [
  { id: 'cyan', label: 'Cyber Ciano', hex: '#06d6f0' },
  { id: 'amber', label: 'Âmbar', hex: '#f59e0b' },
  { id: 'violet', label: 'Violeta', hex: '#a855f7' },
  { id: 'emerald', label: 'Esmeralda', hex: '#10b981' },
  { id: 'white', label: 'Branco', hex: '#f8fafc' },
] as const;

export const STICKY_NOTE_COLORS = ['#06d6f0', '#f59e0b', '#a855f7', '#10b981'] as const;

export const COLLAB_LANGUAGES: readonly { id: CollabLanguage; label: string }[] = [
  { id: 'typescript', label: 'TypeScript' },
  { id: 'go', label: 'Go' },
  { id: 'rust', label: 'Rust' },
  { id: 'python', label: 'Python' },
] as const;

export const DEFAULT_CODE_SNIPPETS: Record<CollabLanguage, string> = {
  typescript: `// Velt Live Code • TypeScript P2P Pair Programming
export interface PeerChannelStats {
  peerId: string;
  rttMs: number;
  dataChannelOpen: boolean;
}

export function isLowLatency(stats: PeerChannelStats): boolean {
  return stats.dataChannelOpen && stats.rttMs > 0 && stats.rttMs <= 45;
}
`,
  go: `// Velt Live Code • Go Signaling Helper
package main

import "fmt"

func routeCollabRoom(room string, peers int) string {
\treturn fmt.Sprintf("room=%s activePeers=%d mode=mesh", room, peers)
}
`,
  rust: `// Velt Live Code • Rust Tauri Native Guard
pub fn clamp_bitrate_mbps(peers: usize, data_saver: bool) -> f32 {
    if data_saver {
        return 1.5;
    }
    match peers {
        0..=1 => 8.0,
        2..=3 => 4.5,
        _ => 2.5,
    }
}
`,
  python: `# Velt Live Code • Python Swarm Metrics
def summarize_session(strokes: int, notes: int, edits: int) -> dict[str, int]:
    return {
        "strokes": strokes,
        "notes": notes,
        "edits": edits,
        "total_events": strokes + notes + edits,
    }
`,
};

export const MAX_REPLAY_ENTRIES = 250;

export interface StrokeSamplingConfig {
  tier: 'high' | 'balanced' | 'saver';
  minDistancePx: number;
  simplifyTolerance: number;
  batchIntervalMs: number;
  maxPointsPerStroke: number;
  label: string;
}

export interface AdaptiveSamplingInput {
  dataSaver: boolean;
  adaptiveQuality: AdaptiveQualityPreset;
  qualityPriority?: QualityPriority;
}

/**
 * Deriva parâmetros de amostragem/batching do whiteboard com base nas preferências
 * de AgentQualityAdaptation (`useProfileEngine()`).
 */
export function getStrokeSamplingConfig(input: AdaptiveSamplingInput): StrokeSamplingConfig {
  if (input.dataSaver || input.adaptiveQuality === '480p') {
    return {
      tier: 'saver',
      minDistancePx: 10,
      simplifyTolerance: 3.5,
      batchIntervalMs: 120,
      maxPointsPerStroke: 180,
      label: 'Economia de dados',
    };
  }
  if (input.adaptiveQuality === '720p' || input.qualityPriority === 'stability') {
    return {
      tier: 'balanced',
      minDistancePx: 5,
      simplifyTolerance: 1.8,
      batchIntervalMs: 65,
      maxPointsPerStroke: 320,
      label: 'Balanceado',
    };
  }
  return {
    tier: 'high',
    minDistancePx: 2.5,
    simplifyTolerance: 0.8,
    batchIntervalMs: 30,
    maxPointsPerStroke: 600,
    label: 'Alta precisão',
  };
}

function roundCoord(value: number): number {
  return Math.round(value * 10) / 10;
}

function perpendicularDistance(pt: CollabPoint, start: CollabPoint, end: CollabPoint): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(pt.x - start.x, pt.y - start.y);
  }
  const num = Math.abs(dy * pt.x - dx * pt.y + end.x * start.y - end.y * start.x);
  return num / Math.sqrt(lenSq);
}

function simplifyRdp(points: readonly CollabPoint[], epsilon: number): CollabPoint[] {
  if (points.length <= 2 || epsilon <= 0) {
    return points.map((p) => ({ x: roundCoord(p.x), y: roundCoord(p.y) }));
  }
  let maxDist = 0;
  let index = 0;
  const end = points.length - 1;
  for (let i = 1; i < end; i += 1) {
    const dist = perpendicularDistance(points[i], points[0], points[end]);
    if (dist > maxDist) {
      maxDist = dist;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = simplifyRdp(points.slice(0, index + 1), epsilon);
    const right = simplifyRdp(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [
    { x: roundCoord(points[0].x), y: roundCoord(points[0].y) },
    { x: roundCoord(points[end].x), y: roundCoord(points[end].y) },
  ];
}

/** Reduz e suaviza pontos de um traço conforme a configuração adaptativa de rede. */
export function sampleStrokePoints(
  points: readonly CollabPoint[],
  config: StrokeSamplingConfig,
): CollabPoint[] {
  if (points.length === 0) return [];
  if (points.length <= 2) {
    return points.map((p) => ({ x: roundCoord(p.x), y: roundCoord(p.y) }));
  }

  const distFiltered: CollabPoint[] = [points[0]];
  let last = points[0];
  for (let i = 1; i < points.length - 1; i += 1) {
    const pt = points[i];
    if (Math.hypot(pt.x - last.x, pt.y - last.y) >= config.minDistancePx) {
      distFiltered.push(pt);
      last = pt;
    }
  }
  distFiltered.push(points[points.length - 1]);

  let simplified = simplifyRdp(distFiltered, config.simplifyTolerance);

  if (simplified.length > config.maxPointsPerStroke) {
    const step = (simplified.length - 1) / (config.maxPointsPerStroke - 1);
    const capped: CollabPoint[] = [];
    for (let i = 0; i < config.maxPointsPerStroke - 1; i += 1) {
      capped.push(simplified[Math.round(i * step)]);
    }
    capped.push(simplified[simplified.length - 1]);
    simplified = capped;
  }

  return simplified.map((p) => ({ x: roundCoord(p.x), y: roundCoord(p.y) }));
}

export interface CodePatch {
  from: number;
  to: number;
  insert: string;
}

/** Calcula diff mínimo de prefixo/sufixo entre duas versões de texto. */
export function computeCodePatch(prev: string, next: string): CodePatch | null {
  if (prev === next) return null;
  let start = 0;
  const minLen = Math.min(prev.length, next.length);
  while (start < minLen && prev.charCodeAt(start) === next.charCodeAt(start)) {
    start += 1;
  }
  let prevEnd = prev.length;
  let nextEnd = next.length;
  while (
    prevEnd > start &&
    nextEnd > start &&
    prev.charCodeAt(prevEnd - 1) === next.charCodeAt(nextEnd - 1)
  ) {
    prevEnd -= 1;
    nextEnd -= 1;
  }
  return {
    from: start,
    to: prevEnd,
    insert: next.slice(start, nextEnd),
  };
}

/** Aplica um patch `{ from, to, insert }` de forma segura e determinística. */
export function applyCodePatch(code: string, patch: CodePatch): string {
  const from = Math.max(0, Math.min(code.length, Math.floor(patch.from)));
  const to = Math.max(from, Math.min(code.length, Math.floor(patch.to)));
  return `${code.slice(0, from)}${patch.insert}${code.slice(to)}`;
}

/** Converte um índice de caractere no editor para `{ line, col }` (base 1). */
export function offsetToLineCol(code: string, offset: number): { line: number; col: number } {
  const clamped = Math.max(0, Math.min(code.length, Math.floor(offset)));
  let line = 1;
  let lastBreak = -1;
  for (let i = 0; i < clamped; i += 1) {
    if (code.charCodeAt(i) === 10) {
      line += 1;
      lastBreak = i;
    }
  }
  return { line, col: clamped - lastBreak };
}

const PEER_CURSOR_PALETTE = ['#06d6f0', '#f59e0b', '#a855f7', '#10b981', '#fb7185', '#38bdf8'] as const;

/** Cor determinística para badge e cursor remoto de cada peer. */
export function getCursorColorForPeer(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i += 1) {
    hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  }
  return PEER_CURSOR_PALETTE[hash % PEER_CURSOR_PALETTE.length];
}

export type ReplayEntryKind = 'stroke' | 'note' | 'code' | 'clear';

export interface CollabBoardSnapshot {
  strokes: CollabStroke[];
  notes: CollabStickyNote[];
  code: string;
  language: CollabLanguage;
}

export interface CollabReplayEntry {
  id: string;
  ts: number;
  author: string;
  kind: ReplayEntryKind;
  label: string;
  stateSnapshot: CollabBoardSnapshot;
}

export interface RemoteCursorState {
  userId: string;
  authorName: string;
  line: number;
  col: number;
  color: string;
  updatedAt: number;
}

export interface RemoteModeState {
  userId: string;
  authorName: string;
  mode: CollabMode;
  updatedAt: number;
}

export interface CollabSessionState {
  strokes: CollabStroke[];
  notes: CollabStickyNote[];
  code: string;
  language: CollabLanguage;
  codeVersion: number;
  dirty: boolean;
  remoteCursors: Record<string, RemoteCursorState>;
  remoteModes: Record<string, RemoteModeState>;
  timeline: CollabReplayEntry[];
  replay: {
    active: boolean;
    playing: boolean;
    index: number;
  };
  /** Ids de traços/notas removidos (desfazer, apagar, limpar): nunca voltam, mesmo chegando depois. */
  removedIds: string[];
  /** Trava de edição do código (uma pessoa por vez). */
  codeLock: CodeLock;
}

/** Lápides guardadas (as mais antigas saem; um traço tão antigo não chega mais). */
export const MAX_REMOVED_IDS = 2_000;

function withRemoved(removed: readonly string[], ids: readonly string[]): string[] {
  if (ids.length === 0) return removed as string[];
  const set = new Set(removed);
  const next = [...removed];
  for (const id of ids) {
    if (!set.has(id)) {
      set.add(id);
      next.push(id);
    }
  }
  return next.length > MAX_REMOVED_IDS ? next.slice(next.length - MAX_REMOVED_IDS) : next;
}

function cloneSnapshot(
  strokes: readonly CollabStroke[],
  notes: readonly CollabStickyNote[],
  code: string,
  language: CollabLanguage,
): CollabBoardSnapshot {
  return {
    strokes: strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ ...p })) })),
    notes: notes.map((n) => ({ ...n })),
    code,
    language,
  };
}

function clampReplayIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(length - 1, Math.floor(index)));
}

function appendReplayEntry(
  timeline: readonly CollabReplayEntry[],
  entry: Omit<CollabReplayEntry, 'id'>,
  coalesceMs = 0,
): CollabReplayEntry[] {
  const last = timeline[timeline.length - 1];
  if (
    coalesceMs > 0 &&
    last &&
    last.kind === entry.kind &&
    last.author === entry.author &&
    (entry.kind === 'code' || last.label === entry.label) &&
    entry.ts - last.ts <= coalesceMs
  ) {
    const updated = timeline.slice(0, -1);
    updated.push({ ...last, ts: entry.ts, label: entry.label, stateSnapshot: entry.stateSnapshot });
    return updated;
  }

  const nextId = `replay-${timeline.length + 1}-${entry.ts}`;
  const next = [...timeline, { id: nextId, ...entry }];
  if (next.length <= MAX_REPLAY_ENTRIES) return next;
  return [next[0], ...next.slice(next.length - (MAX_REPLAY_ENTRIES - 1))];
}

/** Cria o estado inicial do Workspace Colaborativo com entrada inicial no Replay. */
export function createInitialCollabState(options?: {
  language?: CollabLanguage;
  code?: string;
  now?: number;
  authorName?: string;
}): CollabSessionState {
  const language: CollabLanguage = options?.language ?? 'typescript';
  const code = options?.code ?? DEFAULT_CODE_SNIPPETS[language];
  const ts = options?.now ?? Date.now();
  const author = options?.authorName ?? 'Sala Velt';
  const initialSnapshot = cloneSnapshot([], [], code, language);
  return {
    strokes: [],
    notes: [],
    code,
    language,
    codeVersion: 0,
    dirty: false,
    remoteCursors: {},
    remoteModes: {},
    timeline: [
      {
        id: `replay-0-${ts}`,
        ts,
        author,
        kind: 'code',
        label: 'Sessão colaborativa iniciada',
        stateSnapshot: initialSnapshot,
      },
    ],
    replay: {
      active: false,
      playing: false,
      index: 0,
    },
    removedIds: [],
    codeLock: FREE_LOCK,
  };
}

export type CollabAction =
  | { type: 'ADD_STROKE'; stroke: CollabStroke; ts?: number }
  | { type: 'UNDO_STROKE'; strokeId?: string; authorId?: string; authorName: string; ts?: number }
  | {
      type: 'CLEAR_BOARD';
      authorName: string;
      ts?: number;
      /** O que quem limpou estava vendo. Ausente (cliente antigo) = tudo. */
      strokeIds?: readonly string[];
      noteIds?: readonly string[];
    }
  | { type: 'ADD_NOTE'; note: CollabStickyNote; ts?: number }
  | {
      type: 'MOVE_NOTE';
      noteId: string;
      x: number;
      y: number;
      authorName: string;
      recordReplay?: boolean;
      ts?: number;
    }
  | {
      type: 'UPDATE_NOTE';
      noteId: string;
      text: string;
      authorName: string;
      recordReplay?: boolean;
      ts?: number;
    }
  | { type: 'DELETE_NOTE'; noteId: string; authorName: string; ts?: number }
  | {
      type: 'SET_CODE';
      code: string;
      language?: CollabLanguage;
      authorName: string;
      version?: number;
      coalesceMs?: number;
      ts?: number;
    }
  | {
      type: 'APPLY_CODE_PATCH';
      from: number;
      to: number;
      insert: string;
      language?: CollabLanguage;
      authorName: string;
      version?: number;
      coalesceMs?: number;
      ts?: number;
    }
  | {
      type: 'SET_REMOTE_CURSOR';
      userId: string;
      authorName: string;
      line: number;
      col: number;
      color?: string;
      ts?: number;
    }
  | {
      type: 'SET_REMOTE_MODE';
      userId: string;
      authorName: string;
      mode: CollabMode;
      ts?: number;
    }
  | { type: 'PRUNE_PEER'; userId: string }
  | {
      type: 'SYNC_STATE';
      strokes: CollabStroke[];
      notes: CollabStickyNote[];
      code: string;
      language: CollabLanguage;
      version: number;
      authorName: string;
      ts?: number;
    }
  | { type: 'TOGGLE_REPLAY'; active?: boolean }
  | { type: 'SET_REPLAY_INDEX'; index: number }
  | { type: 'STEP_REPLAY'; delta: number }
  | { type: 'SET_REPLAY_PLAYING'; playing: boolean }
  | {
      type: 'APPLY_REMOTE_PACKET';
      userId: string;
      packet: CollabPacket;
      fallbackName?: string;
      /** Hora local do recebimento (validade da trava). Padrão: Date.now(). */
      receivedAt?: number;
      /** Você (para saber se venceu um conflito de trava). */
      localId?: string;
    }
  /** Mensagem de trava do código feita aqui (pegar/soltar). */
  | { type: 'CODE_LOCK'; message: LockMessage; localId: string; now?: number }
  /** Você digitou: renova a sua trava (ou a pega, se livre). */
  | { type: 'LOCAL_CODE_ACTIVITY'; userId: string; name: string; now?: number }
  /** O código inteiro foi reenviado depois de um conflito. */
  | { type: 'CODE_RESYNC_SENT' };

function strokeToolLabel(tool: CollabTool): string {
  switch (tool) {
    case 'rect':
      return 'retângulo';
    case 'highlight':
      return 'destaque';
    default:
      return 'traço vetorial';
  }
}

/** Reducer puro e imutável de estado + timeline de Replay do CollabWorkspace. */
export function collabReducer(state: CollabSessionState, action: CollabAction): CollabSessionState {
  switch (action.type) {
    case 'ADD_STROKE': {
      if (state.strokes.some((s) => s.id === action.stroke.id)) return state;
      if (state.removedIds.includes(action.stroke.id)) return state; // desfeito/limpo antes de chegar
      const ts = action.ts ?? action.stroke.createdAt;
      const nextStrokes = [...state.strokes, action.stroke];
      const timeline = appendReplayEntry(state.timeline, {
        ts,
        author: action.stroke.authorName,
        kind: 'stroke',
        label: `${action.stroke.authorName} desenhou ${strokeToolLabel(action.stroke.tool)}`,
        stateSnapshot: cloneSnapshot(nextStrokes, state.notes, state.code, state.language),
      });
      return { ...state, strokes: nextStrokes, dirty: true, timeline };
    }

    case 'UNDO_STROKE': {
      let removeIdx = -1;
      if (action.strokeId) {
        removeIdx = state.strokes.findIndex((s) => s.id === action.strokeId);
      } else if (action.authorId) {
        for (let i = state.strokes.length - 1; i >= 0; i -= 1) {
          if (state.strokes[i].authorId === action.authorId) {
            removeIdx = i;
            break;
          }
        }
      } else if (state.strokes.length > 0) {
        removeIdx = state.strokes.length - 1;
      }
      // Desfazer chegou antes do traço (fora de ordem): guarda a lápide.
      if (removeIdx < 0) {
        return action.strokeId ? { ...state, removedIds: withRemoved(state.removedIds, [action.strokeId]) } : state;
      }
      const removedStrokeId = state.strokes[removeIdx].id;

      const ts = action.ts ?? Date.now();
      const nextStrokes = [
        ...state.strokes.slice(0, removeIdx),
        ...state.strokes.slice(removeIdx + 1),
      ];
      const timeline = appendReplayEntry(state.timeline, {
        ts,
        author: action.authorName,
        kind: 'stroke',
        label: `${action.authorName} desfez um traço`,
        stateSnapshot: cloneSnapshot(nextStrokes, state.notes, state.code, state.language),
      });
      return {
        ...state,
        strokes: nextStrokes,
        removedIds: withRemoved(state.removedIds, [removedStrokeId]),
        dirty: true,
        timeline,
      };
    }

    case 'CLEAR_BOARD': {
      // Com a lista, só some o que quem limpou via: o traço que outra pessoa desenhava ao mesmo tempo fica.
      const strokeIds = action.strokeIds ?? state.strokes.map((s) => s.id);
      const noteIds = action.noteIds ?? state.notes.map((n) => n.id);
      const removedIds = withRemoved(state.removedIds, [...strokeIds, ...noteIds]);
      const goneStrokes = new Set(strokeIds);
      const goneNotes = new Set(noteIds);
      const nextStrokes = state.strokes.filter((s) => !goneStrokes.has(s.id));
      const nextNotes = state.notes.filter((n) => !goneNotes.has(n.id));
      if (nextStrokes.length === state.strokes.length && nextNotes.length === state.notes.length) {
        return removedIds === state.removedIds ? state : { ...state, removedIds };
      }
      const ts = action.ts ?? Date.now();
      const timeline = appendReplayEntry(state.timeline, {
        ts,
        author: action.authorName,
        kind: 'clear',
        label: `${action.authorName} limpou o whiteboard`,
        stateSnapshot: cloneSnapshot(nextStrokes, nextNotes, state.code, state.language),
      });
      return { ...state, strokes: nextStrokes, notes: nextNotes, removedIds, dirty: true, timeline };
    }

    case 'ADD_NOTE': {
      if (state.notes.some((n) => n.id === action.note.id)) return state;
      if (state.removedIds.includes(action.note.id)) return state;
      const ts = action.ts ?? action.note.updatedAt;
      const nextNotes = [...state.notes, action.note];
      const timeline = appendReplayEntry(state.timeline, {
        ts,
        author: action.note.authorName,
        kind: 'note',
        label: `${action.note.authorName} adicionou nota adesiva`,
        stateSnapshot: cloneSnapshot(state.strokes, nextNotes, state.code, state.language),
      });
      return { ...state, notes: nextNotes, dirty: true, timeline };
    }

    case 'MOVE_NOTE': {
      const idx = state.notes.findIndex((n) => n.id === action.noteId);
      if (idx < 0) return state;
      const ts = action.ts ?? Date.now();
      const target = state.notes[idx];
      if (target.x === action.x && target.y === action.y && action.recordReplay === false) {
        return state;
      }
      const nextNotes = state.notes.map((n, i) =>
        i === idx ? { ...n, x: action.x, y: action.y, updatedAt: ts } : n,
      );
      const timeline =
        action.recordReplay === false
          ? state.timeline
          : appendReplayEntry(
              state.timeline,
              {
                ts,
                author: action.authorName,
                kind: 'note',
                label: `${action.authorName} moveu uma nota`,
                stateSnapshot: cloneSnapshot(state.strokes, nextNotes, state.code, state.language),
              },
              400,
            );
      return { ...state, notes: nextNotes, dirty: true, timeline };
    }

    case 'UPDATE_NOTE': {
      const idx = state.notes.findIndex((n) => n.id === action.noteId);
      if (idx < 0) return state;
      const ts = action.ts ?? Date.now();
      const nextNotes = state.notes.map((n, i) =>
        i === idx ? { ...n, text: action.text, updatedAt: ts } : n,
      );
      const timeline =
        action.recordReplay === false
          ? state.timeline
          : appendReplayEntry(
              state.timeline,
              {
                ts,
                author: action.authorName,
                kind: 'note',
                label: `${action.authorName} editou uma nota`,
                stateSnapshot: cloneSnapshot(state.strokes, nextNotes, state.code, state.language),
              },
              800,
            );
      return { ...state, notes: nextNotes, dirty: true, timeline };
    }

    case 'DELETE_NOTE': {
      if (!state.notes.some((n) => n.id === action.noteId)) {
        return { ...state, removedIds: withRemoved(state.removedIds, [action.noteId]) };
      }
      const ts = action.ts ?? Date.now();
      const nextNotes = state.notes.filter((n) => n.id !== action.noteId);
      const timeline = appendReplayEntry(state.timeline, {
        ts,
        author: action.authorName,
        kind: 'note',
        label: `${action.authorName} removeu uma nota`,
        stateSnapshot: cloneSnapshot(state.strokes, nextNotes, state.code, state.language),
      });
      return {
        ...state,
        notes: nextNotes,
        removedIds: withRemoved(state.removedIds, [action.noteId]),
        dirty: true,
        timeline,
      };
    }

    case 'SET_CODE': {
      const nextLang = action.language ?? state.language;
      if (action.code === state.code && nextLang === state.language) return state;
      const ts = action.ts ?? Date.now();
      const nextVersion = Math.max(state.codeVersion + 1, action.version ?? 0);
      const timeline = appendReplayEntry(
        state.timeline,
        {
          ts,
          author: action.authorName,
          kind: 'code',
          label:
            nextLang !== state.language
              ? `${action.authorName} alterou editor para ${nextLang}`
              : `${action.authorName} editou código (${nextLang})`,
          stateSnapshot: cloneSnapshot(state.strokes, state.notes, action.code, nextLang),
        },
        action.coalesceMs ?? 0,
      );
      return {
        ...state,
        code: action.code,
        language: nextLang,
        codeVersion: nextVersion,
        dirty: true,
        timeline,
      };
    }

    case 'APPLY_CODE_PATCH': {
      const nextLang = action.language ?? state.language;
      const nextCode = applyCodePatch(state.code, {
        from: action.from,
        to: action.to,
        insert: action.insert,
      });
      if (nextCode === state.code && nextLang === state.language) return state;
      const ts = action.ts ?? Date.now();
      const nextVersion = Math.max(state.codeVersion + 1, action.version ?? 0);
      const timeline = appendReplayEntry(
        state.timeline,
        {
          ts,
          author: action.authorName,
          kind: 'code',
          label: `${action.authorName} sincronizou código (${nextLang})`,
          stateSnapshot: cloneSnapshot(state.strokes, state.notes, nextCode, nextLang),
        },
        action.coalesceMs ?? 0,
      );
      return {
        ...state,
        code: nextCode,
        language: nextLang,
        codeVersion: nextVersion,
        dirty: true,
        timeline,
      };
    }

    case 'SET_REMOTE_CURSOR': {
      const ts = action.ts ?? Date.now();
      const color = action.color ?? getCursorColorForPeer(action.userId);
      return {
        ...state,
        remoteCursors: {
          ...state.remoteCursors,
          [action.userId]: {
            userId: action.userId,
            authorName: action.authorName,
            line: Math.max(1, Math.floor(action.line)),
            col: Math.max(1, Math.floor(action.col)),
            color,
            updatedAt: ts,
          },
        },
      };
    }

    case 'SET_REMOTE_MODE': {
      const ts = action.ts ?? Date.now();
      return {
        ...state,
        remoteModes: {
          ...state.remoteModes,
          [action.userId]: {
            userId: action.userId,
            authorName: action.authorName,
            mode: action.mode,
            updatedAt: ts,
          },
        },
      };
    }

    case 'PRUNE_PEER': {
      const hasCursor = action.userId in state.remoteCursors;
      const hasMode = action.userId in state.remoteModes;
      // Quem saiu com a trava do código a solta na hora.
      const codeLock = releaseOnLeave(state.codeLock, action.userId);
      if (!hasCursor && !hasMode) return codeLock === state.codeLock ? state : { ...state, codeLock };
      const nextCursors = { ...state.remoteCursors };
      const nextModes = { ...state.remoteModes };
      delete nextCursors[action.userId];
      delete nextModes[action.userId];
      return { ...state, remoteCursors: nextCursors, remoteModes: nextModes, codeLock };
    }

    case 'SYNC_STATE': {
      const seenStrokes = new Set([...state.strokes.map((s) => s.id), ...state.removedIds]);
      const newStrokes = action.strokes.filter((s) => !seenStrokes.has(s.id));
      const seenNotes = new Set([...state.notes.map((n) => n.id), ...state.removedIds]);
      const newNotes = action.notes.filter((n) => !seenNotes.has(n.id));
      const adoptCode = !state.dirty || action.version > state.codeVersion;

      if (newStrokes.length === 0 && newNotes.length === 0 && !adoptCode) {
        return state;
      }

      const nextStrokes = [...state.strokes, ...newStrokes];
      const nextNotes = [...state.notes, ...newNotes];
      const nextCode = adoptCode ? action.code : state.code;
      const nextLang = adoptCode ? action.language : state.language;
      const nextVersion = adoptCode ? action.version : state.codeVersion;
      const ts = action.ts ?? Date.now();

      const timeline = appendReplayEntry(state.timeline, {
        ts,
        author: action.authorName,
        kind: newStrokes.length > 0 ? 'stroke' : newNotes.length > 0 ? 'note' : 'code',
        label: `${action.authorName} sincronizou estado da sessão`,
        stateSnapshot: cloneSnapshot(nextStrokes, nextNotes, nextCode, nextLang),
      });

      return {
        ...state,
        strokes: nextStrokes,
        notes: nextNotes,
        code: nextCode,
        language: nextLang,
        codeVersion: nextVersion,
        dirty: true,
        timeline,
      };
    }

    case 'TOGGLE_REPLAY': {
      const nextActive = action.active ?? !state.replay.active;
      if (nextActive === state.replay.active) return state;
      const maxIndex = Math.max(0, state.timeline.length - 1);
      return {
        ...state,
        replay: {
          active: nextActive,
          playing: false,
          index: nextActive ? maxIndex : clampReplayIndex(state.replay.index, state.timeline.length),
        },
      };
    }

    case 'SET_REPLAY_INDEX': {
      const clamped = clampReplayIndex(action.index, state.timeline.length);
      return {
        ...state,
        replay: {
          ...state.replay,
          index: clamped,
          playing: clamped >= state.timeline.length - 1 ? false : state.replay.playing,
        },
      };
    }

    case 'STEP_REPLAY': {
      const maxIndex = Math.max(0, state.timeline.length - 1);
      const nextIndex = clampReplayIndex(state.replay.index + action.delta, state.timeline.length);
      return {
        ...state,
        replay: {
          ...state.replay,
          index: nextIndex,
          playing: nextIndex >= maxIndex ? false : state.replay.playing,
        },
      };
    }

    case 'SET_REPLAY_PLAYING': {
      const maxIndex = Math.max(0, state.timeline.length - 1);
      if (maxIndex === 0) {
        return { ...state, replay: { ...state.replay, playing: false } };
      }
      const nextIndex =
        action.playing && state.replay.index >= maxIndex ? 0 : state.replay.index;
      return {
        ...state,
        replay: {
          ...state.replay,
          active: action.playing ? true : state.replay.active,
          playing: action.playing,
          index: nextIndex,
        },
      };
    }

    case 'APPLY_REMOTE_PACKET':
      return applyRemotePacket(
        state,
        action.userId,
        action.packet,
        action.fallbackName,
        action.receivedAt ?? Date.now(),
        action.localId ?? '',
      );

    case 'CODE_LOCK': {
      const codeLock = applyLockMessage(state.codeLock, action.message, action.now ?? Date.now(), action.localId);
      return codeLock === state.codeLock ? state : { ...state, codeLock };
    }

    case 'LOCAL_CODE_ACTIVITY': {
      const { lock } = applyCodeEdit(state.codeLock, action.userId, action.name, action.now ?? Date.now());
      return { ...state, codeLock: lock };
    }

    case 'CODE_RESYNC_SENT': {
      const codeLock = resyncDone(state.codeLock);
      return codeLock === state.codeLock ? state : { ...state, codeLock };
    }
  }
}

/** Aplica um `CollabPacket` recebido de `userId` ao estado da sessão. */
export function applyRemotePacket(
  state: CollabSessionState,
  userId: string,
  packet: CollabPacket,
  fallbackName?: string,
  receivedAt: number = Date.now(),
  localId = '',
): CollabSessionState {
  const peerLabel = (rawName: string): string =>
    fallbackName && fallbackName.trim().length > 0 ? fallbackName : rawName;

  // Código: só quem tem a trava edita (ou quem a pega, se estiver livre).
  if (packet.kind === 'code:full' || packet.kind === 'code:patch') {
    const { lock, accept } = applyCodeEdit(state.codeLock, userId, peerLabel(packet.authorName), receivedAt);
    if (!accept) return state;
    state = { ...state, codeLock: lock };
  }

  switch (packet.kind) {
    case 'wb:stroke': {
      if (packet.preview) return state;
      return collabReducer(state, {
        type: 'ADD_STROKE',
        stroke: {
          ...packet.stroke,
          authorId: userId,
          authorName: peerLabel(packet.stroke.authorName),
        },
        ts: packet.ts,
      });
    }
    case 'wb:undo':
      return collabReducer(state, {
        type: 'UNDO_STROKE',
        strokeId: packet.strokeId,
        authorName: peerLabel(packet.authorName),
        ts: packet.ts,
      });
    case 'wb:clear':
      return collabReducer(state, {
        type: 'CLEAR_BOARD',
        authorName: peerLabel(packet.authorName),
        ts: packet.ts,
        strokeIds: packet.strokeIds,
        noteIds: packet.noteIds,
      });
    case 'code:lock':
      return collabReducer(state, {
        type: 'CODE_LOCK',
        message: {
          action: packet.action,
          userId,
          name: peerLabel(packet.authorName),
          seq: packet.seq,
          acquiredAt: packet.acquiredAt,
        },
        localId,
        now: receivedAt,
      });
    case 'note:add':
      return collabReducer(state, {
        type: 'ADD_NOTE',
        note: {
          ...packet.note,
          authorId: userId,
          authorName: peerLabel(packet.note.authorName),
        },
        ts: packet.ts,
      });
    case 'note:move':
      return collabReducer(state, {
        type: 'MOVE_NOTE',
        noteId: packet.noteId,
        x: packet.x,
        y: packet.y,
        authorName: peerLabel(packet.authorName),
        ts: packet.ts,
      });
    case 'note:update':
      return collabReducer(state, {
        type: 'UPDATE_NOTE',
        noteId: packet.noteId,
        text: packet.text,
        authorName: peerLabel(packet.authorName),
        ts: packet.ts,
      });
    case 'note:delete':
      return collabReducer(state, {
        type: 'DELETE_NOTE',
        noteId: packet.noteId,
        authorName: peerLabel(packet.authorName),
        ts: packet.ts,
      });
    case 'code:full':
      return collabReducer(state, {
        type: 'SET_CODE',
        code: packet.code,
        language: packet.language,
        authorName: peerLabel(packet.authorName),
        version: packet.version,
        coalesceMs: 1_200,
        ts: packet.ts,
      });
    case 'code:patch':
      return collabReducer(state, {
        type: 'APPLY_CODE_PATCH',
        from: packet.from,
        to: packet.to,
        insert: packet.insert,
        language: packet.language,
        authorName: peerLabel(packet.authorName),
        version: packet.version,
        coalesceMs: 1_200,
        ts: packet.ts,
      });
    case 'code:cursor':
      return collabReducer(state, {
        type: 'SET_REMOTE_CURSOR',
        userId,
        authorName: peerLabel(packet.authorName),
        line: packet.line,
        col: packet.col,
        color: packet.color,
        ts: packet.ts,
      });
    case 'workspace:mode':
      return collabReducer(state, {
        type: 'SET_REMOTE_MODE',
        userId,
        authorName: peerLabel(packet.authorName),
        mode: packet.mode,
        ts: packet.ts,
      });
    case 'sync:state':
      return collabReducer(state, {
        type: 'SYNC_STATE',
        strokes: packet.strokes,
        notes: packet.notes,
        code: packet.code,
        language: packet.language,
        version: packet.version,
        authorName: peerLabel(packet.authorName),
        ts: packet.ts,
      });
  }
}

/** Retorna o snapshot atualmente visível (ao vivo ou frame selecionado no Replay). */
export function getDisplayedSnapshot(state: CollabSessionState): CollabBoardSnapshot {
  if (state.replay.active && state.timeline.length > 0) {
    const idx = clampReplayIndex(state.replay.index, state.timeline.length);
    return state.timeline[idx].stateSnapshot;
  }
  return {
    strokes: state.strokes,
    notes: state.notes,
    code: state.code,
    language: state.language,
  };
}
