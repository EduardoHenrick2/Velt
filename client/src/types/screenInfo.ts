// client/src/types/screenInfo.ts
//
// Campo opcional `screen` de offer/answer (.kiro/specs/protocol.md, "Campo
// `screen`"). Separado de protocol.ts para ser testável no `node --test`
// (protocol.ts usa enum, que o Node não executa em modo strip-only).

/**
 * Compartilhamento de tela do remetente: as tracks da tela chegam no stream
 * remoto com este id (msid do SDP). Ausente = não está compartilhando.
 */
export interface ScreenInfo {
  streamId: string;
}

/** Tamanho máximo de `screen.streamId` (ids de MediaStream são UUIDs de 36). */
export const MAX_SCREEN_STREAM_ID = 64;

/** `screen` válido ou undefined (inválido conta como ausente). */
export function parseScreenInfo(value: unknown): ScreenInfo | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const streamId = (value as Record<string, unknown>)['streamId'];
  if (typeof streamId !== 'string' || streamId === '' || streamId.length > MAX_SCREEN_STREAM_ID) return undefined;
  return { streamId };
}

/** Payload de offer/answer só com os campos do contrato. */
export function sdpPayload(sdp: string, rawScreen: unknown): { sdp: string; screen?: ScreenInfo } {
  const screen = parseScreenInfo(rawScreen);
  return screen ? { sdp, screen } : { sdp };
}
