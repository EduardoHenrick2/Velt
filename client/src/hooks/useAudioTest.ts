// client/src/hooks/useAudioTest.ts
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { browserMicTestDeps, browserSpeakerTestDeps } from '../services/audioTestBrowser';
import { MicTest } from '../services/micTest';
import type { MicTestSnapshot } from '../services/micTest';
import { SpeakerTest } from '../services/speakerTest';
import type { SpeakerTestSnapshot } from '../services/speakerTest';

export interface UseAudioTestResult {
  mic: MicTestSnapshot;
  speaker: SpeakerTestSnapshot;
  /** Abre (ou troca) o microfone do teste. null = padrão do sistema. */
  startMic: (deviceId: string | null) => void;
  stopMic: () => void;
  /** Toca o som de teste na saída pedida. null = padrão do sistema. */
  playTone: (sinkId: string | null) => void;
  stopTone: () => void;
}

/**
 * Teste de microfone e saída do lobby. Tudo que ele abre (microfone,
 * AudioContexts, <audio>, timers) é liberado ao desmontar.
 */
export function useAudioTest(): UseAudioTestResult {
  const [micTest] = useState(() => new MicTest(browserMicTestDeps()));
  const [speakerTest] = useState(() => new SpeakerTest(browserSpeakerTestDeps()));

  const mic = useSyncExternalStore(micTest.subscribe, micTest.getSnapshot);
  const speaker = useSyncExternalStore(speakerTest.subscribe, speakerTest.getSnapshot);

  // stop(), não um dispose terminal: no StrictMode o efeito desmonta e monta de
  // novo com a mesma instância, que precisa continuar utilizável.
  useEffect(
    () => () => {
      micTest.stop();
      speakerTest.stop();
    },
    [micTest, speakerTest],
  );

  const actions = useMemo(
    () => ({
      startMic: (deviceId: string | null) => void micTest.start(deviceId),
      stopMic: () => micTest.stop(),
      playTone: (sinkId: string | null) => void speakerTest.play(sinkId),
      stopTone: () => speakerTest.stop(),
    }),
    [micTest, speakerTest],
  );

  return { mic, speaker, ...actions };
}
