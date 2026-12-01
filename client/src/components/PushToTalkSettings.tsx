// client/src/components/PushToTalkSettings.tsx
import { useId, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Radio } from 'lucide-react';

import { cn } from '../lib/utils';
import { DEFAULT_PTT_CODE, isAllowedPttCode, pttKeyLabel } from '../services/pushToTalk';
import type { MicMode } from '../services/pushToTalk';

export interface PushToTalkSettingsProps {
  mode: MicMode;
  onModeChange: (mode: MicMode) => void;
  /** `KeyboardEvent.code` da tecla atual. */
  code: string;
  onCodeChange: (code: string) => void;
  /** Desktop: avisa que o atalho só funciona com a janela em foco. */
  isDesktop: boolean;
}

const MODES: Array<{ value: MicMode; label: string; description: string }> = [
  { value: 'normal', label: 'Microfone aberto', description: 'Transmite sempre que não estiver mutado.' },
  { value: 'ptt', label: 'Push-to-Talk', description: 'Transmite só enquanto a tecla ou o botão estiver pressionado.' },
];

/**
 * Configuração do Push-to-Talk: modo do microfone e tecla. A escolha fica
 * salva neste aparelho. A tecla é capturada pelo `code` físico (independe do
 * layout do teclado).
 */
export function PushToTalkSettings({ mode, onModeChange, code, onCodeChange, isDesktop }: PushToTalkSettingsProps) {
  const groupId = useId();
  const hintId = useId();
  const [capturing, setCapturing] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const label = pttKeyLabel(code);

  const onCaptureKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (!capturing) return;
    // Tab continua navegando (e cancela a captura pelo blur).
    if (event.key === 'Tab') return;
    event.preventDefault();
    // Não deixa a tecla escolhida chegar ao PTT da janela nem aos atalhos M/C.
    event.stopPropagation();
    if (event.repeat) return;
    if (!isAllowedPttCode(event.code)) {
      setKeyError(`"${pttKeyLabel(event.code) || event.key}" é reservada. Escolha outra tecla.`);
      return;
    }
    onCodeChange(event.code);
    setKeyError(null);
    setCapturing(false);
  };

  return (
    <section aria-labelledby={groupId} className="flex flex-col gap-3 border-t border-velt-border pt-4">
      <h3 id={groupId} className="flex items-center gap-2 text-sm text-velt-text-secondary">
        <Radio className="h-4 w-4" aria-hidden="true" />
        Modo do microfone
      </h3>

      <div role="radiogroup" aria-labelledby={groupId} className="grid gap-2 sm:grid-cols-2">
        {MODES.map((option) => {
          const checked = option.value === mode;
          return (
            <label
              key={option.value}
              className={cn(
                'flex cursor-pointer flex-col gap-0.5 rounded-md border px-3 py-2 text-sm transition-colors duration-150',
                'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-velt-accent',
                checked
                  ? 'border-velt-accent bg-velt-accent-glow text-velt-text-primary'
                  : 'border-velt-border text-velt-text-secondary hover:border-velt-text-muted',
              )}
            >
              <span className="flex items-center gap-2 font-medium">
                <input
                  type="radio"
                  name={groupId}
                  value={option.value}
                  checked={checked}
                  onChange={() => onModeChange(option.value)}
                  className="accent-[var(--velt-accent)]"
                />
                {option.label}
              </span>
              <span className="text-xs text-velt-text-muted">{option.description}</span>
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-velt-text-secondary" aria-hidden="true">
          Tecla do PTT
        </span>
        <button
          type="button"
          aria-label={capturing ? 'Pressione a nova tecla do PTT' : `Tecla do PTT: ${label}. Clique para alterar`}
          aria-describedby={hintId}
          aria-pressed={capturing}
          onClick={() => {
            setKeyError(null);
            setCapturing((v) => !v);
          }}
          onKeyDown={onCaptureKeyDown}
          onBlur={() => setCapturing(false)}
          className={cn(
            'min-w-[7rem] rounded-md border px-3 py-1.5 font-mono text-sm transition-colors duration-150',
            capturing
              ? 'border-velt-accent bg-velt-accent-glow text-velt-accent'
              : 'border-velt-border bg-velt-bg-primary text-velt-text-primary hover:border-velt-accent',
          )}
        >
          {capturing ? 'Pressione uma tecla…' : label}
        </button>
        {code !== DEFAULT_PTT_CODE && !capturing && (
          <button
            type="button"
            onClick={() => onCodeChange(DEFAULT_PTT_CODE)}
            className="text-xs text-velt-text-muted underline-offset-2 hover:text-velt-accent hover:underline"
          >
            Voltar para {pttKeyLabel(DEFAULT_PTT_CODE)}
          </button>
        )}
      </div>

      {keyError && (
        <p role="alert" className="text-xs text-velt-error">
          {keyError}
        </p>
      )}

      <p id={hintId} className="text-xs text-velt-text-muted">
        Clique no botão e pressione a tecla desejada. Espaço, Enter, Tab, Esc, M e C são reservadas.
        {isDesktop
          ? ' O atalho funciona com a janela do Velt em foco; ainda não funciona com outro aplicativo (ex.: jogo) em primeiro plano.'
          : ' O atalho funciona com esta aba em foco.'}{' '}
        Ao trocar de janela, o microfone fecha sozinho.
      </p>
    </section>
  );
}
