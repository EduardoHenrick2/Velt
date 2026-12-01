// client/src/components/chat/ChatComposer.tsx
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, Ref } from 'react';
import { SendHorizontal } from 'lucide-react';

import { cn } from '../../lib/utils';
import { CHAT_MAX_LENGTH, chatLength, type SendFailure, type SendResult } from '../../services/chat';
import { Button } from '../ui/Button';

const MAX_HEIGHT_PX = 128;
/** O contador aparece a partir de 80% do limite. */
const COUNTER_FROM = Math.floor(CHAT_MAX_LENGTH * 0.8);

export interface ChatComposerProps {
  onSend: (text: string) => SendResult;
  /** Conexão aberta. Offline, a mensagem fica aguardando. */
  connected: boolean;
  /** Entrada recusada: não há como enviar. */
  closed: boolean;
  ref?: Ref<HTMLTextAreaElement>;
}

function failureMessage(reason: SendFailure, retryInMs?: number): string | null {
  switch (reason) {
    case 'empty':
      return null;
    case 'too-long':
      return `Mensagem longa demais: o limite é ${CHAT_MAX_LENGTH} caracteres.`;
    case 'rate-limited': {
      const seconds = Math.max(1, Math.ceil((retryInMs ?? 1000) / 1000));
      return `Você está enviando rápido demais. Aguarde ${seconds} s.`;
    }
    case 'outbox-full':
      return 'Muitas mensagens aguardando conexão. Espere reconectar.';
    case 'unavailable':
      return 'Chat indisponível: você não está na sala.';
  }
}

/** Campo de mensagem. Enter envia, Shift+Enter quebra a linha. */
export function ChatComposer({ onSend, connected, closed, ref }: ChatComposerProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const errorTimer = useRef<number | undefined>(undefined);
  const hintId = useId();

  const length = chatLength(text.trim());
  const over = length > CHAT_MAX_LENGTH;

  useEffect(() => () => window.clearTimeout(errorTimer.current), []);

  // Cresce com o texto até MAX_HEIGHT_PX; depois rola.
  useLayoutEffect(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
  }, [text]);

  const showError = (message: string | null, clearAfterMs?: number): void => {
    window.clearTimeout(errorTimer.current);
    setError(message);
    if (message && clearAfterMs) errorTimer.current = window.setTimeout(() => setError(null), clearAfterMs);
  };

  const submit = (): void => {
    if (closed) return;
    const result = onSend(text);
    if (result.ok) {
      setText('');
      showError(null);
      return;
    }
    showError(
      failureMessage(result.reason, result.retryInMs),
      result.reason === 'rate-limited' ? Math.max(1500, result.retryInMs ?? 0) : undefined,
    );
  };

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    submit();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // isComposing: Enter que confirma um IME (japonês, chinês...) não envia.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  const setRefs = (el: HTMLTextAreaElement | null): void => {
    localRef.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  };

  const hint = closed
    ? 'Chat indisponível.'
    : !connected
      ? 'Sem conexão: as mensagens serão enviadas ao reconectar.'
      : null;

  return (
    <form onSubmit={onSubmit} className="shrink-0 border-t border-velt-border bg-velt-bg-secondary/60 p-3">
      <div className="flex items-end gap-2">
        <label htmlFor={`${hintId}-input`} className="sr-only">
          Mensagem
        </label>
        <textarea
          id={`${hintId}-input`}
          ref={setRefs}
          rows={1}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (error) showError(null);
          }}
          onKeyDown={onKeyDown}
          disabled={closed}
          placeholder={closed ? 'Chat indisponível' : 'Escreva uma mensagem'}
          enterKeyHint="send"
          autoComplete="off"
          spellCheck
          // Teto para colagens enormes; o limite real (code points) é checado ao enviar.
          maxLength={CHAT_MAX_LENGTH * 4}
          aria-describedby={`${hintId}-hint`}
          aria-invalid={over || undefined}
          className={cn(
            'min-h-[40px] flex-1 resize-none rounded-md border border-velt-border bg-velt-bg-primary px-3 py-2 text-sm text-velt-text-primary',
            'placeholder:text-velt-text-muted focus:border-velt-accent focus:outline-none focus:ring-1 focus:ring-velt-accent/50',
            'disabled:cursor-not-allowed disabled:opacity-50',
            over && 'border-velt-error focus:border-velt-error focus:ring-velt-error/50',
          )}
        />
        <Button
          type="submit"
          variant="primary"
          aria-label="Enviar mensagem"
          disabled={closed || length === 0 || over}
          className="h-10 w-10 px-0"
        >
          <SendHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <div id={`${hintId}-hint`} className="mt-1.5 flex min-h-[1rem] items-start justify-between gap-2 text-[11px]">
        <span aria-live="polite" className={error ? 'text-velt-error' : 'text-velt-text-muted'}>
          {error ?? hint ?? <span className="hidden sm:inline">Enter envia · Shift+Enter quebra a linha</span>}
        </span>
        {length >= COUNTER_FROM && (
          <span className={cn('shrink-0 font-mono tabular-nums', over ? 'text-velt-error' : 'text-velt-text-muted')}>
            {length}/{CHAT_MAX_LENGTH}
          </span>
        )}
      </div>
    </form>
  );
}
