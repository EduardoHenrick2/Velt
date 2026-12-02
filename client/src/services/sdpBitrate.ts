// client/src/services/sdpBitrate.ts
//
// Ajusta o bitrate inicial do WebRTC no SDP remoto (seção m=video) para evitar
// que a transmissão comece borrada em ~300 kbps durante os primeiros segundos.
//
// As diretivas x-google-*-bitrate no fmtp são lidas pelo Chromium/WebView2 ao
// aplicar a descrição remota (setRemoteDescription) e ignoradas por navegadores
// que não as suportam. Não altera m-lines, mid, ICE nem o contrato do servidor.

const DEFAULT_START_KBPS = 2500;
const DEFAULT_MIN_KBPS = 1000;
const DEFAULT_MAX_KBPS = 8000;

const BITRATE_PARAMS = [
  'x-google-start-bitrate',
  'x-google-min-bitrate',
  'x-google-max-bitrate',
] as const;

function stripExistingBitrateParams(params: string): string {
  return params
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !BITRATE_PARAMS.some((key) => p.startsWith(`${key}=`)))
    .join(';');
}

/**
 * Injeta `x-google-start-bitrate`, `x-google-min-bitrate` e `x-google-max-bitrate`
 * nas linhas `a=fmtp:` da seção de vídeo (`m=video`) do SDP.
 */
export function boostVideoStartBitrate(
  sdp: string,
  startKbps = DEFAULT_START_KBPS,
  minKbps = DEFAULT_MIN_KBPS,
  maxKbps = DEFAULT_MAX_KBPS,
): string {
  if (!sdp || !sdp.includes('m=video')) return sdp;

  const lineEnding = sdp.includes('\r\n') ? '\r\n' : '\n';
  const lines = sdp.split(/\r?\n/);
  const injection = `x-google-start-bitrate=${startKbps};x-google-min-bitrate=${minKbps};x-google-max-bitrate=${maxKbps}`;

  let inVideo = false;
  const out = lines.map((line) => {
    if (line.startsWith('m=')) {
      inVideo = line.startsWith('m=video ');
      return line;
    }
    if (!inVideo || !line.startsWith('a=fmtp:')) return line;

    const spaceIdx = line.indexOf(' ');
    if (spaceIdx < 0) return line;

    const prefix = line.slice(0, spaceIdx);
    const rest = line.slice(spaceIdx + 1);
    // Não injeta em payload types RTX (apt=...) que apenas retransmitem pacotes.
    if (/\bapt=\d+/.test(rest)) return line;

    const cleaned = stripExistingBitrateParams(rest);
    return cleaned ? `${prefix} ${cleaned};${injection}` : `${prefix} ${injection}`;
  });

  return out.join(lineEnding);
}
