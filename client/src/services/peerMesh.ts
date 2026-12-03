// client/src/services/peerMesh.ts
//
// Conexão P2P da sala: uma RTCPeerConnection por usuário, com negociação
// ("perfect negotiation"), tela compartilhada, qualidade e recuperação de ICE.
// É a parte de CONEXÃO do WebRTC, sem React: o hook useWebRTC só liga esta
// malha à sinalização e entrega os eventos à interface.
//
// Uma RTCPeerConnection é amarrada a UM par de pontas (DTLS e ICE são desse
// par), então ela não é reaproveitada para outro usuário. O que sobrevive a uma
// troca de sala é o que não depende de quem está na sala: as tracks locais
// (câmera, microfone, mute) e o socket de sinalização. A malha em si é zerada
// com `closeAll` e remonta pelo sync de `user-joined` da sala nova.
import { debugLog } from '@/lib/debugLog';

import {
  candidateUfrag,
  createRecovery,
  iceUfragOf,
  isStaleCandidate,
  type MediaStatus,
  type RecoveryController,
} from '@/services/mediaRecovery';
import { DEFAULT_AUDIO_PROFILE, opusParamsFor, tuneOpusSdp, type AudioProfile } from '@/services/opusParams';
import { boostVideoStartBitrate } from '@/services/sdpBitrate';
import { createPeerConnection, enforceHighQualityStream } from '@/services/webrtcConfig';
import {
  isAnswerMessage,
  isCandidateMessage,
  isChannelSwitchMessage,
  isOfferMessage,
  isUserJoinedMessage,
  isUserLeftMessage,
  MessageType,
  type CandidatePayload,
  type OutgoingSignal,
  type ScreenInfo,
  type SignalMessage,
} from '@/types/protocol';

// ---------------------------------------------------------------------------
// Pacotes colaborativos via WebRTC DataChannel ('velt-collab')
// ---------------------------------------------------------------------------

export interface CollabPoint {
  x: number;
  y: number;
}

export type CollabTool = 'pen' | 'rect' | 'highlight';
export type CollabMode = 'whiteboard' | 'code';
export type CollabLanguage = 'typescript' | 'go' | 'rust' | 'python';

export interface CollabStroke {
  id: string;
  authorId: string;
  authorName: string;
  tool: CollabTool;
  color: string;
  width: number;
  points: CollabPoint[];
  createdAt: number;
}

export interface CollabStickyNote {
  id: string;
  x: number;
  y: number;
  text: string;
  color: string;
  authorId: string;
  authorName: string;
  updatedAt: number;
}

export type CollabPacket =
  | {
      kind: 'wb:stroke';
      stroke: CollabStroke;
      preview?: boolean;
      ts: number;
    }
  | {
      kind: 'wb:undo';
      strokeId: string;
      authorName: string;
      ts: number;
    }
  | {
      kind: 'wb:clear';
      authorName: string;
      ts: number;
      /** O que quem limpou via (T36). Ausente (cliente antigo) = tudo. */
      strokeIds?: string[];
      noteIds?: string[];
    }
  | {
      /** Trava de edição do código (T36, services/collabCodeLock.ts). */
      kind: 'code:lock';
      action: 'acquire' | 'release';
      seq: number;
      acquiredAt: number;
      authorName: string;
      ts: number;
    }
  | {
      kind: 'note:add';
      note: CollabStickyNote;
      ts: number;
    }
  | {
      kind: 'note:move';
      noteId: string;
      x: number;
      y: number;
      authorName: string;
      ts: number;
    }
  | {
      kind: 'note:update';
      noteId: string;
      text: string;
      authorName: string;
      ts: number;
    }
  | {
      kind: 'note:delete';
      noteId: string;
      authorName: string;
      ts: number;
    }
  | {
      kind: 'code:full';
      code: string;
      language: CollabLanguage;
      authorName: string;
      version: number;
      ts: number;
    }
  | {
      kind: 'code:patch';
      from: number;
      to: number;
      insert: string;
      language?: CollabLanguage;
      authorName: string;
      version: number;
      ts: number;
    }
  | {
      kind: 'code:cursor';
      line: number;
      col: number;
      authorName: string;
      color?: string;
      ts: number;
    }
  | {
      kind: 'workspace:mode';
      mode: CollabMode;
      authorName: string;
      ts: number;
    }
  | {
      kind: 'sync:state';
      strokes: CollabStroke[];
      notes: CollabStickyNote[];
      code: string;
      language: CollabLanguage;
      version: number;
      authorName: string;
      ts: number;
    };

const VALID_TOOLS: readonly CollabTool[] = ['pen', 'rect', 'highlight'];
const VALID_MODES: readonly CollabMode[] = ['whiteboard', 'code'];
const VALID_LANGUAGES: readonly CollabLanguage[] = ['typescript', 'go', 'rust', 'python'];
const MAX_COLLAB_POINTS = 2_000;
const MAX_COLLAB_ITEMS = 400;
const MAX_CODE_CHARS = 120_000;
const MAX_NOTE_CHARS = 2_000;

function isObjRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyStr(value: unknown, maxLen = 128): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLen;
}

function parsePoint(value: unknown): CollabPoint | null {
  if (!isObjRecord(value) || !isFiniteNum(value.x) || !isFiniteNum(value.y)) return null;
  return { x: value.x, y: value.y };
}

