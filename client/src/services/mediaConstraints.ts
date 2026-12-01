// client/src/services/mediaConstraints.ts
// Constraints de captura compartilhadas entre a chamada (useVeltMedia) e o
// teste de áudio do lobby: o teste mede o microfone com o mesmo processamento
// que os outros participantes vão ouvir.

export const VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 60 },
};

export const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};
