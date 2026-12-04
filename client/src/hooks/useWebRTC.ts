// client/src/hooks/useWebRTC.ts
//
// Liga a malha P2P (services/peerMesh.ts) à sinalização e à interface. Aqui
// fica só a parte React: ciclo de vida, assinatura das mensagens e entrega dos
// eventos. Negociação, ICE e qualidade vivem em services/peerMesh.ts.
import { useCallback, useEffect, useRef } from 'react';

import {
  createPeerMesh,
  parseCollabPacket,
  serializeCollabPacket,
  type CollabPacket,
  type PeerMesh,
} from '@/services/peerMesh';
import type { MediaStatus } from '@/services/mediaRecovery';

import type { SignalingApi } from './useSignaling';

export { parseCollabPacket, serializeCollabPacket, type CollabPacket };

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
  /** Chamado quando um peer sai (user-left), troca de canal ou fica obsoleto após reconexão. */
  onPeerLeave?: (userId: string) => void;
  /** Um peer foi para outro canal (channel_switch). Vem antes do onPeerLeave dele. */
  onPeerSwitched?: (userId: string, nickname: string) => void;
  /** Estado da conexão P2P de cada peer (connecting, connected, failed...). */
  onPeerConnectionStateChange?: (userId: string, state: RTCPeerConnectionState) => void;
  /**
   * Estado da mídia de cada peer, com a recuperação automática (ver
   * services/mediaRecovery.ts): connecting, connected, unstable, recovering
   * (tentativa `attempt` de `maxAttempts`) ou failed (desistiu).
   */
  onPeerMediaStatusChange?: (userId: string, status: MediaStatus, attempt: number, maxAttempts: number) => void;
  /** Dados colaborativos recebidos pelo DataChannel 'velt-collab'. */
  onCollabData?: (userId: string, raw: string) => void;
  /** O DataChannel 'velt-collab' de um peer abriu. */
  onCollabOpen?: (userId: string) => void;
  /** Quando false, desliga a malha P2P (ex.: mídia atendida via LiveKit SFU). Padrão: true. */
  enabled?: boolean;
}

export interface UseWebRTCResult {
  /** PeerConnection de um peer (ex.: para useWebRTCStats). */
  getPeerConnection: (userId: string) => RTCPeerConnection | null;
  /** Nova rodada de recuperação para um peer em falha (botão "Tentar de novo"). */
  retryPeer: (userId: string) => void;
  /** Envia payload colaborativo para todos os peers com DataChannel aberto. */
  sendCollabData: (raw: string) => number;
}

/**
 * Orquestra a malha P2P da sala atual sobre a sinalização.
 *
 * - A malha é criada uma vez por montagem do hook e sobrevive à troca de sala:
 *   ao trocar de canal (useSignaling.subscribeSwitch) ou reconectar
 *   (subscribeOpen) as conexões P2P antigas são fechadas e as da sala nova
 *   nascem do sync de `user-joined`. As tracks locais não são tocadas.
 * - Trocar de sessão (novo userId) NÃO recria a malha: isso fecharia, sem avisar,
 *   os peers que a sessão nova acabou de criar.
 * - Os callbacks são lidos por ref: funções inline não recriam conexões.
 */
export function useWebRTC({
  localStream,
  screenStream = null,
  signaling,
  onRemoteStream,
  onRemoteScreen,
  onPeerJoin,
  onPeerLeave,
  onPeerSwitched,
  onPeerConnectionStateChange,
  onPeerMediaStatusChange,
  onCollabData,
  onCollabOpen,
  enabled = true,
}: UseWebRTCProps): UseWebRTCResult {
  const { sendSignal, subscribe, subscribeOpen, subscribeSwitch, getUserId } = signaling;

  const meshRef = useRef<PeerMesh | null>(null);

  // A recuperação não envia offer de restart com a sinalização fora do ar.
  const signalingConnectedRef = useRef(signaling.isConnected);
  signalingConnectedRef.current = signaling.isConnected;

  // Mídia local mais recente, para a malha que nasce depois (montagem ou remontagem do StrictMode).
  const mediaRef = useRef({ localStream, screenStream });
  mediaRef.current = { localStream, screenStream };

  const callbacksRef = useRef({
    onRemoteStream,
    onRemoteScreen,
    onPeerJoin,
    onPeerLeave,
    onPeerSwitched,
    onPeerConnectionStateChange,
    onPeerMediaStatusChange,
    onCollabData,
    onCollabOpen,
  });
  useEffect(() => {
    callbacksRef.current = {
      onRemoteStream,
      onRemoteScreen,
      onPeerJoin,
      onPeerLeave,
      onPeerSwitched,
      onPeerConnectionStateChange,
      onPeerMediaStatusChange,
      onCollabData,
      onCollabOpen,
    };
  });

  const getPeerConnection = useCallback(
    (userId: string): RTCPeerConnection | null => meshRef.current?.getPeerConnection(userId) ?? null,
    [],
  );

  const retryPeer = useCallback((userId: string): void => {
    meshRef.current?.retryPeer(userId);
  }, []);

  const sendCollabData = useCallback((raw: string): number => {
    return meshRef.current?.sendCollabData(raw) ?? 0;
  }, []);

  // A malha e as assinaturas. Depende só de funções estáveis do useSignaling,
  // então não re-executa à toa.
  useEffect(() => {
    if (!enabled) {
      meshRef.current?.closeAll(false);
      meshRef.current = null;
      return;
    }
    const mesh = createPeerMesh(
      {
        sendSignal,
        getUserId,
        isSignalingConnected: () => signalingConnectedRef.current,
        callbacks: () => callbacksRef.current,
      },
      mediaRef.current.localStream,
      mediaRef.current.screenStream,
    );
    meshRef.current = mesh;

    const unsubscribe = subscribe(mesh.handleSignal);
    // Cada (re)conexão cria uma sessão nova no servidor, e cada troca de canal
    // uma sala nova: as conexões P2P atuais são obsoletas, e os peers da sala
    // nova nos são anunciados em seguida.
    const unsubscribeOpen = subscribeOpen(() => mesh.closeAll(true));
    const unsubscribeSwitch = subscribeSwitch(() => mesh.closeAll(true));

    return () => {
      unsubscribe();
      unsubscribeOpen();
      unsubscribeSwitch();
      mesh.closeAll(false);
      if (meshRef.current === mesh) meshRef.current = null;
    };
  }, [enabled, sendSignal, subscribe, subscribeOpen, subscribeSwitch, getUserId]);

  // Troca de stream local ou de tela: sincroniza as tracks de todos os peers existentes.
  useEffect(() => {
    meshRef.current?.setLocalMedia(localStream, screenStream);
  }, [localStream, screenStream]);

  return { getPeerConnection, retryPeer, sendCollabData };
}
