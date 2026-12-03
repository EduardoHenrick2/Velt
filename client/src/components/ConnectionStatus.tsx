// client/src/components/ConnectionStatus.tsx
//
// Indicador discreto de conexão da chamada (T15): ponto verde/amarelo/vermelho +
// texto curto, no cabeçalho da sala. Substitui as linhas "Conexão perdida /
// restabelecida" que iam para o chat.
// - Conectado: só o ponto verde (texto a partir de sm).
// - Reconectando: amarelo, "Reconectando… · Tentativa X de N", visível em qualquer tela.
// - Falhou: vermelho, "Não deu para reconectar" + botão "Reconectar".
// ConnectionStatus recebe props (testável/reutilizável); CallConnectionStatus liga ao
// useVeltCallStore.connection / requestReconnect do T2.
import { RotateCw } from 'lucide-react';

import { ERRORS, reconnectAttempt } from '../copy/errors';
import { LABELS } from '../copy/labels';
import { TOOLTIPS } from '../copy/tooltips';
import { cn } from '../lib/utils';
import {
  CONNECTION_TONE_COLORS,
  connectionView,
  type ConnectionSnapshot,
  type ConnectionTexts,
} from '../lib/connectionStatus';
import { useVeltCallStore } from '../store/useVeltCallStore';
import { Tooltip } from './ui/Tooltip';

const TEXTS: ConnectionTexts = {
  connected: LABELS.status.connected,
  connecting: LABELS.status.connecting,
  reconnecting: LABELS.status.reconnecting,
  rejected: LABELS.status.rejected,
  failed: ERRORS.reconnectFailed.title,
  attempt: reconnectAttempt,
};

export interface ConnectionStatusProps extends ConnectionSnapshot {
  /** false enquanto os servidores ICE carregam: mostra "Conectando…". */
  mediaReady?: boolean;
  /** Botão "Reconectar" (só aparece quando falhou). */
  onReconnect?: () => void;
  className?: string;
}

export function ConnectionStatus({
  status,
  attempt,
  maxAttempts,
  mediaReady = true,
  onReconnect,
  className,
}: ConnectionStatusProps) {
  const view = connectionView({ status, attempt, maxAttempts }, TEXTS, mediaReady);
  const colors = CONNECTION_TONE_COLORS[view.tone];
  const tooltip =
    view.tone === 'pending' && status === 'reconnecting'
      ? ERRORS.connectionLost.body
      : view.showReconnect
        ? ERRORS.reconnectFailed.body
        : view.label;

  return (
    <div className={cn('flex min-w-0 items-center gap-2', className)}>
      <Tooltip content={tooltip} side="bottom">
        <span
          tabIndex={0}
          className="inline-flex min-w-0 items-center gap-1.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06d6f0]"
          style={{ color: colors.text }}
          data-testid="connection-status"
          data-tone={view.tone}
        >
          <span
            aria-hidden="true"
            className={cn(
              'h-2.5 w-2.5 shrink-0 rounded-full',
              view.tone === 'pending' && 'motion-safe:animate-pulse',
            )}
            style={{ backgroundColor: colors.dot, boxShadow: `0 0 6px ${colors.dot}99` }}
          />
          {/* O rótulo é anunciado ao mudar; a contagem de tentativas fica fora do live region para não falar a cada segundo. */}
          <span role="status" aria-live="polite" className={cn('truncate', !view.prominent && 'sr-only sm:not-sr-only')}>
            {view.label}
          </span>
          {view.detail && (
            <span className="hidden shrink-0 opacity-80 sm:inline">· {view.detail}</span>
          )}
        </span>
      </Tooltip>

      {view.showReconnect && onReconnect && (
        <Tooltip content={TOOLTIPS.reconnect} side="bottom">
          <button
            type="button"
            onClick={onReconnect}
            aria-label={TOOLTIPS.reconnect}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#f87171]/60 bg-[#ef4444]/10 px-2 py-0.5 text-[11px] font-semibold text-[#fecaca] transition-colors duration-200 hover:bg-[#ef4444]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f87171] motion-reduce:transition-none"
          >
            <RotateCw className="h-3 w-3" aria-hidden="true" />
            {ERRORS.reconnectFailed.action}
          </button>
        </Tooltip>
      )}
    </div>
  );
}

/** Versão ligada ao store da chamada (useSignaling publica em useVeltCallStore.connection). */
export function CallConnectionStatus({ mediaReady = true, className }: { mediaReady?: boolean; className?: string }) {
  const connection = useVeltCallStore((s) => s.connection);
  const requestReconnect = useVeltCallStore((s) => s.requestReconnect);
  return (
    <ConnectionStatus
      status={connection.status}
      attempt={connection.attempt}
      maxAttempts={connection.maxAttempts}
      mediaReady={mediaReady}
      onReconnect={requestReconnect}
      className={className}
    />
  );
}