function parseStroke(value: unknown): CollabStroke | null {
  if (!isObjRecord(value)) return null;
  if (!isNonEmptyStr(value.id, 128) || !isNonEmptyStr(value.authorId, 128)) return null;
  if (!isNonEmptyStr(value.authorName, 128) || !isNonEmptyStr(value.color, 32)) return null;
  if (typeof value.tool !== 'string' || !(VALID_TOOLS as readonly string[]).includes(value.tool)) return null;
  if (!isFiniteNum(value.width) || value.width <= 0 || value.width > 64) return null;
  if (!isFiniteNum(value.createdAt) || !Array.isArray(value.points) || value.points.length === 0) return null;
  const points: CollabPoint[] = [];
  for (const rawPoint of value.points.slice(0, MAX_COLLAB_POINTS)) {
    const pt = parsePoint(rawPoint);
    if (!pt) return null;
    points.push(pt);
  }
  return {
    id: value.id,
    authorId: value.authorId,
    authorName: value.authorName,
    tool: value.tool as CollabTool,
    color: value.color,
    width: value.width,
    points,
    createdAt: value.createdAt,
  };
}

function parseNote(value: unknown): CollabStickyNote | null {
  if (!isObjRecord(value)) return null;
  if (!isNonEmptyStr(value.id, 128) || !isNonEmptyStr(value.authorId, 128)) return null;
  if (!isNonEmptyStr(value.authorName, 128) || !isNonEmptyStr(value.color, 32)) return null;
  if (!isFiniteNum(value.x) || !isFiniteNum(value.y) || !isFiniteNum(value.updatedAt)) return null;
  if (typeof value.text !== 'string' || value.text.length > MAX_NOTE_CHARS) return null;
  return {
    id: value.id,
    x: value.x,
    y: value.y,
    text: value.text,
    color: value.color,
    authorId: value.authorId,
    authorName: value.authorName,
    updatedAt: value.updatedAt,
  };
}

/** Serializa um pacote colaborativo para envio no DataChannel. */
export function serializeCollabPacket(packet: CollabPacket): string {
  return JSON.stringify(packet);
}

/** Valida e decodifica um pacote colaborativo recebido via WebRTC DataChannel. */
export function parseCollabPacket(raw: string): CollabPacket | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObjRecord(parsed) || typeof parsed.kind !== 'string' || !isFiniteNum(parsed.ts)) {
    return null;
  }
  const ts = parsed.ts;

  switch (parsed.kind) {
    case 'wb:stroke': {
      const stroke = parseStroke(parsed.stroke);
      if (!stroke) return null;
      return parsed.preview === true
        ? { kind: 'wb:stroke', stroke, preview: true, ts }
        : { kind: 'wb:stroke', stroke, ts };
    }
    case 'wb:undo': {
      if (!isNonEmptyStr(parsed.strokeId, 128) || !isNonEmptyStr(parsed.authorName, 128)) return null;
      return { kind: 'wb:undo', strokeId: parsed.strokeId, authorName: parsed.authorName, ts };
    }
    case 'wb:clear': {
      if (!isNonEmptyStr(parsed.authorName, 128)) return null;
      const idList = (value: unknown): string[] | undefined =>
        Array.isArray(value) && value.length <= MAX_COLLAB_ITEMS * 4 && value.every((v) => isNonEmptyStr(v, 128))
          ? (value as string[])
          : undefined;
      const strokeIds = idList(parsed.strokeIds);
      const noteIds = idList(parsed.noteIds);
      return {
        kind: 'wb:clear',
        authorName: parsed.authorName,
        ts,
        ...(strokeIds ? { strokeIds } : {}),
        ...(noteIds ? { noteIds } : {}),
      };
    }
    case 'code:lock': {
      if (
        (parsed.action !== 'acquire' && parsed.action !== 'release') ||
        !isFiniteNum(parsed.seq) ||
        !isFiniteNum(parsed.acquiredAt) ||
        !isNonEmptyStr(parsed.authorName, 128)
      ) {
        return null;
      }
      return {
        kind: 'code:lock',
        action: parsed.action,
        seq: parsed.seq,
        acquiredAt: parsed.acquiredAt,
        authorName: parsed.authorName,
        ts,
      };
    }
    case 'note:add': {
      const note = parseNote(parsed.note);
      if (!note) return null;
      return { kind: 'note:add', note, ts };
    }
    case 'note:move': {
      if (
        !isNonEmptyStr(parsed.noteId, 128) ||
        !isFiniteNum(parsed.x) ||
        !isFiniteNum(parsed.y) ||
        !isNonEmptyStr(parsed.authorName, 128)
      ) {
        return null;
      }
      return { kind: 'note:move', noteId: parsed.noteId, x: parsed.x, y: parsed.y, authorName: parsed.authorName, ts };
    }
    case 'note:update': {
      if (
        !isNonEmptyStr(parsed.noteId, 128) ||
        typeof parsed.text !== 'string' ||
        parsed.text.length > MAX_NOTE_CHARS ||
        !isNonEmptyStr(parsed.authorName, 128)
      ) {
        return null;
      }
      return { kind: 'note:update', noteId: parsed.noteId, text: parsed.text, authorName: parsed.authorName, ts };
    }
    case 'note:delete': {
      if (!isNonEmptyStr(parsed.noteId, 128) || !isNonEmptyStr(parsed.authorName, 128)) return null;
      return { kind: 'note:delete', noteId: parsed.noteId, authorName: parsed.authorName, ts };
    }
    case 'code:full': {
      if (
        typeof parsed.code !== 'string' ||
        parsed.code.length > MAX_CODE_CHARS ||
        typeof parsed.language !== 'string' ||
        !(VALID_LANGUAGES as readonly string[]).includes(parsed.language) ||
        !isNonEmptyStr(parsed.authorName, 128) ||
        !isFiniteNum(parsed.version)
      ) {
        return null;
      }
      return {
        kind: 'code:full',
        code: parsed.code,
        language: parsed.language as CollabLanguage,
        authorName: parsed.authorName,
        version: parsed.version,
        ts,
      };
    }
    case 'code:patch': {
      if (
        !isFiniteNum(parsed.from) ||
        !isFiniteNum(parsed.to) ||
        parsed.from < 0 ||
        parsed.to < parsed.from ||
        typeof parsed.insert !== 'string' ||
        parsed.insert.length > MAX_CODE_CHARS ||
        !isNonEmptyStr(parsed.authorName, 128) ||
        !isFiniteNum(parsed.version)
      ) {
        return null;
      }
      if (
        parsed.language !== undefined &&
        (typeof parsed.language !== 'string' || !(VALID_LANGUAGES as readonly string[]).includes(parsed.language))
      ) {
        return null;
      }
      return {
        kind: 'code:patch',
        from: parsed.from,
        to: parsed.to,
        insert: parsed.insert,
        ...(parsed.language !== undefined ? { language: parsed.language as CollabLanguage } : {}),
        authorName: parsed.authorName,
        version: parsed.version,
        ts,
      };
    }
    case 'code:cursor': {
      if (
        !isFiniteNum(parsed.line) ||
        !isFiniteNum(parsed.col) ||
        parsed.line < 1 ||
        parsed.col < 1 ||
        !isNonEmptyStr(parsed.authorName, 128)
      ) {
        return null;
      }
      return {
        kind: 'code:cursor',
        line: Math.floor(parsed.line),
        col: Math.floor(parsed.col),
        authorName: parsed.authorName,
        ...(isNonEmptyStr(parsed.color, 32) ? { color: parsed.color } : {}),
        ts,
      };
    }
    case 'workspace:mode': {
      if (
        typeof parsed.mode !== 'string' ||
        !(VALID_MODES as readonly string[]).includes(parsed.mode) ||
        !isNonEmptyStr(parsed.authorName, 128)
      ) {
        return null;
      }
      return {
        kind: 'workspace:mode',
        mode: parsed.mode as CollabMode,
        authorName: parsed.authorName,
        ts,
      };
    }
    case 'sync:state': {
      if (
        !Array.isArray(parsed.strokes) ||
        !Array.isArray(parsed.notes) ||
        typeof parsed.code !== 'string' ||
        parsed.code.length > MAX_CODE_CHARS ||
        typeof parsed.language !== 'string' ||
        !(VALID_LANGUAGES as readonly string[]).includes(parsed.language) ||
        !isNonEmptyStr(parsed.authorName, 128) ||
        !isFiniteNum(parsed.version)
      ) {
        return null;
      }
      const strokes = parsed.strokes
        .slice(0, MAX_COLLAB_ITEMS)
        .map(parseStroke)
        .filter((s): s is CollabStroke => s !== null);
      const notes = parsed.notes
        .slice(0, MAX_COLLAB_ITEMS)
        .map(parseNote)
        .filter((n): n is CollabStickyNote => n !== null);
      return {
        kind: 'sync:state',
        strokes,
        notes,
        code: parsed.code,
        language: parsed.language as CollabLanguage,
        version: parsed.version,
        authorName: parsed.authorName,
        ts,
      };
    }
    default:
      return null;
  }
}

