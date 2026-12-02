// client/src/hooks/useWebRTC.ts
import { debugLog } from '@/lib/debugLog';
import { useCallback, useEffect, useRef } from 'react';

import {
  candidateUfrag,
  createRecovery,
  iceUfragOf,
  isStaleCandidate,
  type MediaStatus,
  type RecoveryController,
} from '@/services/mediaRecovery';
import { boostVideoStartBitrate } from '@/services/sdpBitrate';
import { createPeerConnection, enforceHighQualityStream } from '@/services/webrtcConfig';
import {
  isAnswerMessage,
  isCandidateMessage,
  isOfferMessage,
  isUserJoinedMessage,
  isUserLeftMessage,
  MessageType,
  type CandidatePayload,
  type ScreenInfo,
  type SignalMessage,
} from '@/types/protocol';

import type { SignalingApi } from './useSignaling';

export interface UseWebRTCProps {
  /** Stream local (câmera/mic). Pode ser null: o peer só recebe. Trocar o stream renegocia. */
  localStream: MediaStream | null;
  /**
   * Captura da tela compartilhada (vídeo e, se houver, áudio da aba/sistema).
   * null = não compartilhando. Trocar a fonte usa replaceTrack (sem
   * renegociar); começar/parar renegocia e atualiza o campo `screen` das
   * offers/answers (protocol.md).
   */
  screenStream?: MediaStream | null;
  /** Retorno de useSignaling. */
  signaling: SignalingApi;
  /** Chamado quando chega (ou muda) o stream de câmera/microfone de um peer. */
  onRemoteStream?: (userId: string, stream: MediaStream) => void;
  /** Tela compartilhada de um peer: stream quando começa/troca, null quando para. */
  onRemoteScreen?: (userId: string, stream: MediaStream | null) => void;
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
 * Orquestra a malha P2P: uma RTCPeerConnection por usuário da sala.
 *
 * Quem já está na sala recebe `user-joined` e envia a offer ao novo usuário
 * (protocol.md). O novo usuário só responde. Colisões raras (ex.: renegociação
 * simultânea) são resolvidas pela regra de "perfect negotiation".
 *
 * Compartilhamento de tela: as tracks da tela vão em transceivers próprios,
 * num stream com id estável, e cada offer/answer diz qual é esse id
 * (`screen.streamId`). Quem recebe separa a tela da câmera por esse id.
 *
 * Os callbacks são lidos por ref: funções inline não recriam conexões.
 */
export function useWebRTC({
  localStream,
  screenStream = null,
  signaling,
  onRemoteStream,
  onRemoteScreen,
  onPeerJoin,
  onPeerLeave,
  onPeerConnectionStateChange,
  onPeerMediaStatusChange,
}: UseWebRTCProps): UseWebRTCResult {
  // O id local muda a cada reconexão (useSignaling); lido na hora pelo getUserId.
  const { sendSignal, subscribe, subscribeOpen, getUserId } = signaling;

  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  // Mídia local atual. Os contêineres nascem uma vez (o da tela, por compartilhamento).
  const outboundRef = useRef<Outbound | null>(null);
  outboundRef.current ??= { main: localStream, mainMsid: new MediaStream(), screen: null, screenMsid: null };
  // A recuperação não envia offer de restart com a sinalização fora do ar.
  const signalingConnectedRef = useRef(signaling.isConnected);
  signalingConnectedRef.current = signaling.isConnected;

  const callbacksRef = useRef({
    onRemoteStream,
    onRemoteScreen,
    onPeerJoin,
    onPeerLeave,
    onPeerConnectionStateChange,
    onPeerMediaStatusChange,
  });
  useEffect(() => {
    callbacksRef.current = {
      onRemoteStream,
      onRemoteScreen,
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

  // Troca de stream local ou de tela: sincroniza as tracks de todos os peers existentes.
  useEffect(() => {
    const out = outboundRef.current;
    if (!out) return;
    out.main = localStream;
    // Um contêiner novo por compartilhamento; trocar a fonte mantém o mesmo id.
    if (screenStream && !out.screenMsid) out.screenMsid = new MediaStream();
    if (!screenStream) out.screenMsid = null;
    out.screen = screenStream;
    for (const entry of peersRef.current.values()) {
      syncLocalTracks(entry.pc, out, peersRef.current.size);
    }
  }, [localStream, screenStream]);

  // Toda a lógica de negociação vive dentro deste efeito: ele depende só de
  // funções estáveis (sendSignal, subscribe, getUserId), então não re-executa à
  // toa. Em especial, trocar de sessão (novo userId) NÃO recria o efeito: isso
  // fecharia, sem avisar, os peers que a sessão nova acabou de criar.
  useEffect(() => {
    const peers = peersRef.current;
    const out = outboundRef.current;
    if (!out) return;

    const isCurrent = (entry: PeerEntry): boolean => peers.get(entry.id) === entry;

    /** Entrega à interface a tela atual do peer (se mudou). */
    const publishScreen = (entry: PeerEntry): void => {
      const screen = entry.remoteScreenId ? (entry.remoteStreams.get(entry.remoteScreenId) ?? null) : null;
      if (screen === entry.remoteScreen) return;
      entry.remoteScreen = screen;
      debugLog(`[Velt] WebRTC: ${entry.id} ${screen ? 'is sharing the screen' : 'stopped sharing the screen'}`);
      callbacksRef.current.onRemoteScreen?.(entry.id, screen);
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
            canSignal: () => signalingConnectedRef.current,
            restartIce: () => {
              restartIce().catch((error: unknown) => console.warn(`[Velt] WebRTC: ICE restart with ${id} failed`, error));
            },
            onStatus: (status, attempt, maxAttempts) => {
              if (!isCurrent(entry)) return;
              debugLog(`[Velt] WebRTC: media with ${id} is ${status}${attempt ? ` (attempt ${attempt}/${maxAttempts})` : ''}`);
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
        callbacksRef.current.onPeerConnectionStateChange?.(id, state);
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
      callbacksRef.current.onPeerJoin?.(id, nickname);
      closePeer(id); // entrada obsoleta de uma sessão anterior do mesmo usuário
      createPeer(id, true);
      rebalanceQuality();
    };

    const handleUserLeft = (id: string): void => {
      if (id === getUserId()) return;
      debugLog(`[Velt] WebRTC: ${id} left`);
      closePeer(id);
      callbacksRef.current.onPeerLeave?.(id);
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
      await pc.setRemoteDescription({ type: 'offer', sdp: boostVideoStartBitrate(sdp) });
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
        await entry.pc.setRemoteDescription({ type: 'answer', sdp: boostVideoStartBitrate(sdp) });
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
        run(handleOffer(message.sender, message.payload.sdp, message.payload.screen));
      } else if (isAnswerMessage(message)) {
        run(handleAnswer(message.sender, message.payload.sdp, message.payload.screen));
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
