// client/src/hooks/useVoiceStateNotices.ts
//
// Avisos para quem está FORA da chamada (T5): cada mudança ao vivo do
// voice_state passa por noticeFromVoiceChange e, se for "Fulano começou uma
// chamada em X", entra na fila do CallToast. Quem está na sala recebe as
// entradas pela sinalização (useRoomChat), não por aqui.
import { useCallback } from 'react';

import { noticeFromVoiceChange } from '../services/callNotices';
import type { VoiceChange } from '../services/presence';
import { useVeltCallStore } from '../store/useVeltCallStore';
import { useVoiceChanges } from './useVeltMembers';

export interface VoiceStateNoticeContext {
  /** Seu userId: você mesmo nunca gera aviso. */
  selfId: string;
  /** Servidor aberto na tela (o nome da sala e o "Entrar" são dele). null = nenhum. */
  serverId: string | null;
  /** Sala da sua chamada; null = fora de chamada. */
  myChannelId: string | null;
}

export function useVoiceStateNotices({ selfId, serverId, myChannelId }: VoiceStateNoticeContext): void {
  const onChange = useCallback(
    (change: VoiceChange) => {
      const notice = noticeFromVoiceChange(change, { selfId, serverId, myChannelId });
      if (notice) useVeltCallStore.getState().pushCallNotice(notice);
    },
    [selfId, serverId, myChannelId],
  );
  useVoiceChanges(onChange);
}