/** Eventos da malha para a interface. */
export interface PeerMeshCallbacks {
  /** Chegou (ou mudou) o stream de câmera/microfone de um peer. */
  onRemoteStream?: (userId: string, stream: MediaStream) => void;
  /** Tela compartilhada de um peer: stream quando começa/troca, null quando para. */
  onRemoteScreen?: (userId: string, stream: MediaStream | null) => void;
  /** O servidor anunciou um usuário novo (user-joined). */
  onPeerJoin?: (userId: string, nickname: string) => void;
  /** Um peer saiu (user-left), trocou de canal ou ficou obsoleto após reconexão. */
  onPeerLeave?: (userId: string) => void;
  /** Um peer foi para outro canal (channel_switch). Chega antes do onPeerLeave dele. */
  onPeerSwitched?: (userId: string, nickname: string) => void;
  /** Estado da conexão P2P de cada peer (connecting, connected, failed...). */
  onPeerConnectionStateChange?: (userId: string, state: RTCPeerConnectionState) => void;
  /** Estado da mídia de cada peer, com a recuperação automática (services/mediaRecovery.ts). */
  onPeerMediaStatusChange?: (userId: string, status: MediaStatus, attempt: number, maxAttempts: number) => void;
  /** Dados colaborativos recebidos pelo DataChannel 'velt-collab'. */
  onCollabData?: (userId: string, raw: string) => void;
  /** O DataChannel 'velt-collab' de um peer abriu. */
  onCollabOpen?: (userId: string) => void;
}

export interface PeerMeshDeps {
  sendSignal: (signal: OutgoingSignal) => boolean;
  /** Identidade da conexão atual; lida na hora, porque muda a cada reconexão. */
  getUserId: () => string;
  /** A recuperação não envia offer de restart com a sinalização fora do ar. */
  isSignalingConnected: () => boolean;
  /** Callbacks atuais; lidos a cada evento para que trocar uma função inline não recrie nada. */
  callbacks: () => PeerMeshCallbacks;
  /**
   * Perfil de áudio do envio (opusParams.ts), lido a cada negociação. Ausente = 'voice'.
   * Trocar de perfil só vale na próxima renegociação com cada peer.
   */
  audioProfile?: () => AudioProfile;
}

