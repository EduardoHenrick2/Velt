// client/src/services/bandwidthBudget.ts
//
// Orçamento de banda de vídeo por peer. Sem dependências: os testes
// (node --test) importam este arquivo direto.

/** Teto de vídeo com um único peer remoto (máxima qualidade). */
export const MAX_VIDEO_BITRATE = 8_000_000;

/**
 * Teto de bitrate de vídeo POR PEER, conforme quantos peers remotos existem.
 *
 * Na malha P2P cada peer recebe um upload separado, então o upload total é
 * (bitrate por peer) x (peers remotos). Com 8 Mbps fixos, 5 peers pedem 40 Mbps,
 * mais do que a maioria dos uplinks domésticos. Faixas:
 *
 *   1 peer      -> 8 Mbps   (8 Mbps de upload)
 *   2-3 peers   -> 4,5 Mbps (9 a 13,5 Mbps de upload)
 *   4+ peers    -> 2,5 Mbps (10 a 12,5 Mbps de upload com 4 a 5 peers)
 *
 * O áudio não entra neste orçamento (ver enforceHighQualityStream).
 */
export function videoBitrateForPeers(remotePeerCount: number): number {
  if (remotePeerCount <= 1) return MAX_VIDEO_BITRATE;
  if (remotePeerCount <= 3) return 4_500_000;
  return 2_500_000;
}