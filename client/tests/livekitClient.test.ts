import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isLiveKitEligibleRoom,
  mapLiveKitToMediaStatus,
  mapLiveKitToPeerConnectionState,
  shouldFallbackFromLiveKitStatus,
} from '../src/services/livekitHelpers.ts';

test('isLiveKitEligibleRoom aceita apenas canal UUID com token autenticado', () => {
  assert.equal(isLiveKitEligibleRoom('11111111-2222-3333-4444-555555555555', 'jwt-token'), true);
  assert.equal(isLiveKitEligibleRoom('11111111-2222-3333-4444-555555555555', null), false);
  assert.equal(isLiveKitEligibleRoom('11111111-2222-3333-4444-555555555555', ''), false);
  assert.equal(isLiveKitEligibleRoom('ctx-sala-temporaria', 'jwt-token'), false);
});

test('shouldFallbackFromLiveKitStatus libera fallback P2P em 503, 404 e 403', () => {
  assert.equal(shouldFallbackFromLiveKitStatus(503), true);
  assert.equal(shouldFallbackFromLiveKitStatus(404), true);
  assert.equal(shouldFallbackFromLiveKitStatus(403), true);
  assert.equal(shouldFallbackFromLiveKitStatus(401), false);
  assert.equal(shouldFallbackFromLiveKitStatus(500), false);
});

test('mapeamento de estados LiveKit para RTCPeerConnectionState e MediaStatus', () => {
  assert.equal(mapLiveKitToPeerConnectionState('connected'), 'connected');
  assert.equal(mapLiveKitToPeerConnectionState('reconnecting'), 'connecting');
  assert.equal(mapLiveKitToPeerConnectionState('disconnected'), 'disconnected');

  assert.equal(mapLiveKitToMediaStatus('connected'), 'connected');
  assert.equal(mapLiveKitToMediaStatus('connecting'), 'connecting');
  assert.equal(mapLiveKitToMediaStatus('reconnecting'), 'recovering');
  assert.equal(mapLiveKitToMediaStatus('disconnected'), 'failed');
});
