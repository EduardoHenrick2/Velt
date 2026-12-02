// client/tests/opusParams.test.ts
// Parâmetros do Opus no SDP remoto (bitrate, FEC, DTX, estéreo).
// Rodar: npm run test:unit  (node --test, TypeScript nativo do Node >= 23.6)
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_AUDIO_PROFILE,
  OPUS_MUSIC,
  OPUS_VOICE,
  opusParamsFor,
  tuneOpusSdp,
} from '../src/services/opusParams.ts';
import { boostVideoStartBitrate } from '../src/services/sdpBitrate.ts';
import { AUDIO_CONSTRAINTS, audioConstraintsFor } from '../src/services/mediaConstraints.ts';

// Recorte de um SDP do Chromium: Opus 111 com fmtp, RED 63, DTMF 126 e vídeo.
const CHROME_SDP = [
  'v=0',
  'o=- 123 2 IN IP4 127.0.0.1',
  'a=group:BUNDLE 0 1',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111 63 126',
  'a=mid:0',
  'a=ice-ufrag:abcd',
  'a=rtpmap:111 opus/48000/2',
  'a=rtcp-fb:111 transport-cc',
  'a=fmtp:111 minptime=10;useinbandfec=1',
  'a=rtpmap:63 red/48000/2',
  'a=fmtp:63 111/111',
  'a=rtpmap:126 telephone-event/8000',
  'm=video 9 UDP/TLS/RTP/SAVPF 96 97',
  'a=mid:1',
  'a=rtpmap:96 VP8/90000',
  'a=fmtp:97 apt=96',
  '',
].join('\r\n');

const lines = (sdp: string): string[] => sdp.split('\r\n');

test('voz (padrão): bitrate explícito, FEC, DTX e mono, preservando o resto', () => {
  const out = tuneOpusSdp(CHROME_SDP);
  const expected = lines(CHROME_SDP);
  expected[8] = 'a=fmtp:111 minptime=10;useinbandfec=1;maxaveragebitrate=32000;usedtx=1;stereo=0';
  assert.deepEqual(lines(out), expected);
  assert.ok(out.endsWith('\r\n'), 'mantém o CRLF final');
});

test('música: estéreo a 128 kbps, sem DTX', () => {
  const fmtp = lines(tuneOpusSdp(CHROME_SDP, OPUS_MUSIC))[8];
  assert.equal(fmtp, 'a=fmtp:111 minptime=10;useinbandfec=1;maxaveragebitrate=128000;usedtx=0;stereo=1');
});

test('sobrescreve valores do outro lado em vez de duplicar a chave', () => {
  const remote = CHROME_SDP.replace(
    'a=fmtp:111 minptime=10;useinbandfec=1',
    'a=fmtp:111 minptime=10;useinbandfec=0;stereo=1;sprop-stereo=1;usedtx=0;maxaveragebitrate=510000',
  );
  const fmtp = lines(tuneOpusSdp(remote))[8];
  assert.equal(fmtp, 'a=fmtp:111 minptime=10;useinbandfec=1;stereo=0;sprop-stereo=1;usedtx=1;maxaveragebitrate=32000');
});

test('aplicar duas vezes dá o mesmo resultado (renegociação)', () => {
  const once = tuneOpusSdp(CHROME_SDP);
  assert.equal(tuneOpusSdp(once), once);
});

test('Opus sem fmtp ganha uma linha logo depois do rtpmap', () => {
  const sdp = ['v=0', 'm=audio 9 RTP/AVP 109', 'a=rtpmap:109 OPUS/48000/2', 'a=sendrecv', ''].join('\n');
  assert.deepEqual(tuneOpusSdp(sdp).split('\n'), [
    'v=0',
    'm=audio 9 RTP/AVP 109',
    'a=rtpmap:109 OPUS/48000/2',
    'a=fmtp:109 maxaveragebitrate=32000;useinbandfec=1;usedtx=1;stereo=0',
    'a=sendrecv',
    '',
  ]);
});

test('o payload type vale por seção: pt 111 numa seção de vídeo não é tocado', () => {
  const sdp = [
    'v=0',
    'm=audio 9 RTP/AVP 111',
    'a=rtpmap:111 opus/48000/2',
    'a=fmtp:111 minptime=10',
    'm=video 9 RTP/AVP 111',
    'a=fmtp:111 profile-id=0',
    '',
  ].join('\r\n');
  const out = lines(tuneOpusSdp(sdp));
  assert.equal(out[3], 'a=fmtp:111 minptime=10;maxaveragebitrate=32000;useinbandfec=1;usedtx=1;stereo=0');
  assert.equal(out[5], 'a=fmtp:111 profile-id=0');
});

test('duas seções de áudio (ex.: tela com áudio) são ajustadas', () => {
  const second = ['m=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=mid:2', 'a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10', ''];
  const sdp = CHROME_SDP.replace(/\r\n$/, '') + '\r\n' + second.join('\r\n');
  const out = lines(tuneOpusSdp(sdp));
  assert.equal(out.filter((l) => l.includes('usedtx=1')).length, 2);
});

test('SDP sem áudio, sem Opus ou vazio volta igual', () => {
  const videoOnly = ['v=0', 'm=video 9 RTP/AVP 96', 'a=fmtp:96 x=1', ''].join('\r\n');
  const noOpus = ['v=0', 'm=audio 9 RTP/AVP 0', 'a=rtpmap:0 PCMU/8000', ''].join('\r\n');
  assert.equal(tuneOpusSdp(videoOnly), videoOnly);
  assert.equal(tuneOpusSdp(noOpus), noOpus);
  assert.equal(tuneOpusSdp(''), '');
});

test('bitrate fora da faixa do Opus é limitado a 6000..510000', () => {
  assert.match(tuneOpusSdp(CHROME_SDP, { ...OPUS_VOICE, maxAverageBitrate: 1 }), /maxaveragebitrate=6000;/);
  assert.match(tuneOpusSdp(CHROME_SDP, { ...OPUS_VOICE, maxAverageBitrate: 9e9 }), /maxaveragebitrate=510000;/);
});

test('combinado com o bitrate do vídeo, como o peerMesh faz', () => {
  const out = lines(tuneOpusSdp(boostVideoStartBitrate(CHROME_SDP)));
  assert.match(out[8], /usedtx=1/);
  assert.equal(out[15], 'a=fmtp:97 apt=96'); // RTX intacto
});

test('perfis: voz é o padrão, mono e com DTX; música é opcional e estéreo', () => {
  assert.equal(DEFAULT_AUDIO_PROFILE, 'voice');
  assert.equal(opusParamsFor('voice'), OPUS_VOICE);
  assert.equal(opusParamsFor('music'), OPUS_MUSIC);
  assert.equal(OPUS_VOICE.stereo, false);
  assert.equal(OPUS_VOICE.dtx, true);
  assert.equal(OPUS_VOICE.fec, true);
  assert.equal(OPUS_MUSIC.stereo, true);
  // Captura: voz não mudou; música desliga o processamento de voz.
  assert.equal(audioConstraintsFor('voice'), AUDIO_CONSTRAINTS);
  assert.deepEqual(AUDIO_CONSTRAINTS, { echoCancellation: true, noiseSuppression: true, autoGainControl: true });
  const music = audioConstraintsFor('music');
  assert.equal(music.echoCancellation, false);
  assert.equal(music.noiseSuppression, false);
  assert.equal(music.autoGainControl, false);
});
