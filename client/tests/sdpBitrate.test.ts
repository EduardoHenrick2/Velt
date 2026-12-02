// client/tests/sdpBitrate.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';

import { boostVideoStartBitrate } from '../src/services/sdpBitrate.ts';

const SAMPLE_SDP = [
  'v=0',
  'o=- 123 2 IN IP4 127.0.0.1',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111',
  'a=fmtp:111 minptime=10;useinbandfec=1',
  'm=video 9 UDP/TLS/RTP/SAVPF 96 97 98',
  'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1',
  'a=fmtp:97 apt=96',
  'a=fmtp:98 profile-id=0',
  '',
].join('\r\n');

test('injeta bitrate inicial apenas nos codecs de vídeo, preservando áudio e RTX', () => {
  const out = boostVideoStartBitrate(SAMPLE_SDP, 2500, 1000, 8000);
  const lines = out.split('\r\n');

  assert.equal(lines[3], 'a=fmtp:111 minptime=10;useinbandfec=1');
  assert.equal(
    lines[5],
    'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1;x-google-start-bitrate=2500;x-google-min-bitrate=1000;x-google-max-bitrate=8000',
  );
  assert.equal(lines[6], 'a=fmtp:97 apt=96');
  assert.equal(
    lines[7],
    'a=fmtp:98 profile-id=0;x-google-start-bitrate=2500;x-google-min-bitrate=1000;x-google-max-bitrate=8000',
  );
});

test('não duplica parâmetros se já existirem no SDP', () => {
  const once = boostVideoStartBitrate(SAMPLE_SDP, 2500, 1000, 8000);
  const twice = boostVideoStartBitrate(once, 3000, 1200, 8000);
  assert.ok(twice.includes('x-google-start-bitrate=3000'));
  assert.ok(!twice.includes('x-google-start-bitrate=2500'));
});

test('SDP sem m=video volta intacto', () => {
  const audioOnly = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=fmtp:111 useinbandfec=1\r\n';
  assert.equal(boostVideoStartBitrate(audioOnly), audioOnly);
});
