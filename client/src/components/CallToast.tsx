// client/src/components/CallToast.tsx
//
// Avisos de chamada (T5) que aparecem em qualquer tela do app, inclusive com a
// chamada minimizada (a sala fica oculta, App.tsx): "Fulano entrou na chamada",
// "Fulano saiu da chamada" e "Fulano começou uma chamada em Sala X" (com
// "Entrar"). Lê a fila do useVeltCallStore; cada aviso some sozinho em 5 s.
// Som curto opcional (preferência velt.callSounds.v1, ligada por padrão).
import { useEffect, useRef } from 'react';
import { PhoneIncoming, UserMinus, UserPlus, X } from 'lucide-react';

import { TOOLTIPS, callStarted, userJoinedCall, userLeftCall } from '@/copy';
import {
  NOTICE_TTL_MS,
  loadCallSoundsEnabled,
  shouldPlaySound,
  type CallNotice,
} from '../services/callNotices';
import { acquireAudioContext, releaseAudioContext } from '../services/sharedAudioContext';
import { useVeltCallStore } from '../store/useVeltCallStore';

// TODO(copy): rótulo do botão de entrar na chamada anunciada.
const LABEL_ENTER = 'Entrar';

export interface CallToastProps {
  /** Seu userId: avisos sobre você não tocam som. */
  selfId: string;
  /** channelId → nome da sala, para "começou uma chamada em X". */
  channelNames: ReadonlyMap<string, string>;
  /** "Entrar" de um aviso de chamada começando. */
  onEnter?: (channelId: string) => void;
  /**
   * A tela da chamada está visível com o chat aberto: a entrada já aparece no
   * painel, então o toast de entrada/saída não aparece (o som continua).
   */
  roomChatVisible?: boolean;
  /** Sobe a pilha para não cobrir a barra flutuante da chamada (CallStatusBar). */
  raised?: boolean;
}

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Dois tons curtos (~150 ms): subindo para entrada, descendo para saída. */
function playNoticeSound(kind: CallNotice['kind']): void {
  const ctx = acquireAudioContext();
  if (!ctx) return;
  try {
    const notes = kind === 'left' ? [660, 520] : [520, 780];
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    const start = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.08, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.connect(gain);
      osc.start(start + i * 0.07);
      osc.stop(start + i * 0.07 + 0.08);
    });
  } catch {
    // Sem áudio disponível: o aviso visual basta.
  }
  window.setTimeout(releaseAudioContext, 400);
}

function noticeText(notice: CallNotice, channelNames: ReadonlyMap<string, string>): string {
  switch (notice.kind) {
    case 'joined':
      return userJoinedCall(notice.name);
    case 'left':
      return userLeftCall(notice.name);
    case 'call-started':
      return callStarted(notice.name, channelNames.get(notice.channelId ?? '') ?? '');
  }
}

export function CallToast({ selfId, channelNames, onEnter, roomChatVisible = false, raised = false }: CallToastProps) {
  const notices = useVeltCallStore((state) => state.noticeQueue.notices);
  const dismiss = useVeltCallStore((state) => state.dismissNotice);
  // id → timer de sumir. Um aviso só toca som e ganha timer uma vez.
  const timers = useRef(new Map<string, number>());

  useEffect(() => {
    const soundOn = loadCallSoundsEnabled(browserStorage());
    for (const notice of notices) {
      if (timers.current.has(notice.id)) continue;
      if (shouldPlaySound(soundOn, notice, selfId)) playNoticeSound(notice.kind);
      // Com o chat da sala à vista, entrada/saída já aparece lá: sai da fila já.
      const hideInRoom = roomChatVisible && notice.kind !== 'call-started';
      const remaining = hideInRoom ? 0 : Math.max(0, NOTICE_TTL_MS - (Date.now() - notice.at));
      timers.current.set(
        notice.id,
        window.setTimeout(() => {
          timers.current.delete(notice.id);
          dismiss(notice.id);
        }, remaining),
      );
    }
  }, [notices, dismiss, selfId, roomChatVisible]);

  // Desmontou: cancela os timers pendentes.
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const t of pending.values()) window.clearTimeout(t);
      pending.clear();
    };
  }, []);

  const visible = notices.filter((n) => !(roomChatVisible && n.kind !== 'call-started'));
  if (visible.length === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-none fixed ${raised ? 'bottom-44' : 'bottom-4'} right-4 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2`}
    >
      {visible.map((notice) => {
        const Icon = notice.kind === 'joined' ? UserPlus : notice.kind === 'left' ? UserMinus : PhoneIncoming;
        return (
          <div
            key={notice.id}
            className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-[#1f3348] bg-[#0c131d]/95 px-3.5 py-2.5 text-sm text-velt-text-primary shadow-lg"
          >
            <Icon
              className={notice.kind === 'left' ? 'h-4 w-4 shrink-0 text-velt-text-secondary' : 'h-4 w-4 shrink-0 text-velt-accent'}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 truncate">{noticeText(notice, channelNames)}</span>
            {notice.kind === 'call-started' && notice.channelId && onEnter && (
              <button
                type="button"
                onClick={() => {
                  onEnter(notice.channelId ?? '');
                  dismiss(notice.id);
                }}
                className="shrink-0 rounded-lg bg-velt-accent px-2.5 py-1 text-xs font-semibold text-velt-bg-primary hover:bg-velt-accent-hover"
              >
                {LABEL_ENTER}
              </button>
            )}
            <button
              type="button"
              onClick={() => dismiss(notice.id)}
              aria-label={TOOLTIPS.dismissToast}
              title={TOOLTIPS.dismissToast}
              className="shrink-0 rounded-md p-1 text-velt-text-secondary hover:text-velt-text-primary"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