export interface PeerMesh {
  /** Entrega uma mensagem de sinalização recebida (user-joined, offer, candidate...). */
  handleSignal: (message: SignalMessage) => void;
  /**
   * Mídia local atual. Trocar o stream (ou ligar/desligar a tela) sincroniza as
   * tracks de todos os peers; trocar só de dispositivo/fonte usa replaceTrack.
   */
  setLocalMedia: (localStream: MediaStream | null, screenStream: MediaStream | null) => void;
  /** Fecha todas as conexões P2P. `notify` avisa a interface (onPeerLeave) de cada uma. */
  closeAll: (notify: boolean) => void;
  getPeerConnection: (userId: string) => RTCPeerConnection | null;
  retryPeer: (userId: string) => void;
  /** Envia payload colaborativo em todos os DataChannels 'velt-collab' abertos. */
  sendCollabData: (raw: string) => number;
}
/** Estado de negociação de um peer ("perfect negotiation", MDN). */
interface PeerEntry {
  id: string;
  pc: RTCPeerConnection;
  /** DataChannel negociado para Whiteboard, Live Code e Cursor sync. */
  collabChannel: RTCDataChannel | null;
  /** O peer "educado" desfaz a própria oferta quando há colisão; o outro ignora a oferta recebida. */
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  /**
   * Aplicando a answer à nossa offer (setRemoteDescription em andamento). Uma
   * offer que chega nesse meio-tempo NÃO é colisão: o estado só parece
   * have-local-offer até o SRD terminar. Sem isso o lado não educado ignorava
   * a offer e o educado ficava preso esperando uma answer que nunca vinha
   * (isSettingRemoteAnswerPending do "perfect negotiation" do MDN).
   */
  settingRemoteAnswer: boolean;
  /** Candidates que chegaram antes do remoteDescription (ou da geração ICE nova). */
  pendingCandidates: RTCIceCandidateInit[];
  /** Câmera/microfone do peer (qualquer stream que não seja a tela). */
  remoteStream: MediaStream | null;
  /** Streams recebidos por id (msid), para achar a tela pelo id anunciado. */
  remoteStreams: Map<string, MediaStream>;
  /** `screen.streamId` da última offer/answer aceita do peer (null = não compartilha). */
  remoteScreenId: string | null;
  /** Tela do peer já entregue à interface. */
  remoteScreen: MediaStream | null;
  /**
   * ufrag ICE da última offer/answer aceita do peer, registrado assim que a
   * mensagem chega (antes do setRemoteDescription terminar). Candidatos de
   * outro ufrag são de uma geração anterior ao restart e são descartados.
   */
  remoteUfrag: string | null;
  /** ICE restart com backoff (services/mediaRecovery.ts). */
  recovery: RecoveryController;
}

const MEDIA_KINDS = ['audio', 'video'] as const;

/**
 * O que cada sender local leva: câmera/microfone ('main') ou tela ('screen').
 * Os dois tipos nunca trocam tracks entre si.
 */
type Slot = 'main' | 'screen';
const senderSlots = new WeakMap<RTCRtpSender, Slot>();
const slotOf = (sender: RTCRtpSender): Slot => senderSlots.get(sender) ?? 'main';

/**
 * Mídia local a enviar. `*Msid` são MediaStreams-contêiner estáveis: o id
 * deles vai no msid do SDP e é o id do stream no receptor. Estáveis porque
 * a troca de dispositivo/fonte gera MediaStreams novos, e o receptor precisa
 * continuar vendo câmera e microfone (ou tela e áudio da tela) num stream só.
 */
interface Outbound {
  main: MediaStream | null;
  mainMsid: MediaStream;
  screen: MediaStream | null;
  screenMsid: MediaStream | null;
}

const isStopped = (t: RTCRtpTransceiver): boolean => t.direction === 'stopped' || t.currentDirection === 'stopped';

/** Transceivers vivos que estão enviando uma track deste slot. */
function slotTransceivers(pc: RTCPeerConnection, slot: Slot): RTCRtpTransceiver[] {
  return pc.getTransceivers().filter((t) => !isStopped(t) && t.sender.track !== null && slotOf(t.sender) === slot);
}

/** Troca a track de um sender sem renegociar e reaplica a qualidade (vídeo) ou a prioridade (áudio). */
async function replaceSenderTrack(sender: RTCRtpSender, track: MediaStreamTrack, remotePeers: number): Promise<void> {
  try {
    await sender.replaceTrack(track);
    await enforceHighQualityStream(sender, slotOf(sender) === 'screen' ? 'screen' : 'camera', remotePeers);
  } catch (error) {
    console.warn(`[Velt] WebRTC: replaceTrack (${track.kind}) failed`, error);
  }
}

/**
 * Mantém um slot de `pc` com exatamente as tracks `wanted`.
 *
 * Track nova do mesmo tipo de uma que saiu (troca de dispositivo ou de fonte
 * da tela) usa replaceTrack: sem renegociação, e o peer remoto mantém o mesmo
 * stream. Só adicionar ou remover um tipo de mídia dispara renegociação.
 *
 * - main: addTrack (reaproveita m-lines da offer remota: a primeira conexão
 *   continua com uma ida e volta só); sai com removeTrack.
 * - screen: addTransceiver sendonly (nunca pega a m-line de outro); sai com
 *   transceiver.stop(), que libera a m-line para reuso. Com removeTrack as
 *   m-lines se acumulariam a cada compartilhamento e o SDP cresceria até o
 *   limite de payload do servidor.
 */
