// client/src/hooks/useWebRTC.ts
import { useCallback, useEffect, useRef } from 'react';

import {
  candidateUfrag,
  createRecovery,
  iceUfragOf,
  isStaleCandidate,
  type MediaStatus,
  type RecoveryController,
} from '@/services/mediaRecovery';
import { createPeerConnection, enforceHighQualityStream } from '@/services/webrtcConfig';
import {
  isAnswerMessage,
  isCandidateMessage,
  isOfferMessage,
  isUserJoinedMessage,
  isUserLeftMessage,
  MessageType,
  type CandidatePayload,
  type SignalMessage,
} from '@/types/protocol';

import type { SignalingApi } from './useSignaling';

export interface UseWebRTCProps {
  /** Stream local (câmera/tela/mic). Pode ser null: o peer só recebe. Trocar o stream renegocia. */
  localStream: MediaStream | null;
  /** Retorno de useSignaling. */
  signaling: SignalingApi;
  /** Chamado quando chega (ou muda) o stream de um peer. */
  onRemoteStream?: (userId: string, stream: MediaStream) => void;
  /** Chamado quando o servidor anuncia um usuário novo (user-joined). */
  onPeerJoin?: (userId: string, nickname: string) => void;
  /** Chamado quando um peer sai (user-left) ou fica obsoleto após reconexão. */
  onPeerLeave?: (userId: string) => void;
  /** Estado da conexão P2P de cada peer (connecting, connected, failed...). */
  onPeerConnectionStateChange?: (userId: string, state: RTCPeerConnectionState) => void;
  /**
   * Estado da mídia de cada peer, com a recuperação automática (ver
   * services/mediaRecovery.ts): connecting, connected, unstable, recovering
   * (tentativa `attempt` de `maxAttempts`) ou failed (desistiu).
   */
  onPeerMediaStatusChange?: (userId: string, status: MediaStatus, attempt: number, maxAttempts: number) => void;
}

export interface UseWebRTCResult {
  /** PeerConnection de um peer (ex.: para useWebRTCStats). */
  getPeerConnection: (userId: string) => RTCPeerConnection | null;
  /** Nova rodada de recuperação para um peer em falha (botão "Tentar de novo"). */
  retryPeer: (userId: string) => void;
}

