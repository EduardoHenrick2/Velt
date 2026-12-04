// client/src/services/livekitHelpers.ts
//
// Helpers puros para elegibilidade e mapeamento de estado do LiveKit SFU.
// Sem dependência de DOM ou import.meta.env para testes unitários diretos em node --test.
import type { MediaStatus } from './mediaRecovery';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Apenas canais de voz persistidos (UUID) com conta autenticada podem pedir
 * token LiveKit em POST /api/channels/{id}/livekit-token.
 */
export function isLiveKitEligibleRoom(room: string, token: string | null | undefined): boolean {
  return Boolean(token && token.trim() !== '' && UUID_RE.test(room.trim()));
}

/**
 * Erros HTTP esperados que indicam fallback seguro para a malha P2P:
 * - 503: LiveKit não configurado no backend (LIVEKIT_* ausentes)
 * - 404: canal não existe no banco (ex.: sala temporária) ou sem acesso
 * - 403: canal não é de voz
 */
export function shouldFallbackFromLiveKitStatus(status: number): boolean {
  return status === 503 || status === 404 || status === 403;
}

export type LiveKitConnectionLike = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'signalReconnecting';

export function mapLiveKitToPeerConnectionState(state: LiveKitConnectionLike): RTCPeerConnectionState {
  switch (state) {
    case 'connected':
      return 'connected';
    case 'connecting':
    case 'reconnecting':
    case 'signalReconnecting':
      return 'connecting';
    case 'disconnected':
    default:
      return 'disconnected';
  }
}

export function mapLiveKitToMediaStatus(state: LiveKitConnectionLike): MediaStatus {
  switch (state) {
    case 'connected':
      return 'connected';
    case 'connecting':
      return 'connecting';
    case 'reconnecting':
    case 'signalReconnecting':
      return 'recovering';
    case 'disconnected':
    default:
      return 'failed';
  }
}