function syncSlot(
  pc: RTCPeerConnection,
  slot: Slot,
  wanted: MediaStreamTrack[],
  msid: MediaStream | null,
  remotePeers: number,
): void {
  const live = slotTransceivers(pc, slot);
  const sending = new Set(live.map((t) => t.sender.track));
  const stale = live.filter((t) => t.sender.track && !wanted.includes(t.sender.track));

  for (const track of wanted) {
    if (sending.has(track)) continue;
    const reuse = stale.findIndex((t) => t.sender.track?.kind === track.kind);
    if (reuse >= 0) {
      const [transceiver] = stale.splice(reuse, 1);
      void replaceSenderTrack(transceiver.sender, track, remotePeers);
      continue;
    }
    if (!msid) continue;
    try {
      const sender =
        slot === 'main'
          ? pc.addTrack(track, msid)
          : pc.addTransceiver(track, { direction: 'sendonly', streams: [msid] }).sender;
      senderSlots.set(sender, slot);
    } catch (error) {
      console.warn(`[Velt] WebRTC: could not send ${slot} ${track.kind} track`, error);
    }
  }

  for (const transceiver of stale) {
    if (slot === 'screen' && typeof transceiver.stop === 'function') transceiver.stop();
    else pc.removeTrack(transceiver.sender);
  }
}

function syncLocalTracks(pc: RTCPeerConnection, out: Outbound, remotePeers: number): void {
  syncSlot(pc, 'main', out.main ? out.main.getTracks() : [], out.mainMsid, remotePeers);
  syncSlot(pc, 'screen', out.screen ? out.screen.getTracks() : [], out.screenMsid, remotePeers);
}

/** Campo `screen` para a próxima offer/answer desta conexão (protocol.md). */
function screenInfoFor(pc: RTCPeerConnection, out: Outbound): ScreenInfo | undefined {
  if (!out.screenMsid || slotTransceivers(pc, 'screen').length === 0) return undefined;
  return { streamId: out.screenMsid.id };
}

/** Garante m-lines de recebimento para os tipos de mídia que não enviamos. */
function ensureReceiveTransceivers(pc: RTCPeerConnection): void {
  for (const kind of MEDIA_KINDS) {
    const hasKind = pc.getTransceivers().some((t) => t.receiver.track.kind === kind);
    if (!hasKind) pc.addTransceiver(kind, { direction: 'recvonly' });
  }
}

/**
 * Aplica a qualidade a todos os senders de `pc`: vídeo com o orçamento de banda
 * do tamanho atual da sala (1080p60, 8 a 2,5 Mbps por peer) e áudio com
 * prioridade máxima. `remotePeers` é o número de peers remotos na sala.
 */
async function applyQuality(pc: RTCPeerConnection, peerId: string, remotePeers: number): Promise<void> {
  for (const sender of pc.getSenders()) {
    if (!sender.track) continue;
    const slot = slotOf(sender);
    const ok = await enforceHighQualityStream(sender, slot === 'screen' ? 'screen' : 'camera', remotePeers);
    debugLog(`[Velt] WebRTC: ${slot} ${sender.track.kind} quality ${ok ? 'enforced' : 'NOT enforced'} for ${peerId} (${remotePeers} peer(s))`);
  }
}


/**
 * Cria a malha P2P de uma sala.
 *
 * Quem já está na sala recebe `user-joined` e envia a offer ao novo usuário
 * (protocol.md). O novo usuário só responde. Colisões raras (ex.: renegociação
 * simultânea) são resolvidas pela regra de "perfect negotiation".
 *
 * Compartilhamento de tela: as tracks da tela vão em transceivers próprios,
 * num stream com id estável, e cada offer/answer diz qual é esse id
 * (`screen.streamId`). Quem recebe separa a tela da câmera por esse id.
 */
