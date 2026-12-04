// client/src/hooks/useLiveKitMedia.ts
//
// Integração de mídia via LiveKit SFU (Decisão 1 / Fase 3).
// Solicita JWT em POST /api/channels/{id}/livekit-token; se o servidor estiver
// com LiveKit configurado (200), assume áudio/vídeo/tela/collab pela sala SFU.
// Se retornar 503/404/403 ou sala sem conta/UUID, cai automaticamente em
// mode = 'fallback' para que o useWebRTC P2P continue funcionando sem quebra.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from 'livekit-client';

import { debugLog } from '@/lib/debugLog';
import { ApiError, api } from '@/services/api';
import {
  isLiveKitEligibleRoom,
  mapLiveKitToMediaStatus,
  mapLiveKitToPeerConnectionState,
  shouldFallbackFromLiveKitStatus,
  type LiveKitConnectionLike,
} from '@/services/livekitHelpers';
import type { MediaStatus } from '@/services/mediaRecovery';

export type LiveKitMediaMode = 'checking' | 'livekit' | 'fallback';

export interface UseLiveKitMediaProps {
  room: string;
  token: string | null;
  localStream: MediaStream | null;
  screenStream: MediaStream | null;
  onRemoteStream?: (userId: string, stream: MediaStream) => void;
  onRemoteScreen?: (userId: string, stream: MediaStream | null) => void;
  onPeerJoin?: (userId: string, nickname: string) => void;
  onPeerLeave?: (userId: string) => void;
  onPeerConnectionStateChange?: (userId: string, state: RTCPeerConnectionState) => void;
  onPeerMediaStatusChange?: (userId: string, status: MediaStatus, attempt: number, maxAttempts: number) => void;
  onCollabData?: (userId: string, raw: string) => void;
  onCollabOpen?: (userId: string) => void;
}

export interface UseLiveKitMediaResult {
  mode: LiveKitMediaMode;
  sendCollabData: (raw: string) => number;
  retry: () => void;
}

function isScreenSource(source: Track.Source): boolean {
  return source === Track.Source.ScreenShare || source === Track.Source.ScreenShareAudio;
}

function toConnectionLike(state: ConnectionState): LiveKitConnectionLike {
  switch (state) {
    case ConnectionState.Connected:
      return 'connected';
    case ConnectionState.Connecting:
      return 'connecting';
    case ConnectionState.Reconnecting:
      return 'reconnecting';
    case ConnectionState.SignalReconnecting:
      return 'signalReconnecting';
    case ConnectionState.Disconnected:
    default:
      return 'disconnected';
  }
}