/** Estado de negociação de um peer ("perfect negotiation", MDN). */
interface PeerEntry {
  id: string;
  pc: RTCPeerConnection;
  /** O peer "educado" desfaz a própria oferta quando há colisão; o outro ignora a oferta recebida. */
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  /** Candidates que chegaram antes do remoteDescription (ou da geração ICE nova). */
  pendingCandidates: RTCIceCandidateInit[];
  remoteStream: MediaStream | null;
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

/** Troca a track de um sender sem renegociar e reaplica a qualidade no vídeo. */
async function replaceSenderTrack(sender: RTCRtpSender, track: MediaStreamTrack): Promise<void> {
  try {
    await sender.replaceTrack(track);
    if (track.kind === 'video') await enforceHighQualityStream(sender);
  } catch (error) {
    console.warn(`[Velt] WebRTC: replaceTrack (${track.kind}) failed`, error);
  }
}

/**
 * Stream "envelope" fixo por conexão, usado só como msid no addTrack. O stream
 * local muda de identidade a cada troca/ligação de dispositivo; com ele no
 * addTrack, uma câmera ligada depois (entrou sem webcam) chegaria ao outro lado
 * num MediaStream remoto separado do áudio, e o tile trocaria de stream
 * perdendo o som. Com o envelope fixo, áudio e vídeo ficam sempre no mesmo stream remoto.
 */
const outboundStreams = new WeakMap<RTCPeerConnection, MediaStream>();
function outboundStream(pc: RTCPeerConnection): MediaStream {
  let stream = outboundStreams.get(pc);
  if (!stream) {
    stream = new MediaStream();
    outboundStreams.set(pc, stream);
  }
  return stream;
}

/**
 * Mantém `pc` com exatamente as tracks de `stream`.
 *
 * Track nova do mesmo tipo de uma que saiu (troca de dispositivo) usa
 * replaceTrack: sem renegociação e o peer remoto mantém o mesmo stream.
 * Só adicionar ou remover um tipo de mídia dispara renegociação.
 */
function syncLocalTracks(pc: RTCPeerConnection, stream: MediaStream | null): void {
  const wanted = stream ? stream.getTracks() : [];
  const senders = pc.getSenders();

  const sending = new Set<MediaStreamTrack>();
  for (const sender of senders) {
    if (sender.track) sending.add(sender.track);
  }
  const stale = senders.filter((sender) => sender.track && !wanted.includes(sender.track));

  for (const track of wanted) {
    if (sending.has(track)) continue;
    const reuse = stale.findIndex((sender) => sender.track?.kind === track.kind);
    if (reuse >= 0) {
      const [sender] = stale.splice(reuse, 1);
      void replaceSenderTrack(sender, track);
    } else if (stream) {
      pc.addTrack(track, outboundStream(pc));
    }
  }

  for (const sender of stale) pc.removeTrack(sender);
}

/** Garante m-lines de recebimento para os tipos de mídia que não enviamos. */
function ensureReceiveTransceivers(pc: RTCPeerConnection): void {
  for (const kind of MEDIA_KINDS) {
    const hasKind = pc.getTransceivers().some((t) => t.receiver.track.kind === kind);
    if (!hasKind) pc.addTransceiver(kind, { direction: 'recvonly' });
  }
}

/** Aplica 1080p60/8Mbps a todo sender de vídeo. */
async function applyQuality(pc: RTCPeerConnection, peerId: string): Promise<void> {
  for (const sender of pc.getSenders()) {
    if (sender.track?.kind !== 'video') continue;
    const ok = await enforceHighQualityStream(sender);
    console.log(`[Velt] WebRTC: quality ${ok ? 'enforced' : 'NOT enforced'} for ${peerId}`);
  }
}

/**
 * Orquestra a malha P2P: uma RTCPeerConnection por usuário da sala.
 *
 * Quem já está na sala recebe `user-joined` e envia a offer ao novo usuário
 * (protocol.md). O novo usuário só responde. Colisões raras (ex.: renegociação
 * simultânea) são resolvidas pela regra de "perfect negotiation".
 *
 * Os callbacks são lidos por ref: funções inline não recriam conexões.
 */
export function useWebRTC({
  localStream,
  signaling,
  onRemoteStream,
  onPeerJoin,
  onPeerLeave,
  onPeerConnectionStateChange,
  onPeerMediaStatusChange,
}: UseWebRTCProps): UseWebRTCResult {
  // O id local muda a cada reconexão (useSignaling); lido na hora pelo getUserId.
  const { sendSignal, subscribe, subscribeOpen, getUserId } = signaling;

  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(localStream);
  // A recuperação não envia offer de restart com a sinalização fora do ar.
  const signalingConnectedRef = useRef(signaling.isConnected);
  signalingConnectedRef.current = signaling.isConnected;

  const callbacksRef = useRef({
    onRemoteStream,
    onPeerJoin,
    onPeerLeave,
    onPeerConnectionStateChange,
    onPeerMediaStatusChange,
  });
  useEffect(() => {
    callbacksRef.current = {
      onRemoteStream,
      onPeerJoin,
      onPeerLeave,
      onPeerConnectionStateChange,
      onPeerMediaStatusChange,
    };
  });

  const getPeerConnection = useCallback(
    (userId: string): RTCPeerConnection | null => peersRef.current.get(userId)?.pc ?? null,
    [],
  );

  const retryPeer = useCallback((userId: string): void => {
    peersRef.current.get(userId)?.recovery.retry();
  }, []);

  // Troca de stream local: sincroniza as tracks de todos os peers existentes.
  useEffect(() => {
    localStreamRef.current = localStream;
    for (const entry of peersRef.current.values()) {
      syncLocalTracks(entry.pc, localStream);
    }
  }, [localStream]);

  // Toda a lógica de negociação vive dentro deste efeito: ele depende só de
  // funções estáveis (sendSignal, subscribe, getUserId), então não re-executa à
  // toa. Em especial, trocar de sessão (novo userId) NÃO recria o efeito: isso
  // fecharia, sem avisar, os peers que a sessão nova acabou de criar.
  useEffect(() => {
    const peers = peersRef.current;

    const isCurrent = (entry: PeerEntry): boolean => peers.get(entry.id) === entry;

    const closePeer = (id: string): void => {
      const entry = peers.get(id);
      if (!entry) return;
      peers.delete(id);
      entry.recovery.dispose(); // cancela tentativas pendentes deste peer
      const { pc } = entry;
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onnegotiationneeded = null;
      pc.onconnectionstatechange = null;
      pc.close(); // libera transports e remove senders; as tracks locais seguem vivas
      console.log(`[Velt] WebRTC: closed connection with ${id}`);
    };

    const closeAllPeers = (notify: boolean): void => {
      for (const id of [...peers.keys()]) {
        closePeer(id);
        if (notify) callbacksRef.current.onPeerLeave?.(id);
      }
    };

    const negotiate = async (entry: PeerEntry): Promise<void> => {
      const { pc, id } = entry;
      try {
        entry.makingOffer = true;
        await pc.setLocalDescription(); // gera a offer implicitamente
        if (!isCurrent(entry)) return;
        const description = pc.localDescription;
        if (!description || description.type !== 'offer') return;

        console.log(`[Velt] WebRTC: Sending offer to ${id}`);
        sendSignal({ type: MessageType.Offer, target: id, payload: { sdp: description.sdp } });
        await applyQuality(pc, id);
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
        console.log(`[Velt] WebRTC: Received ${event.track.kind} track from ${id}`);
        if (entry.remoteStream !== stream) {
          entry.remoteStream = stream;
          callbacksRef.current.onRemoteStream?.(id, stream);
        }
      });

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
        makingOffer: false,
        ignoreOffer: false,
        pendingCandidates: [],
        remoteStream: null,
        remoteUfrag: null,
        polite,
        // Quem não é educado lidera o restart; o outro espera um pouco mais.
        recovery: createRecovery(
          {
            setTimer: (fn, ms) => window.setTimeout(fn, ms),
            clearTimer: (handle) => window.clearTimeout(handle as number),
            canSignal: () => signalingConnectedRef.current,
            restartIce: () => {
              restartIce().catch((error: unknown) => console.warn(`[Velt] WebRTC: ICE restart with ${id} failed`, error));
            },
            onStatus: (status, attempt, maxAttempts) => {
              if (!isCurrent(entry)) return;
              console.log(`[Velt] WebRTC: media with ${id} is ${status}${attempt ? ` (attempt ${attempt}/${maxAttempts})` : ''}`);
              callbacksRef.current.onPeerMediaStatusChange?.(id, status, attempt, maxAttempts);
            },
          },
          { leader: !polite },
        ),
      };
      peers.set(id, entry);

      pc.onicecandidate = (event) => {
        const candidate = event.candidate;
        if (!candidate) return; // fim da coleta
        const payload: CandidatePayload = {
          candidate: candidate.candidate,
          sdpMid: candidate.sdpMid ?? '',
          sdpMLineIndex: candidate.sdpMLineIndex ?? 0,
        };
        console.log(`[Velt] WebRTC: Sending candidate to ${id}`);
        sendSignal({ type: MessageType.Candidate, target: id, payload });
      };

      pc.onnegotiationneeded = () => {
        if (isCurrent(entry)) void negotiate(entry);
      };

      pc.onconnectionstatechange = () => {
        if (!isCurrent(entry)) return;
        const state = pc.connectionState;
        console.log(`[Velt] WebRTC: connection with ${id} is ${state}`);
        callbacksRef.current.onPeerConnectionStateChange?.(id, state);
        entry.recovery.onConnectionState(state);
      };

      if (initiator) {
        // O addTrack/addTransceiver abaixo dispara onnegotiationneeded, que envia a offer.
        syncLocalTracks(pc, localStreamRef.current);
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
      console.log(`[Velt] WebRTC: ${id} (${nickname}) joined, starting negotiation`);
      callbacksRef.current.onPeerJoin?.(id, nickname);
      closePeer(id); // entrada obsoleta de uma sessão anterior do mesmo usuário
      createPeer(id, true);
    };

    const handleUserLeft = (id: string): void => {
      if (id === getUserId()) return;
      console.log(`[Velt] WebRTC: ${id} left`);
      closePeer(id);
      callbacksRef.current.onPeerLeave?.(id);
    };

    const handleOffer = async (from: string, sdp: string): Promise<void> => {
      console.log(`[Velt] WebRTC: Received offer from ${from}`);
      const existing = peers.get(from);
      const entry = existing ?? createPeer(from, false);
      const { pc } = entry;

      const collision = entry.makingOffer || pc.signalingState !== 'stable';
      entry.ignoreOffer = !entry.polite && collision;
      if (entry.ignoreOffer) {
        console.warn(`[Velt] WebRTC: offer collision with ${from}, ignoring (impolite)`);
        return;
      }
      // Síncrono, antes do SRD: os candidatos desta offer já podem estar chegando.
      entry.remoteUfrag = iceUfragOf(sdp) ?? entry.remoteUfrag;
      // Offer de um peer conhecido enquanto a mídia está caída = restart do outro lado.
      existing?.recovery.onRemoteRestart();

      // Se somos o lado educado e há colisão, o setRemoteDescription desfaz nossa offer.
      await pc.setRemoteDescription({ type: 'offer', sdp });
      if (!isCurrent(entry)) return;

      // Depois do SRD as m-lines do remoto existem e addTrack as reaproveita.
      syncLocalTracks(pc, localStreamRef.current);
      await flushCandidates(entry);

      await pc.setLocalDescription(); // gera a answer implicitamente
      if (!isCurrent(entry)) return;
      const description = pc.localDescription;
      if (!description || description.type !== 'answer') return;

      console.log(`[Velt] WebRTC: Sending answer to ${from}`);
      sendSignal({ type: MessageType.Answer, target: from, payload: { sdp: description.sdp } });
      await applyQuality(pc, from);
    };

    const handleAnswer = async (from: string, sdp: string): Promise<void> => {
      console.log(`[Velt] WebRTC: Received answer from ${from}`);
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
      await entry.pc.setRemoteDescription({ type: 'answer', sdp });
      if (!isCurrent(entry)) return;
      await flushCandidates(entry);
      await applyQuality(entry.pc, from);
    };

    const handleCandidate = async (from: string, payload: CandidatePayload): Promise<void> => {
      console.log(`[Velt] WebRTC: Received candidate from ${from}`);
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
        console.log(`[Velt] WebRTC: dropped stale candidate from ${from} (old ICE generation)`);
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
      } else if (isOfferMessage(message)) {
        run(handleOffer(message.sender, message.payload.sdp));
      } else if (isAnswerMessage(message)) {
        run(handleAnswer(message.sender, message.payload.sdp));
      } else if (isCandidateMessage(message)) {
        run(handleCandidate(message.sender, message.payload));
      }
    };

    const unsubscribe = subscribe(onSignal);

    // Cada (re)conexão cria uma sessão nova no servidor: os peers antigos foram
    // removidos de lá e vão nos reanunciar, então as conexões atuais são obsoletas.
    const unsubscribeOpen = subscribeOpen(() => closeAllPeers(true));

    return () => {
      unsubscribe();
      unsubscribeOpen();
      closeAllPeers(false);
    };
  }, [sendSignal, subscribe, subscribeOpen, getUserId]);

  return { getPeerConnection, retryPeer };
}
