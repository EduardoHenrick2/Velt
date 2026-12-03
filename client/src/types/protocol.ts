// client/src/types/protocol.ts
//
// Contrato de mensagens Velt. Espelha docs/protocol.md e
// server/internal/models/message.go. Qualquer mudança aqui exige mudar o
// protocol.md primeiro.

import { sdpPayload, type ScreenInfo } from './screenInfo';

export { MAX_SCREEN_STREAM_ID, parseScreenInfo, type ScreenInfo } from './screenInfo';

/** Tipos de mensagem aceitos pelo servidor. */
export enum MessageType {
  Offer = 'offer',
  Answer = 'answer',
  Candidate = 'candidate',
  UserJoined = 'user-joined',
  UserLeft = 'user-left',
  Chat = 'chat',
  /** Troca de sala na mesma conexão (protocol.md, "Troca de canal"). */
  ChannelSwitch = 'channel_switch',
}

// ---------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------

/** `screen` ausente = o remetente não está compartilhando a tela. */
export interface OfferPayload {
  sdp: string;
  screen?: ScreenInfo;
}

export interface AnswerPayload {
  sdp: string;
  screen?: ScreenInfo;
}

/** `sdpMid` vazio e `sdpMLineIndex` 0 representam "ausente" no fio (o Go usa string/int). */
export interface CandidatePayload {
  candidate: string;
  sdpMid: string;
  sdpMLineIndex: number;
}

export interface UserJoinedPayload {
  userId: string;
  nickname: string;
}

export interface UserLeftPayload {
  userId: string;
}

export interface ChatPayload {
  message: string;
  timestamp: number;
}

/**
 * Aviso do servidor. Para quem trocou de sala (conclusão): `to` é a sala nova e
 * a mensagem chega com `room` = sala nova. Para quem ficou na sala antiga, `to`
 * não vem (o destino não é revelado) e `room` = sala antiga.
 */
export interface ChannelSwitchPayload {
  userId: string;
  nickname: string;
  to?: string;
}

// ---------------------------------------------------------------------------
// Mensagens (união discriminada por `type`)
// ---------------------------------------------------------------------------

interface BaseMessage<T extends MessageType, P> {
  type: T;
  room: string;
  sender: string;
  target?: string;
  payload: P;
}

/** Mensagens de sinalização: `target` é obrigatório. */
interface DirectedMessage<T extends MessageType, P> extends BaseMessage<T, P> {
  target: string;
}

export type OfferMessage = DirectedMessage<MessageType.Offer, OfferPayload>;
export type AnswerMessage = DirectedMessage<MessageType.Answer, AnswerPayload>;
export type CandidateMessage = DirectedMessage<MessageType.Candidate, CandidatePayload>;
export type UserJoinedMessage = BaseMessage<MessageType.UserJoined, UserJoinedPayload>;
export type UserLeftMessage = BaseMessage<MessageType.UserLeft, UserLeftPayload>;
export type ChatMessage = BaseMessage<MessageType.Chat, ChatPayload>;
export type ChannelSwitchMessage = BaseMessage<MessageType.ChannelSwitch, ChannelSwitchPayload>;

/** Qualquer mensagem recebida do servidor. */
export type SignalMessage =
  | OfferMessage
  | AnswerMessage
  | CandidateMessage
  | UserJoinedMessage
  | UserLeftMessage
  | ChatMessage
  | ChannelSwitchMessage;

/**
 * Mensagem que o cliente envia. `room` e `sender` são preenchidos pelo
 * useSignaling (o servidor os sobrescreve de qualquer forma).
 * Só os tipos que o cliente pode emitir: user-joined/user-left são do servidor.
 */
export type OutgoingSignal =
  | Pick<OfferMessage, 'type' | 'target' | 'payload'>
  | Pick<AnswerMessage, 'type' | 'target' | 'payload'>
  | Pick<CandidateMessage, 'type' | 'target' | 'payload'>
  | (Pick<ChatMessage, 'type' | 'payload'> & { target?: string });

// ---------------------------------------------------------------------------
// Códigos de fechamento WebSocket (protocol.md, "Error Codes")
// ---------------------------------------------------------------------------

export const CloseCode = {
  RoomFull: 4001,
  DuplicateUser: 4002,
  InvalidProtocol: 4003,
  /** Senha errada, ausente numa sala protegida ou informada numa sala aberta. */
  WrongPassword: 4004,
  /** Token de login ausente, inválido ou vencido. */
  Unauthorized: 4005,
  /** Outra conexão da mesma conta entrou na sala e tomou o lugar desta. */
  SessionReplaced: 4006,
  /** O servidor dono da sala de voz foi excluído: a chamada acabou. */
  ChannelRemoved: 4007,
} as const;

