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

/**
 * Captura para música (par do OPUS_MUSIC em opusParams.ts): sem o processamento
 * de voz, que corta notas sustentadas e deixa a captura mono, e com dois canais
 * quando o dispositivo tiver. Sem cancelamento de eco, então exige fone de ouvido.
 */
export const MUSIC_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: { ideal: 2 },
};

/** Constraints de áudio do perfil; 'voice' é o AUDIO_CONSTRAINTS de sempre. */
export function audioConstraintsFor(profile: 'voice' | 'music'): MediaTrackConstraints {
  return profile === 'music' ? MUSIC_AUDIO_CONSTRAINTS : AUDIO_CONSTRAINTS;
}