export function useLiveKitMedia({
  room,
  token,
  localStream,
  screenStream,
  onRemoteStream,
  onRemoteScreen,
  onPeerJoin,
  onPeerLeave,
  onPeerConnectionStateChange,
  onPeerMediaStatusChange,
  onCollabData,
  onCollabOpen,
}: UseLiveKitMediaProps): UseLiveKitMediaResult {
  const [mode, setMode] = useState<LiveKitMediaMode>(() =>
    isLiveKitEligibleRoom(room, token) ? 'checking' : 'fallback',
  );
  const [retryNonce, setRetryNonce] = useState(0);

  const lkRoomRef = useRef<Room | null>(null);
  const publishedTracksRef = useRef<Map<string, MediaStreamTrack>>(new Map());
  const mediaRef = useRef({ localStream, screenStream });
  mediaRef.current = { localStream, screenStream };

  const callbacksRef = useRef({
    onRemoteStream,
    onRemoteScreen,
    onPeerJoin,
    onPeerLeave,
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
      onPeerConnectionStateChange,
      onPeerMediaStatusChange,
      onCollabData,
      onCollabOpen,
    };
  });

  const syncLocalTracks = useCallback(async (lkRoom: Room): Promise<void> => {
    if (lkRoom.state !== ConnectionState.Connected) return;
    const { localStream: camMic, screenStream: screen } = mediaRef.current;

    const desired = new Map<string, { track: MediaStreamTrack; source: Track.Source }>();
    if (camMic) {
      for (const track of camMic.getTracks()) {
        if (track.readyState === 'ended') continue;
        desired.set(track.id, {
          track,
          source: track.kind === 'audio' ? Track.Source.Microphone : Track.Source.Camera,
        });
      }
    }
    if (screen) {
      for (const track of screen.getTracks()) {
        if (track.readyState === 'ended') continue;
        desired.set(track.id, {
          track,
          source: track.kind === 'audio' ? Track.Source.ScreenShareAudio : Track.Source.ScreenShare,
        });
      }
    }

    // Despublica tracks removidas sem encerrá-las (dono continua sendo useVeltMedia/useScreenShare).
    for (const [trackId, prevTrack] of [...publishedTracksRef.current.entries()]) {
      if (!desired.has(trackId)) {
        publishedTracksRef.current.delete(trackId);
        try {
          await lkRoom.localParticipant.unpublishTrack(prevTrack, false);
        } catch {
          // Track já despublicada ou sala encerrando.
        }
      }
    }

    // Publica tracks novas.
    for (const [trackId, { track, source }] of desired.entries()) {
      if (publishedTracksRef.current.has(trackId)) continue;
      publishedTracksRef.current.set(trackId, track);
      try {
        await lkRoom.localParticipant.publishTrack(track, { source });
      } catch (err) {
        publishedTracksRef.current.delete(trackId);
        debugLog(`[Velt] LiveKit: publishTrack failed (${source})`, err);
      }
    }
  }, []);

  useEffect(() => {
    if (!isLiveKitEligibleRoom(room, token) || !token) {
      setMode('fallback');
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const publishedTracks = publishedTracksRef.current;
    const remoteStreams = new Map<string, { main: MediaStream; screen: MediaStream }>();
    const decoder = new TextDecoder();

    setMode('checking');

    const ensurePeerStreams = (participant: RemoteParticipant): { main: MediaStream; screen: MediaStream } => {
      let bucket = remoteStreams.get(participant.identity);
      if (!bucket) {
        bucket = { main: new MediaStream(), screen: new MediaStream() };
        remoteStreams.set(participant.identity, bucket);
      }
      return bucket;
    };

    const emitPeerTracks = (participant: RemoteParticipant): void => {
      const bucket = ensurePeerStreams(participant);
      // Nova instância de MediaStream aciona o <video>/<audio> no React quando tracks mudam.
      const mainTracks = bucket.main.getTracks();
      if (mainTracks.length > 0) {
        callbacksRef.current.onRemoteStream?.(participant.identity, new MediaStream(mainTracks));
      }
      const screenTracks = bucket.screen.getTracks();
      callbacksRef.current.onRemoteScreen?.(
        participant.identity,
        screenTracks.length > 0 ? new MediaStream(screenTracks) : null,
      );
    };

    const attachTrack = (
      track: RemoteTrack,
      publication: RemoteTrackPublication,
      participant: RemoteParticipant,
    ): void => {
      const mediaTrack = track.mediaStreamTrack;
      if (!mediaTrack) return;
      const bucket = ensurePeerStreams(participant);
      const target = isScreenSource(publication.source) ? bucket.screen : bucket.main;
      if (!target.getTracks().some((t) => t.id === mediaTrack.id)) {
        target.addTrack(mediaTrack);
      }
      emitPeerTracks(participant);
    };

    const detachTrack = (
      track: RemoteTrack,
      publication: RemoteTrackPublication,
      participant: RemoteParticipant,
    ): void => {
      const mediaTrack = track.mediaStreamTrack;
      if (!mediaTrack) return;
      const bucket = remoteStreams.get(participant.identity);
      if (!bucket) return;
      const target = isScreenSource(publication.source) ? bucket.screen : bucket.main;
      for (const existing of target.getTracks()) {
        if (existing.id === mediaTrack.id) target.removeTrack(existing);
      }
      emitPeerTracks(participant);
    };

    const registerParticipant = (participant: RemoteParticipant): void => {
      const id = participant.identity;
      const nickname = participant.name?.trim() || `Participante ${id.slice(0, 4)}`;
      callbacksRef.current.onPeerJoin?.(id, nickname);
      callbacksRef.current.onPeerConnectionStateChange?.(id, 'connected');
      callbacksRef.current.onPeerMediaStatusChange?.(id, 'connected', 0, 5);
      callbacksRef.current.onCollabOpen?.(id);
      for (const pub of participant.trackPublications.values()) {
        if (pub.track) {
          attachTrack(pub.track, pub, participant);
        }
      }
    };

    void (async () => {
      try {
        const res = await api.getLiveKitToken(token, room, controller.signal);
        if (cancelled) return;

        const lkRoom = new Room({
          adaptiveStream: true,
          dynacast: true,
        });

        lkRoom.on(RoomEvent.ParticipantConnected, (participant) => {
          registerParticipant(participant);
        });

        lkRoom.on(RoomEvent.ParticipantDisconnected, (participant) => {
          remoteStreams.delete(participant.identity);
          callbacksRef.current.onPeerLeave?.(participant.identity);
        });

        lkRoom.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
          attachTrack(track, publication, participant);
        });

        lkRoom.on(RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
          detachTrack(track, publication, participant);
        });

        lkRoom.on(RoomEvent.ConnectionStateChanged, (state) => {
          const like = toConnectionLike(state);
          const pcState = mapLiveKitToPeerConnectionState(like);
          const mediaStatus = mapLiveKitToMediaStatus(like);
          for (const participant of lkRoom.remoteParticipants.values()) {
            callbacksRef.current.onPeerConnectionStateChange?.(participant.identity, pcState);
            callbacksRef.current.onPeerMediaStatusChange?.(
              participant.identity,
              mediaStatus,
              mediaStatus === 'recovering' ? 1 : 0,
              5,
            );
          }
        });

        lkRoom.on(RoomEvent.DataReceived, (payload, participant) => {
          if (!participant) return;
          try {
            callbacksRef.current.onCollabData?.(participant.identity, decoder.decode(payload));
          } catch {
            // Pacote colaborativo inválido ignorado.
          }
        });

        await lkRoom.connect(res.url, res.token);
        if (cancelled) {
          void lkRoom.disconnect();
          return;
        }

        lkRoomRef.current = lkRoom;
        publishedTracks.clear();
        setMode('livekit');
        debugLog(`[Velt] LiveKit SFU conectado na sala ${res.room}`);

        for (const participant of lkRoom.remoteParticipants.values()) {
          registerParticipant(participant);
        }
        await syncLocalTracks(lkRoom);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && shouldFallbackFromLiveKitStatus(err.status)) {
          debugLog(`[Velt] LiveKit indisponível (${err.status}), usando fallback P2P`);
          setMode('fallback');
          return;
        }
        console.warn('[Velt] LiveKit falhou ao conectar, usando fallback P2P:', err);
        setMode('fallback');
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      const active = lkRoomRef.current;
      lkRoomRef.current = null;
      publishedTracks.clear();
      if (active) {
        for (const participant of active.remoteParticipants.values()) {
          callbacksRef.current.onPeerLeave?.(participant.identity);
        }
        void active.disconnect();
      }
      remoteStreams.clear();
    };
  }, [room, token, retryNonce, syncLocalTracks]);

  // Sincroniza trocas de câmera, microfone ou compartilhamento de tela enquanto conectado ao SFU.
  useEffect(() => {
    const lkRoom = lkRoomRef.current;
    if (mode !== 'livekit' || !lkRoom) return;
    void syncLocalTracks(lkRoom);
  }, [mode, localStream, screenStream, syncLocalTracks]);

  const sendCollabData = useCallback((raw: string): number => {
    const lkRoom = lkRoomRef.current;
    if (!lkRoom || lkRoom.state !== ConnectionState.Connected) return 0;
    const count = lkRoom.remoteParticipants.size;
    if (count === 0) return 0;
    void lkRoom.localParticipant.publishData(new TextEncoder().encode(raw), { reliable: true }).catch(() => undefined);
    return count;
  }, []);

  const retry = useCallback((): void => {
    setRetryNonce((n) => n + 1);
  }, []);

  return { mode, sendCollabData, retry };
}
