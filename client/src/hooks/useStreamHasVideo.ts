// client/src/hooks/useStreamHasVideo.ts
import { useEffect, useState } from 'react';

function hasLiveVideo(stream: MediaStream | null): boolean {
  return stream?.getVideoTracks().some((track) => track.readyState === 'live') ?? false;
}

/**
 * O stream tem uma track de vídeo viva agora.
 *
 * Quem entra sem webcam manda só áudio: o tile mostra o avatar em vez de um
 * quadro preto. Se a pessoa liga a câmera depois, a track chega no MESMO
 * MediaStream remoto (evento `addtrack`) e o vídeo aparece sem trocar o stream.
 */
export function useStreamHasVideo(stream: MediaStream | null): boolean {
  const [hasVideo, setHasVideo] = useState(() => hasLiveVideo(stream));

  useEffect(() => {
    setHasVideo(hasLiveVideo(stream));
    if (!stream) return;
    const update = (): void => setHasVideo(hasLiveVideo(stream));
    const tracks = new Set<MediaStreamTrack>();
    // `ended` não borbulha para o stream: escuta cada track de vídeo.
    const watch = (): void => {
      for (const track of stream.getVideoTracks()) {
        if (tracks.has(track)) continue;
        tracks.add(track);
        track.addEventListener('ended', update);
      }
    };
    const onTracksChanged = (): void => {
      watch();
      update();
    };
    watch();
    stream.addEventListener('addtrack', onTracksChanged);
    stream.addEventListener('removetrack', onTracksChanged);
    return () => {
      stream.removeEventListener('addtrack', onTracksChanged);
      stream.removeEventListener('removetrack', onTracksChanged);
      for (const track of tracks) track.removeEventListener('ended', update);
    };
  }, [stream]);

  return hasVideo;
}