export function createPeerMesh(
  deps: PeerMeshDeps,
  localStream: MediaStream | null,
  screenStream: MediaStream | null,
): PeerMesh {
  const { sendSignal, getUserId } = deps;
  // SDP remoto antes do setRemoteDescription: bitrate inicial do vídeo e parâmetros
  // do Opus do perfil atual. Os dois só mudam como ESTA ponta envia.
  const tuneRemoteSdp = (sdp: string): string =>
    tuneOpusSdp(boostVideoStartBitrate(sdp), opusParamsFor(deps.audioProfile?.() ?? DEFAULT_AUDIO_PROFILE));
  const peers = new Map<string, PeerEntry>();
  // Mídia local atual. Os contêineres nascem uma vez (o da tela, por compartilhamento).
  const out: Outbound = { main: localStream, mainMsid: new MediaStream(), screen: null, screenMsid: null };

  const setLocalMedia = (nextLocal: MediaStream | null, nextScreen: MediaStream | null): void => {
    out.main = nextLocal;
    // Um contêiner novo por compartilhamento; trocar a fonte mantém o mesmo id.
    if (nextScreen && !out.screenMsid) out.screenMsid = new MediaStream();
    if (!nextScreen) out.screenMsid = null;
    out.screen = nextScreen;
    for (const entry of peers.values()) {
      syncLocalTracks(entry.pc, out, peers.size);
    }
  };
  setLocalMedia(localStream, screenStream);
  const isCurrent = (entry: PeerEntry): boolean => peers.get(entry.id) === entry;

  /** Entrega à interface a tela atual do peer (se mudou). */
  const publishScreen = (entry: PeerEntry): void => {
    const screen = entry.remoteScreenId ? (entry.remoteStreams.get(entry.remoteScreenId) ?? null) : null;
    if (screen === entry.remoteScreen) return;
    entry.remoteScreen = screen;
    debugLog(`[Velt] WebRTC: ${entry.id} ${screen ? 'is sharing the screen' : 'stopped sharing the screen'}`);
    deps.callbacks().onRemoteScreen?.(entry.id, screen);
  };

  /**
   * Aplica o `screen` de uma offer/answer aceita. Síncrono e antes do SRD:
   * o ontrack da tela acontece dentro do setRemoteDescription.
   */
  const applyRemoteScreen = (entry: PeerEntry, screen: ScreenInfo | undefined): void => {
    const next = screen?.streamId ?? null;
    if (next === entry.remoteScreenId) return;
    if (entry.remoteScreenId) entry.remoteStreams.delete(entry.remoteScreenId);
    entry.remoteScreenId = next;
    publishScreen(entry);
  };

  /**
   * A sala mudou de tamanho: reaplica o orçamento de banda aos peers que já
   * negociaram. Peers ainda sem negociação são tratados ao fim da própria
   * negociação (applyQuality), já com a contagem atual.
   */
  const rebalanceQuality = (): void => {
    for (const entry of peers.values()) {
      if (entry.pc.signalingState !== 'stable') continue;
      void applyQuality(entry.pc, entry.id, peers.size);
    }
  };

  const closePeer = (id: string): void => {
    const entry = peers.get(id);
    if (!entry) return;
    peers.delete(id);
    entry.recovery.dispose(); // cancela tentativas pendentes deste peer
    if (entry.collabChannel) {
      entry.collabChannel.onopen = null;
      entry.collabChannel.onclose = null;
      entry.collabChannel.onerror = null;
      entry.collabChannel.onmessage = null;
      if (typeof entry.collabChannel.close === 'function') {
        entry.collabChannel.close();
      }
      entry.collabChannel = null;
    }
    const { pc } = entry;
    pc.ontrack = null;
    pc.onicecandidate = null;
    pc.onnegotiationneeded = null;
    pc.onconnectionstatechange = null;
    pc.close(); // libera transports e remove senders; as tracks locais seguem vivas
    debugLog(`[Velt] WebRTC: closed connection with ${id}`);
  };

  const closeAllPeers = (notify: boolean): void => {
    for (const id of [...peers.keys()]) {
      closePeer(id);
      if (notify) deps.callbacks().onPeerLeave?.(id);
    }
  };

  const negotiate = async (entry: PeerEntry): Promise<void> => {
    const { pc, id } = entry;
    if (pc.signalingState !== 'stable') return;
    try {
      entry.makingOffer = true;
      await pc.setLocalDescription(); // gera a offer implicitamente
      if (!isCurrent(entry)) return;
      const description = pc.localDescription;
      if (!description || description.type !== 'offer') return;

      const screen = screenInfoFor(pc, out);
      debugLog(`[Velt] WebRTC: Sending offer to ${id}${screen ? ' (with screen)' : ''}`);
      sendSignal({ type: MessageType.Offer, target: id, payload: { sdp: description.sdp, ...(screen && { screen }) } });
      await applyQuality(pc, id, peers.size);
    } catch (error) {
      console.error(`[Velt] WebRTC: negotiation with ${id} failed`, error);
    } finally {
      entry.makingOffer = false;
    }
  };

  const createPeer = (id: string, initiator: boolean): PeerEntry => {
    let fallbackStream: MediaStream | null = null;

    const pc = createPeerConnection((event) => {
      const entry = peers.get(id);
      if (!entry || entry.pc !== pc) return;

      let stream = event.streams[0];
      if (!stream) {
        fallbackStream ??= new MediaStream();
        fallbackStream.addTrack(event.track);
        stream = fallbackStream;
      }
      entry.remoteStreams.set(stream.id, stream);
      if (stream.id === entry.remoteScreenId) {
        debugLog(`[Velt] WebRTC: Received screen ${event.track.kind} track from ${id}`);
        publishScreen(entry);
        return;
      }
      debugLog(`[Velt] WebRTC: Received ${event.track.kind} track from ${id}`);
      if (entry.remoteStream !== stream) {
        entry.remoteStream = stream;
        deps.callbacks().onRemoteStream?.(id, stream);
      }
    });

    let collabChannel: RTCDataChannel | null = null;
    if (typeof pc.createDataChannel === 'function') {
      try {
        collabChannel = pc.createDataChannel('velt-collab', {
          negotiated: true,
          id: 0,
          ordered: true,
        });
      } catch (error) {
        console.warn(`[Velt] WebRTC: could not create collab DataChannel for ${id}`, error);
      }
    }

    const polite = getUserId() < id;

    /**
     * Uma tentativa de recuperação: desfaz uma offer que ficou sem answer
     * (perdida) e reinicia o ICE; o onnegotiationneeded envia a offer de
     * restart pelo caminho normal (uma renegociação por vez). Se o outro lado
     * está no meio de uma offer (have-remote-offer), a renegociação dele já
     * é o restart: não competimos.
     */
    const restartIce = async (): Promise<void> => {
      if (!isCurrent(entry)) return;
      if (pc.signalingState === 'have-local-offer') {
        await pc.setLocalDescription({ type: 'rollback' });
        if (!isCurrent(entry)) return;
      }
      if (pc.signalingState !== 'stable') {
        console.warn(`[Velt] WebRTC: ICE restart with ${id} skipped (signaling ${pc.signalingState})`);
        return;
      }
      console.warn(`[Velt] WebRTC: restarting ICE with ${id} (attempt ${entry.recovery.attempt})`);
      pc.restartIce();
    };

    const entry: PeerEntry = {
      id,
      pc,
      collabChannel,
      makingOffer: false,
      ignoreOffer: false,
      settingRemoteAnswer: false,
      pendingCandidates: [],
      remoteStream: null,
      remoteStreams: new Map(),
      remoteScreenId: null,
      remoteScreen: null,
      remoteUfrag: null,
      polite,
      // Quem não é educado lidera o restart; o outro espera um pouco mais.
      recovery: createRecovery(
        {
          setTimer: (fn, ms) => window.setTimeout(fn, ms),
          clearTimer: (handle) => window.clearTimeout(handle as number),
          canSignal: () => deps.isSignalingConnected(),
          restartIce: () => {
            restartIce().catch((error: unknown) => console.warn(`[Velt] WebRTC: ICE restart with ${id} failed`, error));
          },
          onStatus: (status, attempt, maxAttempts) => {
            if (!isCurrent(entry)) return;
            debugLog(`[Velt] WebRTC: media with ${id} is ${status}${attempt ? ` (attempt ${attempt}/${maxAttempts})` : ''}`);
            deps.callbacks().onPeerMediaStatusChange?.(id, status, attempt, maxAttempts);
          },
        },
        { leader: !polite },
      ),
    };
    peers.set(id, entry);

    if (collabChannel) {
      collabChannel.onopen = () => {
        if (!isCurrent(entry)) return;
        debugLog(`[Velt] WebRTC: collab DataChannel open with ${id}`);
        deps.callbacks().onCollabOpen?.(id);
      };
      collabChannel.onmessage = (event: MessageEvent) => {
        if (!isCurrent(entry)) return;
        if (typeof event.data === 'string') {
          deps.callbacks().onCollabData?.(id, event.data);
        }
      };
      collabChannel.onerror = (event: Event) => {
        if (!isCurrent(entry)) return;
        console.warn(`[Velt] WebRTC: collab DataChannel error with ${id}`, event);
      };
    }

    pc.onicecandidate = (event) => {
      const candidate = event.candidate;
      if (!candidate) return; // fim da coleta
      const payload: CandidatePayload = {
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid ?? '',
        sdpMLineIndex: candidate.sdpMLineIndex ?? 0,
      };
      debugLog(`[Velt] WebRTC: Sending candidate to ${id}`);
      sendSignal({ type: MessageType.Candidate, target: id, payload });
    };

    pc.onnegotiationneeded = () => {
      if (isCurrent(entry)) void negotiate(entry);
    };

    pc.onconnectionstatechange = () => {
      if (!isCurrent(entry)) return;
      const state = pc.connectionState;
      debugLog(`[Velt] WebRTC: connection with ${id} is ${state}`);
      deps.callbacks().onPeerConnectionStateChange?.(id, state);
      entry.recovery.onConnectionState(state);
    };

    if (initiator) {
      // O addTrack/addTransceiver abaixo dispara onnegotiationneeded, que envia a offer.
      syncLocalTracks(pc, out, peers.size);
      ensureReceiveTransceivers(pc);
    }
    return entry;
  };

  const flushCandidates = async (entry: PeerEntry): Promise<void> => {
    const pending = entry.pendingCandidates;
    entry.pendingCandidates = [];
    for (const init of pending) {
      if (init.candidate && isStaleCandidate(init.candidate, entry.pc.remoteDescription?.sdp)) continue;
      try {
        await entry.pc.addIceCandidate(init);
      } catch (error) {
        if (!entry.ignoreOffer) console.warn(`[Velt] WebRTC: bad queued candidate from ${entry.id}`, error);
      }
    }
  };

  const handleUserJoined = (id: string, nickname: string): void => {
    if (id === getUserId()) return;
    debugLog(`[Velt] WebRTC: ${id} (${nickname}) joined, starting negotiation`);
    deps.callbacks().onPeerJoin?.(id, nickname);
    closePeer(id); // entrada obsoleta de uma sessão anterior do mesmo usuário
    createPeer(id, true);
    rebalanceQuality();
  };

  const handleUserLeft = (id: string): void => {
    if (id === getUserId()) return;
    debugLog(`[Velt] WebRTC: ${id} left`);
    closePeer(id);
    deps.callbacks().onPeerLeave?.(id);
    rebalanceQuality();
  };

  const handleOffer = async (from: string, sdp: string, screen: ScreenInfo | undefined): Promise<void> => {
    debugLog(`[Velt] WebRTC: Received offer from ${from}`);
    const existing = peers.get(from);
    const entry = existing ?? createPeer(from, false);
    if (!existing) rebalanceQuality();
    const { pc } = entry;

    const readyForOffer = !entry.makingOffer && (pc.signalingState === 'stable' || entry.settingRemoteAnswer);
    const collision = !readyForOffer;
    entry.ignoreOffer = !entry.polite && collision;
    if (entry.ignoreOffer) {
      console.warn(`[Velt] WebRTC: offer collision with ${from}, ignoring (impolite)`);
      return;
    }
    // Síncrono, antes do SRD: os candidatos desta offer já podem estar chegando.
    entry.remoteUfrag = iceUfragOf(sdp) ?? entry.remoteUfrag;
    applyRemoteScreen(entry, screen);
    // Offer de um peer conhecido enquanto a mídia está caída = restart do outro lado.
    existing?.recovery.onRemoteRestart();

    // Se somos o lado educado e há colisão, o setRemoteDescription desfaz nossa offer.
    await pc.setRemoteDescription({ type: 'offer', sdp: tuneRemoteSdp(sdp) });
    if (!isCurrent(entry)) return;

    // Depois do SRD as m-lines do remoto existem e addTrack as reaproveita.
    // Também reenvia o que a offer tenha parado (transceiver parado pelo outro lado).
    syncLocalTracks(pc, out, peers.size);
    await flushCandidates(entry);

    await pc.setLocalDescription(); // gera a answer implicitamente
    if (!isCurrent(entry)) return;
    const description = pc.localDescription;
    if (!description || description.type !== 'answer') return;

    const ownScreen = screenInfoFor(pc, out);
    debugLog(`[Velt] WebRTC: Sending answer to ${from}${ownScreen ? ' (with screen)' : ''}`);
    sendSignal({
      type: MessageType.Answer,
      target: from,
      payload: { sdp: description.sdp, ...(ownScreen && { screen: ownScreen }) },
    });
    await applyQuality(pc, from, peers.size);
  };

  const handleAnswer = async (from: string, sdp: string, screen: ScreenInfo | undefined): Promise<void> => {
    debugLog(`[Velt] WebRTC: Received answer from ${from}`);
    const entry = peers.get(from);
    if (!entry) {
      console.warn(`[Velt] WebRTC: answer from unknown peer ${from}`);
      return;
    }
    if (entry.pc.signalingState !== 'have-local-offer') {
      console.warn(`[Velt] WebRTC: unexpected answer from ${from} in state ${entry.pc.signalingState}`);
      return;
    }
    entry.remoteUfrag = iceUfragOf(sdp) ?? entry.remoteUfrag; // síncrono, antes do SRD
    applyRemoteScreen(entry, screen);
    entry.settingRemoteAnswer = true;
    try {
      await entry.pc.setRemoteDescription({ type: 'answer', sdp: tuneRemoteSdp(sdp) });
    } finally {
      entry.settingRemoteAnswer = false;
    }
    if (!isCurrent(entry)) return;
    await flushCandidates(entry);
    await applyQuality(entry.pc, from, peers.size);
  };

  const handleCandidate = async (from: string, payload: CandidatePayload): Promise<void> => {
    debugLog(`[Velt] WebRTC: Received candidate from ${from}`);
    const entry = peers.get(from);
    if (!entry) {
      console.warn(`[Velt] WebRTC: candidate from unknown peer ${from}`);
      return;
    }

    const init: RTCIceCandidateInit = {
      candidate: payload.candidate,
      sdpMid: payload.sdpMid === '' ? null : payload.sdpMid,
      sdpMLineIndex: payload.sdpMLineIndex,
    };
    // Geração ICE: candidato de antes de um restart é descartado; candidato
    // da geração nova que chega antes do SRD dela terminar vai para a fila.
    const ufrag = candidateUfrag(payload.candidate);
    if (ufrag && entry.remoteUfrag && ufrag !== entry.remoteUfrag) {
      debugLog(`[Velt] WebRTC: dropped stale candidate from ${from} (old ICE generation)`);
      return;
    }
    const appliedUfrag = iceUfragOf(entry.pc.remoteDescription?.sdp);
    if (!entry.pc.remoteDescription || (ufrag && appliedUfrag && ufrag !== appliedUfrag)) {
      entry.pendingCandidates.push(init); // aplicado após o setRemoteDescription
      return;
    }
    try {
      await entry.pc.addIceCandidate(init);
    } catch (error) {
      // Candidates da offer ignorada (glare) falham de propósito. Os da answer
      // à nossa própria offer precisam ser aplicados, por isso não descartamos
      // tudo quando ignoreOffer está ligado.
      if (!entry.ignoreOffer) console.warn(`[Velt] WebRTC: addIceCandidate from ${from} failed`, error);
    }
  };

  /**
   * O peer foi para outro canal (channel_switch, protocol.md). O user-left dele
   * chega logo depois; fechar já poupa esperar a conexão ICE dele cair.
   */
  const handlePeerSwitched = (id: string, nickname: string): void => {
    if (id === getUserId() || !peers.has(id)) return;
    debugLog(`[Velt] WebRTC: ${id} (${nickname}) moved to another channel`);
    closePeer(id);
    deps.callbacks().onPeerSwitched?.(id, nickname);
    deps.callbacks().onPeerLeave?.(id);
    rebalanceQuality();
  };

  const onSignal = (message: SignalMessage): void => {
    if (message.sender === getUserId()) return;

    const run = (task: Promise<void>): void => {
      task.catch((error: unknown) => {
        console.error(`[Velt] WebRTC: failed handling ${message.type} from ${message.sender}`, error);
      });
    };

    if (isUserJoinedMessage(message)) {
      handleUserJoined(message.payload.userId, message.payload.nickname);
    } else if (isUserLeftMessage(message)) {
      handleUserLeft(message.payload.userId);
    } else if (isChannelSwitchMessage(message)) {
      handlePeerSwitched(message.payload.userId, message.payload.nickname);
    } else if (isOfferMessage(message)) {
      run(handleOffer(message.sender, message.payload.sdp, message.payload.screen));
    } else if (isAnswerMessage(message)) {
      run(handleAnswer(message.sender, message.payload.sdp, message.payload.screen));
    } else if (isCandidateMessage(message)) {
      run(handleCandidate(message.sender, message.payload));
    }
  };

  const sendCollabData = (raw: string): number => {
    let sent = 0;
    for (const entry of peers.values()) {
      const channel = entry.collabChannel;
      if (!channel || channel.readyState !== 'open') continue;
      try {
        channel.send(raw);
        sent += 1;
      } catch (error) {
        console.warn(`[Velt] WebRTC: failed sending collab data to ${entry.id}`, error);
      }
    }
    return sent;
  };

  return {
    handleSignal: onSignal,
    setLocalMedia,
    closeAll: closeAllPeers,
    getPeerConnection: (userId) => peers.get(userId)?.pc ?? null,
    retryPeer: (userId) => peers.get(userId)?.recovery.retry(),
    sendCollabData,
  };
}