/** Fechamentos que NÃO devem causar reconexão automática com os mesmos parâmetros. */
export function isFatalCloseCode(code: number): boolean {
  return (
    code === CloseCode.RoomFull ||
    code === CloseCode.DuplicateUser ||
    code === CloseCode.InvalidProtocol ||
    code === CloseCode.WrongPassword ||
    code === CloseCode.Unauthorized ||
    code === CloseCode.SessionReplaced ||
    code === CloseCode.ChannelRemoved
  );
}

// ---------------------------------------------------------------------------
// Type guards
// ---------------------------------------------------------------------------

export function isOfferMessage(msg: SignalMessage): msg is OfferMessage {
  return msg.type === MessageType.Offer;
}

export function isAnswerMessage(msg: SignalMessage): msg is AnswerMessage {
  return msg.type === MessageType.Answer;
}

export function isCandidateMessage(msg: SignalMessage): msg is CandidateMessage {
  return msg.type === MessageType.Candidate;
}

export function isUserJoinedMessage(msg: SignalMessage): msg is UserJoinedMessage {
  return msg.type === MessageType.UserJoined;
}

export function isUserLeftMessage(msg: SignalMessage): msg is UserLeftMessage {
  return msg.type === MessageType.UserLeft;
}

export function isChatMessage(msg: SignalMessage): msg is ChatMessage {
  return msg.type === MessageType.Chat;
}

export function isChannelSwitchMessage(msg: SignalMessage): msg is ChannelSwitchMessage {
  return msg.type === MessageType.ChannelSwitch;
}

// ---------------------------------------------------------------------------
// Parsing seguro de dados vindos da rede
// ---------------------------------------------------------------------------

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isMessageType(value: unknown): value is MessageType {
  return Object.values(MessageType).some((t) => t === value);
}

function isOfferPayload(p: unknown): p is OfferPayload & UnknownRecord {
  return isRecord(p) && isString(p['sdp']);
}

function isCandidatePayload(p: unknown): p is CandidatePayload {
  return (
    isRecord(p) &&
    isString(p['candidate']) &&
    isString(p['sdpMid']) &&
    typeof p['sdpMLineIndex'] === 'number'
  );
}

function isUserJoinedPayload(p: unknown): p is UserJoinedPayload {
  return isRecord(p) && isString(p['userId']) && isString(p['nickname']);
}

function isUserLeftPayload(p: unknown): p is UserLeftPayload {
  return isRecord(p) && isString(p['userId']);
}

function isChatPayload(p: unknown): p is ChatPayload {
  return isRecord(p) && isString(p['message']) && typeof p['timestamp'] === 'number';
}

function isChannelSwitchPayload(p: unknown): p is ChannelSwitchPayload {
  return isRecord(p) && isString(p['userId']) && isString(p['nickname']) && (p['to'] === undefined || isString(p['to']));
}

/**
 * Valida um valor já decodificado do JSON e o converte em SignalMessage.
 * Retorna null se o formato não bate com o contrato.
 */
export function toSignalMessage(value: unknown): SignalMessage | null {
  if (!isRecord(value)) return null;

  const { type, room, sender, target, payload } = value;
  if (!isMessageType(type) || !isString(room) || !isString(sender)) return null;
  if (target !== undefined && !isString(target)) return null;

  switch (type) {
    case MessageType.Offer:
      if (!isString(target) || target === '' || !isOfferPayload(payload)) return null;
      return { type, room, sender, target, payload: sdpPayload(payload.sdp, payload['screen']) };
    case MessageType.Answer:
      if (!isString(target) || target === '' || !isOfferPayload(payload)) return null;
      return { type, room, sender, target, payload: sdpPayload(payload.sdp, payload['screen']) };
    case MessageType.Candidate:
      if (!isString(target) || target === '' || !isCandidatePayload(payload)) return null;
      return {
        type,
        room,
        sender,
        target,
        payload: {
          candidate: payload.candidate,
          sdpMid: payload.sdpMid,
          sdpMLineIndex: payload.sdpMLineIndex,
        },
      };
    case MessageType.UserJoined:
      if (!isUserJoinedPayload(payload)) return null;
      return { type, room, sender, target, payload: { userId: payload.userId, nickname: payload.nickname } };
    case MessageType.UserLeft:
      if (!isUserLeftPayload(payload)) return null;
      return { type, room, sender, target, payload: { userId: payload.userId } };
    case MessageType.Chat:
      if (!isChatPayload(payload)) return null;
      return { type, room, sender, target, payload: { message: payload.message, timestamp: payload.timestamp } };
    case MessageType.ChannelSwitch:
      if (!isChannelSwitchPayload(payload)) return null;
      return {
        type,
        room,
        sender,
        target,
        payload: {
          userId: payload.userId,
          nickname: payload.nickname,
          ...(payload.to !== undefined && { to: payload.to }),
        },
      };
  }
}

/** Decodifica e valida um frame de texto do WebSocket. Retorna null se inválido. */
export function parseSignalMessage(raw: string): SignalMessage | null {
  try {
    return toSignalMessage(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}
