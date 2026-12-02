// client/src/services/opusParams.ts
//
// Parâmetros do Opus (codec de áudio do WebRTC) negociados no SDP.
//
// Como funciona: os parâmetros do `a=fmtp:<pt>` do Opus dizem o que QUEM
// RECEBE aceita, e o Chromium/WebView2 configura o encoder de quem envia a
// partir do fmtp da descrição REMOTA. Por isso o Velt ajusta o SDP remoto antes
// do setRemoteDescription (mesmo ponto do boostVideoStartBitrate): cada ponta
// decide só como ELA envia. Peers com versões diferentes do app continuam se
// entendendo, e o contrato de sinalização não muda (o SDP é opaco para o servidor).
//
// Parâmetros (RFC 7587):
// - maxaveragebitrate: teto do bitrate médio do Opus, em bps;
// - useinbandfec=1: FEC dentro do próprio Opus, que reconstrói um pacote
//   perdido a partir do seguinte;
// - usedtx=1: em silêncio, manda só ruído de conforto ocasional (economiza banda);
// - stereo=1: aceita estéreo (o encoder passa a mandar dois canais).
//
// O perfil vale para a negociação: trocar de perfil numa chamada em andamento
// só tem efeito na próxima renegociação com cada peer.
//
// Sem dependências, para os testes importarem direto.

export type AudioProfile = 'voice' | 'music';

export interface OpusParams {
  /** Teto do bitrate médio, em bps (o Opus aceita de 6000 a 510000). */
  maxAverageBitrate: number;
  stereo: boolean;
  /** FEC dentro do Opus (useinbandfec). */
  fec: boolean;
  /** Transmissão descontínua em silêncio (usedtx). */
  dtx: boolean;
}

/**
 * Voz (padrão). 32 kbps mono é o que o Chromium já usa para voz; aqui fica
 * explícito, com FEC (já vinha ligado na offer do Chromium) e DTX.
 */
export const OPUS_VOICE: Readonly<OpusParams> = {
  maxAverageBitrate: 32_000,
  stereo: false,
  fec: true,
  dtx: true,
};

/**
 * Música (opcional). Estéreo a 128 kbps, sem DTX: o detector de silêncio do
 * Opus cortaria passagens baixas. Use com audioConstraintsFor('music')
 * (mediaConstraints.ts), sem o processamento de voz que deixa a captura mono.
 */
export const OPUS_MUSIC: Readonly<OpusParams> = {
  maxAverageBitrate: 128_000,
  stereo: true,
  fec: true,
  dtx: false,
};

export const DEFAULT_AUDIO_PROFILE: AudioProfile = 'voice';

export function opusParamsFor(profile: AudioProfile): Readonly<OpusParams> {
  return profile === 'music' ? OPUS_MUSIC : OPUS_VOICE;
}

const MIN_OPUS_BPS = 6_000;
const MAX_OPUS_BPS = 510_000;

/** Valores do fmtp que este módulo controla; os demais (minptime...) ficam como estão. */
function managedValues(params: Readonly<OpusParams>): Map<string, string> {
  const bitrate = Math.round(Math.min(Math.max(params.maxAverageBitrate, MIN_OPUS_BPS), MAX_OPUS_BPS));
  return new Map([
    ['maxaveragebitrate', String(bitrate)],
    ['useinbandfec', params.fec ? '1' : '0'],
    ['usedtx', params.dtx ? '1' : '0'],
    ['stereo', params.stereo ? '1' : '0'],
  ]);
}

/** Junta os parâmetros existentes com os do Velt, mantendo a ordem dos que já existiam. */
function mergeFmtp(existing: string, values: Map<string, string>): string {
  const pending = new Map(values);
  const parts: string[] = [];
  for (const raw of existing.split(';')) {
    const part = raw.trim();
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = (eq < 0 ? part : part.slice(0, eq)).trim().toLowerCase();
    const value = pending.get(key);
    if (value !== undefined) {
      parts.push(`${key}=${value}`);
      pending.delete(key);
    } else {
      parts.push(part);
    }
  }
  for (const [key, value] of pending) parts.push(`${key}=${value}`);
  return parts.join(';');
}

const OPUS_RTPMAP = /^a=rtpmap:(\d+) opus\/48000(?:\/\d+)?$/i;
const FMTP = /^a=fmtp:(\d+)(?: (.*))?$/;

/** Ajusta uma seção m=audio (a linha m= incluída). */
function tuneAudioSection(section: string[], values: Map<string, string>): string[] {
  const opusPts = new Set<string>();
  for (const line of section) {
    const m = OPUS_RTPMAP.exec(line.trim());
    if (m) opusPts.add(m[1]);
  }
  if (opusPts.size === 0) return section;

  const withFmtp = new Set<string>();
  const tuned = section.map((line) => {
    const m = FMTP.exec(line);
    if (!m || !opusPts.has(m[1])) return line;
    withFmtp.add(m[1]);
    return `a=fmtp:${m[1]} ${mergeFmtp(m[2] ?? '', values)}`;
  });

  // Opus sem linha fmtp: cria uma logo depois do rtpmap.
  const out: string[] = [];
  for (const line of tuned) {
    out.push(line);
    const m = OPUS_RTPMAP.exec(line.trim());
    if (m && !withFmtp.has(m[1])) out.push(`a=fmtp:${m[1]} ${mergeFmtp('', values)}`);
  }
  return out;
}

/**
 * Aplica `params` às linhas `a=fmtp` do Opus nas seções `m=audio` do SDP.
 * Cria a linha fmtp se o Opus não tiver uma. Não mexe em vídeo, RED, DTMF,
 * m-lines, ICE nem DTLS. SDP sem Opus volta igual.
 */
export function tuneOpusSdp(sdp: string, params: Readonly<OpusParams> = OPUS_VOICE): string {
  if (!sdp || !/^m=audio /m.test(sdp)) return sdp;

  const lineEnding = sdp.includes('\r\n') ? '\r\n' : '\n';
  const values = managedValues(params);

  // Divide em sessão + seções m=; o payload type só vale dentro da sua seção.
  const sections: string[][] = [[]];
  for (const line of sdp.split(/\r?\n/)) {
    if (line.startsWith('m=')) sections.push([]);
    sections[sections.length - 1].push(line);
  }

  return sections
    .flatMap((section) => (section[0]?.startsWith('m=audio ') ? tuneAudioSection(section, values) : section))
    .join(lineEnding);
}
