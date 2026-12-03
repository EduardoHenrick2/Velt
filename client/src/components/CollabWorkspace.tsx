// client/src/components/CollabWorkspace.tsx
//
// Feature 3: Spatial Collaborative Workspaces sobre WebRTC DataChannel ('velt-collab'):
// - Whiteboard Infinito Sincronizado (traços vetoriais quadráticos, formas, sticky notes,
//   pan/zoom e amostragem adaptativa guiada por AgentQualityAdaptation)
// - Live Coding Pair Programming (editor sincronizado + badges de cursor remoto em tempo real)
// - Replay de Sessão ("Voltar no Tempo" com scrubber cronológico e play/pause)

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type UIEvent as ReactUIEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import {
  Check,
  Code2,
  Copy,
  GripHorizontal,
  Hand,
  Highlighter,
  History,
  Pause,
  PenTool,
  Play,
  Radio,
  RotateCcw,
  SkipBack,
  SkipForward,
  Square,
  StickyNote,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

import { cn } from '../lib/utils';
import { COLLAB_COPY, COLLAB_LOCK_COPY, COLLAB_TABS, collabConnected } from '../copy/labels';
import { LOCK_IDLE_MS, canEdit, lockHolder } from '../services/collabCodeLock';
import {
  COLLAB_COLORS,
  COLLAB_LANGUAGES,
  DEFAULT_CODE_SNIPPETS,
  MAX_REPLAY_ENTRIES,
  STICKY_NOTE_COLORS,
  applyCodePatch,
  applyRemotePacket,
  collabReducer,
  computeCodePatch,
  createInitialCollabState,
  getCursorColorForPeer,
  getDisplayedSnapshot,
  getStrokeSamplingConfig,
  offsetToLineCol,
  sampleStrokePoints,
  type AdaptiveSamplingInput,
  type CodePatch,
  type CollabAction,
  type CollabBoardSnapshot,
  type CollabReplayEntry,
  type CollabSessionState,
  type RemoteCursorState,
  type RemoteModeState,
  type ReplayEntryKind,
  type StrokeSamplingConfig,
} from '../services/collabWorkspace';
import {
  parseCollabPacket,
  serializeCollabPacket,
  type CollabLanguage,
  type CollabMode,
  type CollabPacket,
  type CollabPoint,
  type CollabStickyNote,
  type CollabStroke,
  type CollabTool,
} from '../services/peerMesh';
import { useProfileEngine } from '../swarm';

export {
  COLLAB_COLORS,
  COLLAB_LANGUAGES,
  DEFAULT_CODE_SNIPPETS,
  MAX_REPLAY_ENTRIES,
  STICKY_NOTE_COLORS,
  applyCodePatch,
  applyRemotePacket,
  collabReducer,
  computeCodePatch,
  createInitialCollabState,
  getCursorColorForPeer,
  getDisplayedSnapshot,
  getStrokeSamplingConfig,
  offsetToLineCol,
  parseCollabPacket,
  sampleStrokePoints,
  serializeCollabPacket,
  type AdaptiveSamplingInput,
  type CodePatch,
  type CollabAction,
  type CollabBoardSnapshot,
  type CollabLanguage,
  type CollabMode,
  type CollabPacket,
  type CollabPoint,
  type CollabReplayEntry,
  type CollabSessionState,
  type CollabStickyNote,
  type CollabStroke,
  type CollabTool,
  type RemoteCursorState,
  type RemoteModeState,
  type ReplayEntryKind,
  type StrokeSamplingConfig,
};

export interface CollabWorkspaceProps {
  mode: CollabMode;
  onModeChange: (mode: CollabMode) => void;
  localUserId: string;
  localNickname: string;
  peerCount: number;
  dataChannelOpenCount?: number;
  state: CollabSessionState;
  dispatch: Dispatch<CollabAction>;
  previewStrokes?: Readonly<Record<string, CollabStroke>>;
  onSendPacket: (packet: CollabPacket) => number;
}

const STROKE_WIDTHS = [2, 4, 8, 12] as const;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 3;
const REPLAY_INTERVAL_MS = 650;
const LINE_HEIGHT_PX = 24;

const REPLAY_KIND_META: Record<ReplayEntryKind, { label: string; badgeClass: string }> = {
  stroke: { label: 'Traço', badgeClass: 'border-[#06d6f0]/40 bg-[#06d6f0]/15 text-[#06d6f0]' },
  note: { label: 'Nota', badgeClass: 'border-[#f59e0b]/40 bg-[#f59e0b]/15 text-[#fbbf24]' },
  code: { label: 'Código', badgeClass: 'border-[#a855f7]/40 bg-[#a855f7]/15 text-[#c084fc]' },
  clear: { label: 'Limpeza', badgeClass: 'border-[#ef4444]/40 bg-[#ef4444]/15 text-[#f87171]' },
};

function drawStrokeOnCanvas(ctx: CanvasRenderingContext2D, stroke: CollabStroke): void {
  const { points } = stroke;
  if (points.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = stroke.color;

  if (stroke.tool === 'highlight') {
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = stroke.width * 2.5;
  } else {
    ctx.globalAlpha = 1;
    ctx.lineWidth = stroke.width;
  }

  if (stroke.tool === 'rect') {
    const start = points[0];
    const end = points[points.length - 1];
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    const w = Math.abs(end.x - start.x);
    const h = Math.abs(end.y - start.y);
    ctx.fillStyle = stroke.color;
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.fill();
    ctx.restore();
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (points.length === 1) {
    ctx.fillStyle = stroke.color;
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, Math.max(1.5, ctx.lineWidth / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i += 1) {
    const curr = points[i];
    const next = points[i + 1];
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

function formatReplayTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

export function CollabWorkspace({
  mode,
  onModeChange,
  localUserId,
  localNickname,
  peerCount,
  dataChannelOpenCount = 0,
  state,
  dispatch,
  previewStrokes = {},
  onSendPacket,
}: CollabWorkspaceProps) {
  const { profile } = useProfileEngine();
  const sampling = useMemo(
    () =>
      getStrokeSamplingConfig({
        dataSaver: profile.dataSaver,
        adaptiveQuality: profile.adaptiveQuality,
        qualityPriority: profile.qualityPriority,
      }),
    [profile.adaptiveQuality, profile.dataSaver, profile.qualityPriority],
  );

  const displayed = useMemo(() => getDisplayedSnapshot(state), [state]);
  const isReplay = state.replay.active;

  // ---------------------------------------------------------------------------
  // Replay timer ("Voltar no Tempo")
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!state.replay.active || !state.replay.playing) return;
    const timer = window.setInterval(() => {
      dispatch({ type: 'STEP_REPLAY', delta: 1 });
    }, REPLAY_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [dispatch, state.replay.active, state.replay.playing]);

  const activeReplayEntry =
    state.timeline[Math.min(Math.max(0, state.replay.index), Math.max(0, state.timeline.length - 1))];

  // ---------------------------------------------------------------------------
  // Whiteboard Infinito: Canvas, Pan/Zoom, Desenho Vetorial e Sticky Notes
  // ---------------------------------------------------------------------------
  const [tool, setTool] = useState<CollabTool | 'pan'>('pen');
  const [color, setColor] = useState<string>(COLLAB_COLORS[0].hex);
  const [strokeWidth, setStrokeWidth] = useState<number>(4);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState<number>(1);
  const [activeStroke, setActiveStroke] = useState<CollabStroke | null>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 800,
    height: 500,
  });

  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rawPointsRef = useRef<CollabPoint[]>([]);
  const activeStrokeRef = useRef<CollabStroke | null>(null);
  const lastBatchEmitRef = useRef<number>(0);
  const strokeSeqRef = useRef<number>(0);
  const panningRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const noteDragRef = useRef<{
    noteId: string;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    lastEmitAt: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.code !== 'Space') return;
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT')) {
        return;
      }
      setSpacePressed(true);
    };
    const onKeyUp = (ev: KeyboardEvent): void => {
      if (ev.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateSize = (): void => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [mode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || mode !== 'whiteboard') return;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const targetWidth = Math.max(1, Math.floor(viewportSize.width * dpr));
    const targetHeight = Math.max(1, Math.floor(viewportSize.height * dpr));
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, targetWidth, targetHeight);
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, pan.x * dpr, pan.y * dpr);

    for (const stroke of displayed.strokes) {
      drawStrokeOnCanvas(ctx, stroke);
    }
    if (!isReplay) {
      for (const preview of Object.values(previewStrokes)) {
        drawStrokeOnCanvas(ctx, preview);
      }
      if (activeStroke) {
        drawStrokeOnCanvas(ctx, activeStroke);
      }
    }
  }, [activeStroke, displayed.strokes, isReplay, mode, pan.x, pan.y, previewStrokes, viewportSize.height, viewportSize.width, zoom]);

  const toWorldCoords = useCallback(
    (clientX: number, clientY: number): CollabPoint => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan.x, pan.y, zoom],
  );

  const adjustZoom = useCallback(
    (nextZoomRaw: number, anchorClient?: { x: number; y: number }): void => {
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(nextZoomRaw.toFixed(2))));
      const rect = viewportRef.current?.getBoundingClientRect();
      if (rect) {
        const ax = anchorClient ? anchorClient.x - rect.left : rect.width / 2;
        const ay = anchorClient ? anchorClient.y - rect.top : rect.height / 2;
        const worldX = (ax - pan.x) / zoom;
        const worldY = (ay - pan.y) / zoom;
        setPan({ x: ax - worldX * nextZoom, y: ay - worldY * nextZoom });
      }
      setZoom(nextZoom);
    },
    [pan.x, pan.y, zoom],
  );

  const resetViewport = useCallback((): void => {
    setPan({ x: 0, y: 0 });
    setZoom(1);
  }, []);

  const handleCanvasPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const shouldPan = tool === 'pan' || spacePressed || event.button === 1;
    if (shouldPan) {
      event.preventDefault();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      panningRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        originX: pan.x,
        originY: pan.y,
      };
      return;
    }
    if (isReplay || event.button !== 0) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const pt = toWorldCoords(event.clientX, event.clientY);
    strokeSeqRef.current += 1;
    const now = Date.now();
    const newStroke: CollabStroke = {
      id: `wb-${localUserId || 'local'}-${now}-${strokeSeqRef.current}`,
      authorId: localUserId || 'local',
      authorName: localNickname,
      tool,
      color,
      width: strokeWidth,
      points: [pt],
      createdAt: now,
    };
    rawPointsRef.current = [pt];
    activeStrokeRef.current = newStroke;
    lastBatchEmitRef.current = now;
    setActiveStroke(newStroke);
  };

  const handleCanvasPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (panningRef.current) {
      const { startX, startY, originX, originY } = panningRef.current;
      setPan({
        x: originX + (event.clientX - startX),
        y: originY + (event.clientY - startY),
      });
      return;
    }

    const current = activeStrokeRef.current;
    if (!current || isReplay) return;

    const pt = toWorldCoords(event.clientX, event.clientY);
    if (current.tool === 'rect') {
      const updatedPoints = [rawPointsRef.current[0], pt];
      rawPointsRef.current = updatedPoints;
      const nextStroke: CollabStroke = { ...current, points: updatedPoints };
      activeStrokeRef.current = nextStroke;
      setActiveStroke(nextStroke);
      const now = Date.now();
      if (now - lastBatchEmitRef.current >= sampling.batchIntervalMs) {
        lastBatchEmitRef.current = now;
        onSendPacket({ kind: 'wb:stroke', stroke: nextStroke, preview: true, ts: now });
      }
      return;
    }

    const prevPt = rawPointsRef.current[rawPointsRef.current.length - 1];
    if (prevPt && Math.hypot(pt.x - prevPt.x, pt.y - prevPt.y) < 1.2) return;
    rawPointsRef.current.push(pt);

    const sampled = sampleStrokePoints(rawPointsRef.current, sampling);
    const nextStroke: CollabStroke = { ...current, points: sampled };
    activeStrokeRef.current = nextStroke;
    setActiveStroke(nextStroke);

    const now = Date.now();
    if (now - lastBatchEmitRef.current >= sampling.batchIntervalMs) {
      lastBatchEmitRef.current = now;
      onSendPacket({ kind: 'wb:stroke', stroke: nextStroke, preview: true, ts: now });
    }
  };

  const finishStroke = (): void => {
    if (panningRef.current) {
      panningRef.current = null;
      return;
    }
    const current = activeStrokeRef.current;
    if (!current) return;
    activeStrokeRef.current = null;

    const raw = rawPointsRef.current;
    rawPointsRef.current = [];
    setActiveStroke(null);

    const points =
      current.tool === 'rect'
        ? [raw[0] ?? current.points[0], raw[raw.length - 1] ?? current.points[current.points.length - 1]]
        : sampleStrokePoints(raw, sampling);
    if (points.length === 0) return;

    const finalized: CollabStroke = { ...current, points };
    const ts = Date.now();
    dispatch({ type: 'ADD_STROKE', stroke: finalized, ts });
    onSendPacket({ kind: 'wb:stroke', stroke: finalized, ts });
  };

  const handleCanvasWheel = (event: ReactWheelEvent<HTMLDivElement>): void => {
    if (event.ctrlKey || Math.abs(event.deltaY) > 0) {
      const factor = event.deltaY < 0 ? 1.1 : 0.9;
      adjustZoom(zoom * factor, { x: event.clientX, y: event.clientY });
    }
  };

  const handleUndoStroke = (): void => {
    if (isReplay || state.strokes.length === 0) return;
    const localId = localUserId || 'local';
    let targetStroke: CollabStroke | undefined;
    for (let i = state.strokes.length - 1; i >= 0; i -= 1) {
      if (state.strokes[i].authorId === localId) {
        targetStroke = state.strokes[i];
        break;
      }
    }
    targetStroke ??= state.strokes[state.strokes.length - 1];
    if (!targetStroke) return;
    const ts = Date.now();
    dispatch({
      type: 'UNDO_STROKE',
      strokeId: targetStroke.id,
      authorName: localNickname,
      ts,
    });
    onSendPacket({
      kind: 'wb:undo',
      strokeId: targetStroke.id,
      authorName: localNickname,
      ts,
    });
  };

  const handleClearBoard = (): void => {
    if (isReplay || (state.strokes.length === 0 && state.notes.length === 0)) return;
    const ts = Date.now();
    // Leva a lista do que estava na tela: um traço que outra pessoa desenha agora não some (T36).
    const strokeIds = state.strokes.map((s) => s.id);
    const noteIds = state.notes.map((n) => n.id);
    dispatch({ type: 'CLEAR_BOARD', authorName: localNickname, ts, strokeIds, noteIds });
    onSendPacket({ kind: 'wb:clear', authorName: localNickname, ts, strokeIds, noteIds });
  };

  // Sticky Notes
  const handleAddStickyNote = (): void => {
    if (isReplay) return;
    const now = Date.now();
    const idx = state.notes.length;
    const worldCenterX = Math.round((viewportSize.width / 2 - pan.x) / zoom - 96 + (idx % 4) * 24);
    const worldCenterY = Math.round((viewportSize.height / 2 - pan.y) / zoom - 56 + (idx % 4) * 20);
    const note: CollabStickyNote = {
      id: `note-${localUserId || 'local'}-${now}-${idx + 1}`,
      x: worldCenterX,
      y: worldCenterY,
      text: 'Nova anotação...',
      color: STICKY_NOTE_COLORS[idx % STICKY_NOTE_COLORS.length],
      authorId: localUserId || 'local',
      authorName: localNickname,
      updatedAt: now,
    };
    dispatch({ type: 'ADD_NOTE', note, ts: now });
    onSendPacket({ kind: 'note:add', note, ts: now });
  };

  const handleNotePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    note: CollabStickyNote,
  ): void => {
    if (isReplay || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    noteDragRef.current = {
      noteId: note.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: note.x,
      originY: note.y,
      lastEmitAt: 0,
      lastX: note.x,
      lastY: note.y,
    };
  };

  const handleNotePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = noteDragRef.current;
    if (!drag) return;
    const nextX = Math.round(drag.originX + (event.clientX - drag.startClientX) / zoom);
    const nextY = Math.round(drag.originY + (event.clientY - drag.startClientY) / zoom);
    drag.lastX = nextX;
    drag.lastY = nextY;
    const now = Date.now();
    dispatch({
      type: 'MOVE_NOTE',
      noteId: drag.noteId,
      x: nextX,
      y: nextY,
      authorName: localNickname,
      recordReplay: false,
      ts: now,
    });
    if (now - drag.lastEmitAt >= 65) {
      drag.lastEmitAt = now;
      onSendPacket({
        kind: 'note:move',
        noteId: drag.noteId,
        x: nextX,
        y: nextY,
        authorName: localNickname,
        ts: now,
      });
    }
  };

  const handleNotePointerUp = (): void => {
    const drag = noteDragRef.current;
    if (!drag) return;
    noteDragRef.current = null;
    const now = Date.now();
    dispatch({
      type: 'MOVE_NOTE',
      noteId: drag.noteId,
      x: drag.lastX,
      y: drag.lastY,
      authorName: localNickname,
      recordReplay: true,
      ts: now,
    });
    onSendPacket({
      kind: 'note:move',
      noteId: drag.noteId,
      x: drag.lastX,
      y: drag.lastY,
      authorName: localNickname,
      ts: now,
    });
  };

  const handleUpdateNoteText = (noteId: string, text: string): void => {
    if (isReplay) return;
    const now = Date.now();
    dispatch({
      type: 'UPDATE_NOTE',
      noteId,
      text,
      authorName: localNickname,
      ts: now,
    });
    onSendPacket({
      kind: 'note:update',
      noteId,
      text,
      authorName: localNickname,
      ts: now,
    });
  };

  const handleDeleteNote = (noteId: string): void => {
    if (isReplay) return;
    const now = Date.now();
    dispatch({
      type: 'DELETE_NOTE',
      noteId,
      authorName: localNickname,
      ts: now,
    });
    onSendPacket({
      kind: 'note:delete',
      noteId,
      authorName: localNickname,
      ts: now,
    });
  };

  // ---------------------------------------------------------------------------
  // Live Coding Pair Programming + Remote Cursors
  // ---------------------------------------------------------------------------
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const [editorScroll, setEditorScroll] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [localCursor, setLocalCursor] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [copiedCode, setCopiedCode] = useState(false);
  const lastCursorEmitRef = useRef<number>(0);

  const emitCursorPosition = useCallback(
    (text: string, selectionOffset: number, force = false): void => {
      const pos = offsetToLineCol(text, selectionOffset);
      setLocalCursor(pos);
      if (isReplay) return;
      const now = Date.now();
      if (!force && now - lastCursorEmitRef.current < 80) return;
      lastCursorEmitRef.current = now;
      onSendPacket({
        kind: 'code:cursor',
        line: pos.line,
        col: pos.col,
        authorName: localNickname,
        color: getCursorColorForPeer(localUserId || localNickname),
        ts: now,
      });
    },
    [isReplay, localNickname, localUserId, onSendPacket],
  );

  // ---- Trava de edição do código (T36): uma pessoa por vez ---------------------
  const [lockNow, setLockNow] = useState(() => Date.now());
  const holder = lockHolder(state.codeLock, lockNow);
  const iHoldLock = holder !== null && holder.id === localUserId;
  const lockedByOther = holder !== null && !iHoldLock;
  const lockSeqRef = useRef(0);
  const lockAcquiredAtRef = useRef(0);
  const [lastLocalEditAt, setLastLocalEditAt] = useState(0);

  // Relógio da trava: vence sozinha por inatividade.
  useEffect(() => {
    if (state.codeLock.holderId === null) return;
    const timer = window.setInterval(() => setLockNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [state.codeLock.holderId]);

  const sendLock = useCallback(
    (action: 'acquire' | 'release'): void => {
      const now = Date.now();
      if (action === 'acquire') lockAcquiredAtRef.current = now;
      lockSeqRef.current += 1;
      const message = {
        action,
        userId: localUserId,
        name: localNickname,
        seq: lockSeqRef.current,
        acquiredAt: lockAcquiredAtRef.current,
      };
      dispatch({ type: 'CODE_LOCK', message, localId: localUserId, now });
      onSendPacket({
        kind: 'code:lock',
        action,
        seq: message.seq,
        acquiredAt: message.acquiredAt,
        authorName: localNickname,
        ts: now,
      });
      setLockNow(now);
    },
    [dispatch, localNickname, localUserId, onSendPacket],
  );

  // Parou de digitar: libera a trava para os outros.
  useEffect(() => {
    if (!iHoldLock || lastLocalEditAt === 0) return;
    const wait = Math.max(0, lastLocalEditAt + LOCK_IDLE_MS - Date.now());
    const timer = window.setTimeout(() => sendLock('release'), wait);
    return () => window.clearTimeout(timer);
  }, [iHoldLock, lastLocalEditAt, sendLock]);

  // Venceu um conflito (duas pessoas pegaram juntas): reenvia o código para todos convergirem.
  useEffect(() => {
    if (!state.codeLock.resyncNeeded || !iHoldLock) return;
    const now = Date.now();
    onSendPacket({
      kind: 'code:full',
      code: state.code,
      language: state.language,
      authorName: localNickname,
      version: state.codeVersion,
      ts: now,
    });
    dispatch({ type: 'CODE_RESYNC_SENT' });
  }, [state.codeLock.resyncNeeded, iHoldLock, state.code, state.language, state.codeVersion, localNickname, onSendPacket, dispatch]);

  /** Pode editar agora? Se a trava estiver livre, pega. */
  const claimCodeEdit = (): boolean => {
    const now = Date.now();
    if (!canEdit(state.codeLock, localUserId, now)) return false;
    if (!iHoldLock) sendLock('acquire');
    dispatch({ type: 'LOCAL_CODE_ACTIVITY', userId: localUserId, name: localNickname, now });
    setLastLocalEditAt(now);
    return true;
  };

  const handleCodeChange = (nextCode: string, selectionOffset: number): void => {
    if (isReplay) return;
    if (!claimCodeEdit()) return;
    const prevCode = state.code;
    const nextVersion = state.codeVersion + 1;
    const now = Date.now();
    const patch = computeCodePatch(prevCode, nextCode);

    dispatch({
      type: 'SET_CODE',
      code: nextCode,
      language: state.language,
      authorName: localNickname,
      version: nextVersion,
      coalesceMs: 1_200,
      ts: now,
    });

    if (patch && patch.insert.length < 4_000) {
      onSendPacket({
        kind: 'code:patch',
        from: patch.from,
        to: patch.to,
        insert: patch.insert,
        language: state.language,
        authorName: localNickname,
        version: nextVersion,
        ts: now,
      });
    } else {
      onSendPacket({
        kind: 'code:full',
        code: nextCode,
        language: state.language,
        authorName: localNickname,
        version: nextVersion,
        ts: now,
      });
    }

    emitCursorPosition(nextCode, selectionOffset, true);
  };

  const handleLanguageChange = (nextLang: CollabLanguage): void => {
    if (isReplay) return;
    if (!claimCodeEdit()) return;
    const isUsingDefaultSnippet = Object.values(DEFAULT_CODE_SNIPPETS).some(
      (snippet) => snippet === state.code,
    );
    const nextCode = isUsingDefaultSnippet ? DEFAULT_CODE_SNIPPETS[nextLang] : state.code;
    const nextVersion = state.codeVersion + 1;
    const now = Date.now();
    dispatch({
      type: 'SET_CODE',
      code: nextCode,
      language: nextLang,
      authorName: localNickname,
      version: nextVersion,
      ts: now,
    });
    onSendPacket({
      kind: 'code:full',
      code: nextCode,
      language: nextLang,
      authorName: localNickname,
      version: nextVersion,
      ts: now,
    });
  };

  const handleEditorKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Tab' || isReplay) return;
    event.preventDefault();
    const target = event.currentTarget;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    const nextCode = `${target.value.slice(0, start)}  ${target.value.slice(end)}`;
    handleCodeChange(nextCode, start + 2);
    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.selectionStart = start + 2;
        textareaRef.current.selectionEnd = start + 2;
      }
    });
  };

  const handleEditorScroll = (event: ReactUIEvent<HTMLTextAreaElement>): void => {
    const top = event.currentTarget.scrollTop;
    const left = event.currentTarget.scrollLeft;
    if (gutterRef.current) {
      gutterRef.current.scrollTop = top;
    }
    setEditorScroll({ top, left });
  };

  const handleCopyCode = (): void => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(displayed.code).catch(() => {});
    }
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1600);
  };

  const codeLines = useMemo(() => displayed.code.split('\n'), [displayed.code]);
  const remoteCursorList = useMemo(() => Object.values(state.remoteCursors), [state.remoteCursors]);
  const remoteModeList = useMemo(() => Object.values(state.remoteModes), [state.remoteModes]);

  return (
    <section
      aria-label={COLLAB_COPY.region}
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-[#192b3d] bg-[#070b10] text-[#e6f1f8]"
    >
      {/* Header do Workspace Colaborativo: Abas, Presença DataChannel, Qualidade Adaptativa e Replay */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#15212e] bg-[#0a1017] px-3 py-2 sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Ferramentas colaborativas"
            className="inline-flex items-center rounded-xl border border-[#1a2838] bg-[#0c131d] p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'whiteboard'}
              onClick={() => onModeChange('whiteboard')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors',
                mode === 'whiteboard'
                  ? 'bg-[#06d6f0] text-[#041016] shadow-[0_0_12px_rgba(6,214,240,0.28)]'
                  : 'text-[#8ba1b8] hover:text-[#e6f1f8]',
              )}
            >
              <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{COLLAB_TABS.whiteboard}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'code'}
              onClick={() => onModeChange('code')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors',
                mode === 'code'
                  ? 'bg-[#06d6f0] text-[#041016] shadow-[0_0_12px_rgba(6,214,240,0.28)]'
                  : 'text-[#8ba1b8] hover:text-[#e6f1f8]',
              )}
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{COLLAB_TABS.code}</span>
            </button>
          </div>

          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px]',
              dataChannelOpenCount > 0
                ? 'border-[#10b981]/40 bg-[#10b981]/10 text-[#34d399]'
                : 'border-[#1e3145] bg-[#0c131d] text-[#8ba1b8]',
            )}
            title={COLLAB_COPY.syncTooltip}
          >
            <Radio className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>
              {dataChannelOpenCount > 0
                ? collabConnected(dataChannelOpenCount, Math.max(1, peerCount))
                : peerCount > 0
                  ? COLLAB_COPY.syncing
                  : COLLAB_COPY.ready}
            </span>
          </span>

          {remoteModeList.slice(0, 2).map((rm) => (
            <span
              key={rm.userId}
              className="hidden items-center gap-1 rounded-full border border-[#1b2d40] bg-[#0c131d] px-2 py-0.5 text-[11px] text-[#9db2c7] md:inline-flex"
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: getCursorColorForPeer(rm.userId) }}
                aria-hidden="true"
              />
              <span className="max-w-[7rem] truncate">{rm.authorName}</span>
              <span className="text-[#647b94]">• {rm.mode === 'whiteboard' ? 'Quadro' : 'Código'}</span>
            </span>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="collab-adaptive-badge"
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium',
              sampling.tier === 'saver'
                ? 'border-[#f59e0b]/40 bg-[#f59e0b]/10 text-[#fbbf24]'
                : 'border-[#192b3d] bg-[#0c131d] text-[#9db2c7]',
            )}
            title={`Amostragem adaptativa do whiteboard (${sampling.batchIntervalMs}ms)`}
          >
            <span>{sampling.label}</span>
            <span className="font-mono text-[10px] text-[#6d849b]">({sampling.batchIntervalMs}ms)</span>
          </span>

          <button
            type="button"
            onClick={() => dispatch({ type: 'TOGGLE_REPLAY' })}
            aria-pressed={isReplay}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors',
              isReplay
                ? 'border-[#06d6f0] bg-[#06d6f0]/15 text-[#06d6f0]'
                : 'border-[#1f3247] bg-[#0c131d] text-[#e6f1f8] hover:border-[#06d6f0]/60',
            )}
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Voltar no Tempo</span>
            <span className="rounded-full bg-[#13202e] px-1.5 py-0.2 font-mono text-[10px] text-[#06d6f0]">
              {state.timeline.length}
            </span>
          </button>
        </div>
      </div>

      {/* Barra Interativa de Replay de Sessão ("Voltar no Tempo") */}
      {isReplay && activeReplayEntry && (
        <div
          role="region"
          aria-label="Replay de sessão colaborativa"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[#06d6f0]/30 bg-[#0a1520] px-3 py-2 sm:px-4"
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Passo anterior no replay"
              disabled={state.replay.index <= 0}
              onClick={() => dispatch({ type: 'STEP_REPLAY', delta: -1 })}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#1f3247] bg-[#0c131d] text-[#e6f1f8] transition-colors hover:border-[#06d6f0]/60 disabled:opacity-40"
            >
              <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={state.replay.playing ? 'Pausar replay' : 'Reproduzir replay'}
              disabled={state.timeline.length <= 1}
              onClick={() => dispatch({ type: 'SET_REPLAY_PLAYING', playing: !state.replay.playing })}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#06d6f0]/60 bg-[#06d6f0]/15 text-[#06d6f0] transition-colors hover:bg-[#06d6f0]/25 disabled:opacity-40"
            >
              {state.replay.playing ? (
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              aria-label="Próximo passo no replay"
              disabled={state.replay.index >= state.timeline.length - 1}
              onClick={() => dispatch({ type: 'STEP_REPLAY', delta: 1 })}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#1f3247] bg-[#0c131d] text-[#e6f1f8] transition-colors hover:border-[#06d6f0]/60 disabled:opacity-40"
            >
              <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex min-w-[12rem] flex-1 items-center gap-2.5">
            <input
              type="range"
              aria-label="Linha do tempo do replay"
              min={0}
              max={Math.max(0, state.timeline.length - 1)}
              value={state.replay.index}
              onChange={(e) => dispatch({ type: 'SET_REPLAY_INDEX', index: Number(e.target.value) })}
              className="h-1.5 w-full cursor-pointer accent-[#06d6f0]"
            />
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#06d6f0]">
              {state.replay.index + 1}/{state.timeline.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={cn(
                'rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold',
                REPLAY_KIND_META[activeReplayEntry.kind].badgeClass,
              )}
            >
              {REPLAY_KIND_META[activeReplayEntry.kind].label}
            </span>
            <span className="font-mono text-[11px] text-[#8ba1b8]">
              {formatReplayTime(activeReplayEntry.ts)}
            </span>
            <span className="max-w-[14rem] truncate text-[#e6f1f8]" title={activeReplayEntry.label}>
              {activeReplayEntry.label}
            </span>
            <button
              type="button"
              onClick={() => dispatch({ type: 'TOGGLE_REPLAY', active: false })}
              className="rounded-lg bg-[#06d6f0] px-2.5 py-1 text-xs font-bold text-[#041016] transition-opacity hover:opacity-90"
            >
              Voltar ao Vivo
            </button>
          </div>
        </div>
      )}

      {/* Área Principal: Whiteboard Infinito OU Live Code Editor */}
      {mode === 'whiteboard' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Barra de Ferramentas do Whiteboard */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#15212e] bg-[#0c131d] px-3 py-1.5 sm:px-4">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'pen', label: 'Caneta', icon: PenTool },
                  { id: 'rect', label: 'Retângulo', icon: Square },
                  { id: 'highlight', label: 'Destaque', icon: Highlighter },
                  { id: 'pan', label: 'Mover', icon: Hand },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-label={label}
                  aria-pressed={tool === id}
                  disabled={isReplay && id !== 'pan'}
                  onClick={() => setTool(id)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors disabled:opacity-40',
                    tool === id
                      ? 'border-[#06d6f0] bg-[#06d6f0]/15 text-[#06d6f0]'
                      : 'border-[#1b2d40] bg-[#0a1017] text-[#9db2c7] hover:text-[#e6f1f8]',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}

              <span className="mx-1 h-4 w-px bg-[#1a2838]" aria-hidden="true" />

              {/* Paleta de cores */}
              <div className="flex items-center gap-1" role="group" aria-label="Cores do traço">
                {COLLAB_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-label={`Cor ${c.label}`}
                    aria-pressed={color === c.hex}
                    disabled={isReplay}
                    onClick={() => setColor(c.hex)}
                    className={cn(
                      'h-5 w-5 rounded-full border-2 transition-transform disabled:opacity-40',
                      color === c.hex ? 'scale-110 border-white ring-2 ring-[#06d6f0]/60' : 'border-[#15212e]',
                    )}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>

              <span className="mx-1 h-4 w-px bg-[#1a2838]" aria-hidden="true" />

              {/* Espessura */}
              <div className="flex items-center gap-1" role="group" aria-label="Espessura do traço">
                {STROKE_WIDTHS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    aria-label={`Espessura ${w}px`}
                    aria-pressed={strokeWidth === w}
                    disabled={isReplay}
                    onClick={() => setStrokeWidth(w)}
                    className={cn(
                      'rounded-md border px-1.5 py-0.5 font-mono text-[10px] transition-colors disabled:opacity-40',
                      strokeWidth === w
                        ? 'border-[#06d6f0] bg-[#06d6f0]/15 text-[#06d6f0]'
                        : 'border-[#1b2d40] bg-[#0a1017] text-[#8ba1b8] hover:text-[#e6f1f8]',
                    )}
                  >
                    {w}px
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={isReplay}
                onClick={handleAddStickyNote}
                className="ml-1 inline-flex items-center gap-1 rounded-lg border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-2 py-1 text-xs font-medium text-[#fbbf24] transition-colors hover:bg-[#f59e0b]/20 disabled:opacity-40"
              >
                <StickyNote className="h-3.5 w-3.5" aria-hidden="true" />
                <span>+ Nota</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-label="Diminuir zoom"
                onClick={() => adjustZoom(zoom - 0.2)}
                className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#1b2d40] bg-[#0a1017] text-[#9db2c7] hover:border-[#06d6f0]/60 hover:text-[#e6f1f8]"
              >
                <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="min-w-[3rem] text-center font-mono text-[11px] tabular-nums text-[#9db2c7]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Aumentar zoom"
                onClick={() => adjustZoom(zoom + 0.2)}
                className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#1b2d40] bg-[#0a1017] text-[#9db2c7] hover:border-[#06d6f0]/60 hover:text-[#e6f1f8]"
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={resetViewport}
                className="inline-flex items-center gap-1 rounded-lg border border-[#1b2d40] bg-[#0a1017] px-2 py-1 text-xs text-[#9db2c7] hover:border-[#06d6f0]/60 hover:text-[#e6f1f8]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Resetar</span>
              </button>
              <button
                type="button"
                aria-label="Desfazer último traço"
                disabled={isReplay || state.strokes.length === 0}
                onClick={handleUndoStroke}
                className="inline-flex items-center gap-1 rounded-lg border border-[#1b2d40] bg-[#0a1017] px-2 py-1 text-xs text-[#9db2c7] hover:border-[#06d6f0]/60 hover:text-[#e6f1f8] disabled:opacity-40"
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Desfazer</span>
              </button>
              <button
                type="button"
                aria-label="Limpar whiteboard"
                disabled={isReplay || (state.strokes.length === 0 && state.notes.length === 0)}
                onClick={handleClearBoard}
                className="inline-flex items-center gap-1 rounded-lg border border-[#ef4444]/30 bg-[#ef4444]/10 px-2 py-1 text-xs text-[#f87171] hover:bg-[#ef4444]/20 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Limpar</span>
              </button>
            </div>
          </div>

          {/* Viewport Infinito: Grade pontilhada + Canvas + Sticky Notes */}
          <div
            ref={viewportRef}
            onWheel={handleCanvasWheel}
            className="relative min-h-0 flex-1 overflow-hidden bg-[#070b10]"
            style={{
              backgroundImage:
                'radial-gradient(circle, rgba(6, 214, 240, 0.16) 1px, transparent 1px)',
              backgroundSize: `${24 * zoom}px ${24 * zoom}px`,
              backgroundPosition: `${pan.x}px ${pan.y}px`,
            }}
          >
            <canvas
              ref={canvasRef}
              aria-label="Quadro branco infinito colaborativo"
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={finishStroke}
              onPointerCancel={finishStroke}
              className={cn(
                'block h-full w-full touch-none',
                tool === 'pan' || spacePressed ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair',
              )}
            />

            {/* Camada de Sticky Notes sincronizada com pan/zoom */}
            <div
              className="pointer-events-none absolute inset-0 origin-top-left"
              style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
            >
              {displayed.notes.map((note) => (
                <div
                  key={note.id}
                  data-testid="collab-sticky-note"
                  className="pointer-events-auto absolute flex w-48 flex-col overflow-hidden rounded-xl border bg-[#0c131d]/95 shadow-[0_10px_28px_rgba(0,0,0,0.45)] backdrop-blur-md"
                  style={{
                    left: note.x,
                    top: note.y,
                    borderColor: `${note.color}88`,
                  }}
                >
                  <div
                    onPointerDown={(ev) => handleNotePointerDown(ev, note)}
                    onPointerMove={handleNotePointerMove}
                    onPointerUp={handleNotePointerUp}
                    onPointerCancel={handleNotePointerUp}
                    className={cn(
                      'flex items-center justify-between gap-1 border-b border-[#172433] px-2.5 py-1.5 text-[11px]',
                      isReplay ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
                    )}
                    style={{ backgroundColor: `${note.color}18` }}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <GripHorizontal className="h-3 w-3 shrink-0 text-[#8ba1b8]" aria-hidden="true" />
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: note.color }}
                        aria-hidden="true"
                      />
                      <span className="truncate font-semibold text-[#e6f1f8]">{note.authorName}</span>
                    </div>
                    {!isReplay && (
                      <button
                        type="button"
                        aria-label="Excluir nota"
                        onPointerDown={(ev) => ev.stopPropagation()}
                        onClick={() => handleDeleteNote(note.id)}
                        className="rounded p-0.5 text-[#8ba1b8] transition-colors hover:bg-white/10 hover:text-[#f87171]"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <textarea
                    aria-label={`Texto da nota de ${note.authorName}`}
                    value={note.text}
                    disabled={isReplay}
                    onChange={(ev) => handleUpdateNoteText(note.id, ev.target.value)}
                    rows={3}
                    className="w-full resize-none bg-transparent px-2.5 py-2 text-xs text-[#e6f1f8] outline-none placeholder:text-[#647b94] disabled:cursor-default disabled:opacity-80"
                  />
                </div>
              ))}
            </div>

            {displayed.strokes.length === 0 && displayed.notes.length === 0 && !activeStroke && (
              <div className="pointer-events-none absolute bottom-4 left-4 rounded-xl border border-[#192b3d] bg-[#0a1017]/90 px-3 py-2 text-xs text-[#8ba1b8]">
                Desenhe livremente, adicione notas ou use <span className="text-[#06d6f0]">Voltar no Tempo</span> para rever cada etapa.
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Live Coding Pair Programming */
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#15212e] bg-[#0c131d] px-3 py-1.5 sm:px-4">
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="collab-language-select">
                Linguagem do editor
              </label>
              <select
                id="collab-language-select"
                aria-label="Linguagem do editor"
                value={displayed.language}
                disabled={isReplay}
                onChange={(e) => handleLanguageChange(e.target.value as CollabLanguage)}
                className="cursor-pointer rounded-lg border border-[#1f3247] bg-[#0a1017] px-2.5 py-1 font-mono text-xs text-[#06d6f0] outline-none hover:border-[#06d6f0]/60 disabled:opacity-50"
              >
                {COLLAB_LANGUAGES.map((lang) => (
                  <option key={lang.id} value={lang.id}>
                    {lang.label}
                  </option>
                ))}
              </select>

              <span className="rounded-lg border border-[#192b3d] bg-[#0a1017] px-2 py-1 font-mono text-[11px] text-[#9db2c7]">
                Você • {localCursor.line}:{localCursor.col}
              </span>

              {remoteCursorList.map((cursor) => (
                <span
                  key={cursor.userId}
                  data-testid="remote-cursor-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#e6f1f8]"
                  style={{
                    borderColor: `${cursor.color}66`,
                    backgroundColor: `${cursor.color}1a`,
                  }}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: cursor.color }}
                    aria-hidden="true"
                  />
                  <span>{cursor.authorName}</span>
                  <span className="text-[#9db2c7]">
                    {cursor.line}:{cursor.col}
                  </span>
                </span>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <span className="hidden font-mono text-[11px] text-[#6d849b] sm:inline">
                {codeLines.length} linhas
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex items-center gap-1 rounded-lg border border-[#1f3247] bg-[#0a1017] px-2.5 py-1 text-xs text-[#e6f1f8] transition-colors hover:border-[#06d6f0]/60"
              >
                {copiedCode ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#34d399]" aria-hidden="true" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copiar</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {(lockedByOther || iHoldLock) && !isReplay && (
            <div
              role="status"
              className={cn(
                'flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-xs',
                lockedByOther
                  ? 'border-velt-warning/30 bg-velt-warning/10 text-[#facc15]'
                  : 'border-[#15212e] bg-[#0a1017] text-[#9db2c7]',
              )}
            >
              <span className="min-w-0 flex-1 truncate">
                {lockedByOther && holder ? COLLAB_LOCK_COPY.editingBy(holder.name) : COLLAB_LOCK_COPY.editingBy(localNickname)}
              </span>
              {iHoldLock && (
                <button
                  type="button"
                  onClick={() => sendLock('release')}
                  className="shrink-0 rounded-md border border-[#203448] px-2 py-0.5 font-semibold text-[#e6f1f8] hover:border-velt-accent/50"
                >
                  {COLLAB_LOCK_COPY.releaseEditing}
                </button>
              )}
            </div>
          )}

          <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#070b10]">
            {/* Gutter com numeração de linhas e indicadores de cursores remotos */}
            <div
              ref={gutterRef}
              aria-hidden="true"
              className="w-12 shrink-0 select-none overflow-hidden border-r border-[#15212e] bg-[#0a1017] py-3 pr-2.5 text-right font-mono text-xs leading-6 text-[#647b94]"
            >
              {codeLines.map((_, idx) => {
                const lineNum = idx + 1;
                const peerOnLine = remoteCursorList.find((c) => c.line === lineNum);
                return (
                  <div
                    key={lineNum}
                    className="flex items-center justify-end gap-1"
                    style={{ height: `${LINE_HEIGHT_PX}px` }}
                  >
                    {peerOnLine && (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: peerOnLine.color }}
                      />
                    )}
                    <span className={peerOnLine ? 'font-bold text-[#e6f1f8]' : undefined}>
                      {lineNum}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Editor + Overlay de cursores remotos ao vivo */}
            <div className="relative min-h-0 flex-1 overflow-hidden">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 overflow-hidden px-4 py-3 font-mono text-[13px] leading-6"
              >
                <div
                  className="relative"
                  style={{
                    transform: `translate(${-editorScroll.left}px, ${-editorScroll.top}px)`,
                  }}
                >
                  {remoteCursorList.map((cursor) => {
                    const topPx = (cursor.line - 1) * LINE_HEIGHT_PX;
                    const leftCh = Math.max(0, cursor.col - 1);
                    return (
                      <div
                        key={cursor.userId}
                        className="absolute z-10 flex items-start"
                        style={{
                          top: `${topPx}px`,
                          left: `${leftCh}ch`,
                        }}
                      >
                        <span
                          className="block h-5 w-0.5 animate-pulse"
                          style={{ backgroundColor: cursor.color }}
                        />
                        <span
                          className="-mt-4 ml-0.5 whitespace-nowrap rounded px-1.5 py-0.2 font-mono text-[10px] font-bold text-[#041016] shadow-sm"
                          style={{ backgroundColor: cursor.color }}
                        >
                          {cursor.authorName} {cursor.line}:{cursor.col}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <textarea
                ref={textareaRef}
                aria-label="Editor de código colaborativo"
                value={displayed.code}
                readOnly={isReplay || lockedByOther}
                aria-readonly={isReplay || lockedByOther}
                spellCheck={false}
                wrap="off"
                onChange={(ev) => handleCodeChange(ev.target.value, ev.target.selectionStart)}
                onKeyDown={handleEditorKeyDown}
                onKeyUp={(ev) =>
                  emitCursorPosition(ev.currentTarget.value, ev.currentTarget.selectionStart)
                }
                onClick={(ev) =>
                  emitCursorPosition(ev.currentTarget.value, ev.currentTarget.selectionStart, true)
                }
                onSelect={(ev) =>
                  emitCursorPosition(ev.currentTarget.value, ev.currentTarget.selectionStart)
                }
                onScroll={handleEditorScroll}
                className={cn(
                  'h-full w-full resize-none overflow-auto bg-transparent px-4 py-3 font-mono text-[13px] leading-6 text-[#e6f1f8] caret-[#06d6f0] outline-none selection:bg-[#06d6f0]/25',
                  isReplay && 'cursor-default opacity-85',
                )}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
