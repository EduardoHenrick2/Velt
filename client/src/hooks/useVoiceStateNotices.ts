// client/src/hooks/useVoiceStateNotices.ts
//
// Avisos para quem está FORA da chamada (T5/T25): cada mudança ao vivo do
// voice_state, em qualquer servidor seu, passa por noticeFromVoiceChange e, se
// for "Fulano começou uma chamada em X", entra na fila do CallToast. Quem está
// na sala recebe as entradas pela sinalização (useRoomChat), não por aqui.
import { useCallback } from 'react';

import { noticeFromVoiceChange } from '../services/callNotices';
import type { VoiceChange } from '../services/presence';
import { useVeltCallStore } from '../store/useVeltCallStore';
import { useVoiceChanges } from './useVeltMembers';

export interface VoiceStateNoticeContext {
  /** Seu userId: você mesmo nunca gera aviso. */
  selfId: string;
  /** Servidores da sua lista (avisos de outros são ignorados). Ausente = todos. */
  serverIds?: ReadonlySet<string>;
  /** Sala da sua chamada; null = fora de chamada. */
  myChannelId: string | null;
}

export function useVoiceStateNotices({ selfId, serverIds, myChannelId }: VoiceStateNoticeContext): void {
  const onChange = useCallback(
    (change: VoiceChange) => {
      const notice = noticeFromVoiceChange(change, { selfId, serverIds, myChannelId });
      if (notice) useVeltCallStore.getState().pushCallNotice(notice);
    },
    [selfId, serverIds, myChannelId],
  );
  useVoiceChanges(onChange);
}
